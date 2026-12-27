// Run after npm run build, with TEST_DATABASE_URL set to a disposable PostgreSQL database.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Pool } = require('pg')

test('Zoom Integration — credentials, OAuth, token refresh, webhooks, post-meeting AI pipeline, Meets API & isolation', async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must be set')
  const schema = 'zoom_meets_' + crypto.randomBytes(8).toString('hex')
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  const root = fs.mkdtempSync('/tmp/ct-zoom-test-')
  for (const folder of ['uploads', 'backups', 'proofs']) {
    fs.mkdirSync(path.join(root, folder), { recursive: true })
  }

  await admin.query('CREATE SCHEMA ' + schema)
  Object.assign(process.env, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    PGOPTIONS: '-c search_path=' + schema,
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    JWT_SECRET: crypto.randomUUID(),
    APP_URL: 'https://workx.example.test',
    STORAGE_DIR: root,
    COLAB_INTERNAL_URL: '',
    ZOOM_API_BASE_URL: 'https://api.zoom.us/v2',
    ZOOM_OAUTH_BASE_URL: 'https://zoom.us/oauth',
    ZOOM_WEB_BASE_URL: 'https://zoom.us',
    ZOOM_WEBHOOK_TOLERANCE_SECONDS: '300',
  })

  const { app } = require('../dist/index')
  const { pool, queryOne } = require('../dist/db/pool')
  const { initDatabase } = require('../dist/db/init')
  const { signAdminToken } = require('../dist/middleware/auth')
  const { encryptColabKey } = require('../dist/services/colab')
  const {
    credential,
    credentialJson,
    setCredential,
  } = require('../dist/services/credentials')
  const {
    ZOOM_CRED_CLIENT_ID,
    ZOOM_CRED_CLIENT_SECRET,
    ZOOM_CRED_WEBHOOK_SECRET,
    ZOOM_CRED_TOKENS,
    encodeZoomMeetingIdentifier,
  } = require('../dist/services/zoomClient')
  const { computeZoomSignature } = require('../dist/services/zoomWebhooks')
  const {
    drainDueZoomJobs,
    stopZoomSchedulers,
    enqueueZoomJob,
  } = require('../dist/jobs/zoomSync')

  const server = app.listen(0, '127.0.0.1')
  const realFetch = global.fetch

  t.after(async () => {
    stopZoomSchedulers()
    global.fetch = realFetch
    server.close()
    await pool.end()
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    await admin.end()
    fs.rmSync(root, { recursive: true, force: true })
  })

  await initDatabase()

  // Seed two companies, users with all roles, customers, local projects, and Colab settings
  await pool.query(
    `INSERT INTO users(name,email,role) VALUES
      ('Owner','owner@workx.test','super admin'),
      ('Admin1','admin1@workx.test','user'),
      ('Billing1','billing1@workx.test','user'),
      ('Project1','project1@workx.test','user'),
      ('Admin2','admin2@workx.test','user');
     INSERT INTO companies(name,slug) VALUES ('Alpha Co','alpha-co'), ('Beta Co','beta-co');
     INSERT INTO user_company(user_id,company_id,role) VALUES
      (2,1,'company admin'),
      (3,1,'billing'),
      (4,1,'project'),
      (5,2,'company admin');
     INSERT INTO customers(name,email,company_name,company_id,currency_id) VALUES
      ('Cape Roasters','ops@example.org','Cape Roasters Pty',1,1),
      ('Beta Client','ceo@example.net','Beta Client',2,1);
     INSERT INTO projects(name,description,scope,deliverables,status,unique_hash,customer_id,company_id,creator_id) VALUES
      ('Roasters Mobile App','Local mobile project','Initial mobile scope','Initial deliverables','ACTIVE','proj-hash-1',1,1,1),
      ('Beta Internal','Other company project','Beta scope','Beta deliv','ACTIVE','proj-hash-2',2,2,5);`
  )

  await pool.query(
    `INSERT INTO company_colab_settings(company_id, enabled, base_url, encrypted_api_key, scopes)
     VALUES(1, TRUE, 'http://colab.local/api/v1', $1, '["read","write","admin"]'::jsonb);`,
    [encryptColabKey('hc_live_zoom_test_key_12345')]
  )

  // Mock Zoom API + OAuth + Colab AI upstream servers
  const upstreamCalls = []
  let tokenRefreshCount = 0
  let simulateChatForbidden = false
  let simulateTransientSyncError = false
  let currentValidAccessToken = 'zm_access_v1'
  let currentValidRefreshToken = 'zm_refresh_v1'

  const sampleVtt = [
    'WEBVTT',
    '',
    '1',
    '00:00:01.000 --> 00:00:05.000',
    'Alice Host: Welcome to the Cape Roasters Wholesale Portal kickoff.',
    '',
    '2',
    '00:00:06.000 --> 00:00:12.000',
    'Sam Client: We agreed to launch phase one with tiered wholesale pricing and invoice sync by Friday.',
    '',
  ].join('\n')

  const sampleMeetingChat = [
    '00:01:10\tFrom Alice Host to Everyone:\tSharing the Wholesale Portal spec link.',
    '00:02:05\tFrom Sam Client to Everyone:\tLooks great — please add CSV bulk upload to scope.',
  ].join('\n')

  const sampleUuidWithSlash = '/AbC+123/Def=='
  const doubleEncodedSampleUuid = encodeZoomMeetingIdentifier(sampleUuidWithSlash)
  assert.equal(doubleEncodedSampleUuid, encodeURIComponent(encodeURIComponent(sampleUuidWithSlash)))

  global.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.startsWith('http://127.0.0.1:')) {
      return realFetch(url, init)
    }

    const headers = {}
    if (init.headers) {
      for (const [k, v] of new Headers(init.headers).entries()) {
        headers[k.toLowerCase()] = v
      }
    }
    const bodyText = typeof init.body === 'string' ? init.body : ''
    upstreamCalls.push({ url: u, method: init.method || 'GET', headers, bodyText })

    // 1. Zoom OAuth Token Exchange & Refresh
    if (u === 'https://zoom.us/oauth/token') {
      const form = new URLSearchParams(bodyText)
      const grantType = form.get('grant_type')
      if (grantType === 'authorization_code') {
        assert.ok(form.get('code_verifier'), 'PKCE code_verifier must be sent')
        return Response.json({
          access_token: currentValidAccessToken,
          refresh_token: currentValidRefreshToken,
          token_type: 'bearer',
          expires_in: 3600,
          scope: 'user:read:user meeting:read:meeting meeting:write:meeting cloud_recording:read:recording meeting:read:summary team_chat:read:list_user_channels contact:read:list_contacts',
        })
      }
      if (grantType === 'refresh_token') {
        const sentRefresh = form.get('refresh_token')
        assert.equal(sentRefresh, currentValidRefreshToken, 'Must use latest rotated refresh token')
        tokenRefreshCount++
        currentValidAccessToken = `zm_access_v${tokenRefreshCount + 1}`
        currentValidRefreshToken = `zm_refresh_v${tokenRefreshCount + 1}`
        return Response.json({
          access_token: currentValidAccessToken,
          refresh_token: currentValidRefreshToken,
          token_type: 'bearer',
          expires_in: 3600,
          scope: 'user:read:user meeting:read:meeting meeting:write:meeting',
        })
      }
    }

    if (u.startsWith('https://zoom.us/oauth/revoke')) {
      return Response.json({ status: 'success' })
    }

    // 2. Zoom REST API v2
    if (u.startsWith('https://api.zoom.us/v2/')) {
      if (headers.authorization !== `Bearer ${currentValidAccessToken}`) {
        return Response.json({ code: 124, message: 'Access token is expired.' }, { status: 401 })
      }
      if (simulateTransientSyncError && u.includes('/past_meetings/')) {
        simulateTransientSyncError = false
        return Response.json({ message: 'Service temporarily unavailable' }, { status: 503 })
      }

      if (u === 'https://api.zoom.us/v2/users/me') {
        return Response.json({
          id: 'zm_user_1',
          account_id: 'zm_acct_alpha',
          email: 'alice@workx.test',
          first_name: 'Alice',
          last_name: 'Host',
          type: 2,
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/users/me/meetings') && (init.method || 'GET') === 'POST') {
        const parsed = JSON.parse(bodyText)
        return Response.json({
          id: 98765432101,
          uuid: 'sched-uuid-1',
          topic: parsed.topic,
          type: parsed.type,
          start_time: parsed.start_time || new Date().toISOString(),
          duration: parsed.duration || 45,
          timezone: parsed.timezone || 'UTC',
          host_id: 'zm_user_1',
          host_email: 'alice@workx.test',
          start_url: 'https://zoom.us/s/98765432101?zak=fresh_host_token',
          join_url: 'https://zoom.us/j/98765432101',
          password: '123456',
        })
      }

      if (u === 'https://api.zoom.us/v2/meetings/98765432101') {
        return Response.json({
          id: 98765432101,
          start_url: 'https://zoom.us/s/98765432101?zak=refreshed_token',
          join_url: 'https://zoom.us/j/98765432101',
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/users/me/meetings') && u.includes('type=upcoming_meetings')) {
        return Response.json({
          meetings: [
            {
              id: 8800112233,
              uuid: 'up-uuid-1',
              topic: 'Cape Roasters Sprint Review',
              type: 2,
              start_time: new Date(Date.now() + 86400_000).toISOString(),
              duration: 30,
              timezone: 'Africa/Johannesburg',
              join_url: 'https://zoom.us/j/8800112233',
            },
          ],
          next_page_token: '',
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/users/me/meetings') && u.includes('type=previous_meetings')) {
        // Test cursor pagination across 2 pages
        if (!u.includes('next_page_token=page2')) {
          return Response.json({
            meetings: [
              {
                id: 5511223344,
                uuid: sampleUuidWithSlash,
                topic: 'Cape Roasters Wholesale Portal Kickoff',
                type: 2,
                start_time: '2026-12-15T09:00:00Z',
                duration: 45,
                host_email: 'alice@workx.test',
              },
            ],
            next_page_token: 'page2',
          })
        }
        return Response.json({ meetings: [], next_page_token: '' })
      }

      if (u.startsWith('https://api.zoom.us/v2/users/me/recordings')) {
        return Response.json({ meetings: [], next_page_token: '' })
      }

      if (u.includes(`/past_meetings/${doubleEncodedSampleUuid}/participants`)) {
        return Response.json({
          participants: [
            { id: 'p1', name: 'Alice Host', user_email: 'alice@workx.test', duration: 2700, join_time: '2026-12-15T09:00:00Z', leave_time: '2026-12-15T09:45:00Z' },
            { id: 'p2', name: 'Sam Client', user_email: 'ops@example.org', duration: 2650, join_time: '2026-12-15T09:01:00Z', leave_time: '2026-12-15T09:45:00Z' },
          ],
          next_page_token: '',
        })
      }

      if (u.includes(`/past_meetings/${doubleEncodedSampleUuid}`)) {
        return Response.json({
          id: 5511223344,
          uuid: sampleUuidWithSlash,
          topic: 'Cape Roasters Wholesale Portal Kickoff',
          start_time: '2026-12-15T09:00:00Z',
          end_time: '2026-12-15T09:45:00Z',
          duration: 45,
          participants_count: 2,
          user_email: 'alice@workx.test',
          user_name: 'Alice Host',
        })
      }

      if (u.includes(`/meetings/${doubleEncodedSampleUuid}/recordings`)) {
        return Response.json({
          share_url: 'https://zoom.us/rec/share/sample-kickoff',
          recording_files: [
            {
              id: 'rec-mp4',
              file_type: 'MP4',
              file_extension: 'MP4',
              recording_type: 'shared_screen_with_speaker_view',
              play_url: 'https://zoom.us/rec/play/sample-mp4',
              download_url: 'https://zoom.us/rec/download/sample-mp4',
              file_size: 42000000,
              status: 'completed',
            },
            {
              id: 'rec-vtt',
              file_type: 'TRANSCRIPT',
              file_extension: 'VTT',
              recording_type: 'audio_transcript',
              play_url: 'https://zoom.us/rec/play/sample-vtt',
              download_url: 'https://zoom.us/rec/download/sample-vtt',
              file_size: 1200,
              status: 'completed',
            },
            {
              id: 'rec-chat',
              file_type: 'CHAT',
              file_extension: 'TXT',
              recording_type: 'chat_file',
              download_url: 'https://zoom.us/rec/download/sample-chat',
              file_size: 300,
              status: 'completed',
            },
          ],
        })
      }

      if (u.includes(`/meetings/${doubleEncodedSampleUuid}/meeting_summary`)) {
        return Response.json({
          summary_title: 'Wholesale Portal Kickoff Summary',
          summary_overview: 'Agreed to deliver the Cape Roasters Wholesale Portal with tiered trade pricing and invoice sync.',
          summary_details: [
            { label: 'Tiered Pricing', summary: 'Wholesale accounts get Bronze, Silver, Gold price lists.' },
          ],
          next_steps: ['Send API specification to Sam Client by Wednesday'],
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/chat/users/me/channels')) {
        if (simulateChatForbidden) {
          return Response.json(
            { code: 4711, message: 'Invalid access token, does not contain scopes:[team_chat:read:list_user_channels].' },
            { status: 403 }
          )
        }
        return Response.json({
          channels: [{ id: 'ch_eng_1', name: 'Delivery Team', type: 2 }],
          next_page_token: '',
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/chat/users/me/messages')) {
        return Response.json({
          messages: [
            {
              id: 'msg_101',
              sender: 'alice@workx.test',
              sender_display_name: 'Alice Host',
              message: 'Kickoff went great, uploading notes now.',
              date_time: '2026-12-15T10:00:00Z',
            },
          ],
          next_page_token: '',
        })
      }

      if (u.startsWith('https://api.zoom.us/v2/chat/users/me/contacts')) {
        if (u.includes('type=external')) {
          return Response.json({
            contacts: [
              {
                id: 'ext_sam',
                email: 'ops@example.org',
                first_name: 'Sam',
                last_name: 'Client',
                company: 'Cape Roasters Pty',
              },
            ],
            next_page_token: '',
          })
        }
        return Response.json({
          contacts: [
            {
              id: 'int_alice',
              email: 'alice@workx.test',
              first_name: 'Alice',
              last_name: 'Host',
              department: 'Engineering',
            },
          ],
          next_page_token: '',
        })
      }

      return Response.json({ code: 3001, message: 'Not found' }, { status: 404 })
    }

    // 3. Zoom Recording VTT & Chat Asset Downloads
    if (u === 'https://zoom.us/rec/download/sample-vtt') {
      return new Response(sampleVtt, { status: 200, headers: { 'content-type': 'text/vtt' } })
    }
    if (u === 'https://zoom.us/rec/download/sample-chat') {
      return new Response(sampleMeetingChat, { status: 200, headers: { 'content-type': 'text/plain' } })
    }

    // 4. Existing Hookitup Colab API + Colab AI (reused!)
    if (u === 'http://colab.local/api/v1/projects') {
      return Response.json({
        projects: [
          {
            id: 10,
            slug: 'wholesale-portal',
            name: 'Wholesale Portal',
            businessName: 'Cape Roasters',
            contactEmail: 'ops@example.org',
            status: 'active',
          },
        ],
      })
    }
    if (u === 'http://colab.local/api/v1/ai/status') {
      return Response.json({ configured: true, model: 'gemini-2.5-flash' })
    }
    if (u === 'http://colab.local/api/v1/ai/generate') {
      return Response.json({
        ok: true,
        result: {
          modelUsed: 'gemini-2.5-flash',
          projectName: 'Wholesale Portal',
          businessName: 'Cape Roasters',
          intro: 'Build the wholesale trade ordering portal with tiered pricing and CSV bulk upload.',
          accentColor: '#4F46E5',
          references: [],
          sections: [
            {
              group: 'Decisions',
              name: 'Launch Strategy',
              intro: '',
              tasks: [
                {
                  title: 'Launch Phase 1 with tiered wholesale pricing',
                  detail: 'Confirmed Bronze, Silver, Gold price lists for initial rollout.',
                  status: 'open',
                },
              ],
            },
            {
              group: 'Scope Changes',
              name: 'Additional Requests',
              intro: '',
              tasks: [
                {
                  title: 'Add CSV bulk order upload',
                  detail: 'Requested during kickoff chat. Owner: Alice Host. Due: Next Friday.',
                  status: 'open',
                },
              ],
            },
            {
              group: 'Action Items',
              name: 'Immediate Follow-ups',
              intro: '',
              tasks: [
                {
                  title: 'Configure Workx invoice sync webhook',
                  detail: 'Owner: Alice Host. Due: Wednesday.',
                  status: 'open',
                },
              ],
            },
          ],
        },
      })
    }
    if (u === 'http://colab.local/api/v1/projects/wholesale-portal/batch-import') {
      return Response.json({ saved: true, sectionsCreated: 1, sectionsUpdated: 0, tasksAdded: 1 })
    }

    return Response.json({ error: 'Unhandled mock URL: ' + u }, { status: 404 })
  }

  const origin = 'http://127.0.0.1:' + server.address().port
  async function callApi(userId, companyId, apiPath, method = 'GET', body, expectedStatus = 200) {
    const token = typeof userId === 'number' ? signAdminToken(userId) : userId
    const res = await realFetch(origin + '/api/v1' + apiPath, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        company: String(companyId),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    assert.equal(res.status, expectedStatus, `${method} ${apiPath} -> ${res.status}: ${text}`)
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
  }

  // =========================================================================
  // 1. Role Permissions & API Key Restrictions
  // =========================================================================
  await callApi(3, 1, '/zoom/settings', 'GET', undefined, 403) // billing forbidden
  await callApi(4, 1, '/zoom/settings', 'GET', undefined, 403) // project forbidden
  await callApi(3, 1, '/zoom/meetings', 'GET', undefined, 403)
  await callApi(4, 1, '/zoom/meetings', 'GET', undefined, 403)
  const scopedKey = (await callApi(2, 1, '/api-keys', 'POST', { name: 'Billing Read', scopes: ['invoices:read'] }, 201)).plain_key
  await callApi(scopedKey, 1, '/zoom/meetings', 'GET', undefined, 403)

  // =========================================================================
  // 2. Encrypted Credentials Storage & Zero Plaintext Leakage
  // =========================================================================
  const clientIdVal = 'zm_cid_' + crypto.randomUUID()
  const clientSecretVal = 'zm_csec_' + crypto.randomUUID()
  const webhookSecretVal = 'zm_whsec_' + crypto.randomUUID()

  const savedSettings = await callApi(2, 1, '/zoom/settings', 'PUT', {
    client_id: clientIdVal,
    client_secret: clientSecretVal,
    webhook_secret: webhookSecretVal,
    auto_sync_enabled: true,
    auto_analyze_enabled: true,
  })
  assert.equal(savedSettings.data.configured, true)
  assert.equal(savedSettings.data.credentials.has_client_id, true)
  assert.equal(savedSettings.data.credentials.has_client_secret, true)
  assert.equal(savedSettings.data.credentials.has_webhook_secret, true)

  // Ensure secrets NEVER appear in API responses or raw ciphertext in PostgreSQL
  const serializedSettings = JSON.stringify(savedSettings)
  assert.ok(!serializedSettings.includes(clientIdVal))
  assert.ok(!serializedSettings.includes(clientSecretVal))
  assert.ok(!serializedSettings.includes(webhookSecretVal))

  const rawCredRows = await pool.query('SELECT name, ciphertext FROM company_credentials WHERE company_id = 1')
  for (const r of rawCredRows.rows) {
    assert.ok(!r.ciphertext.includes(clientIdVal))
    assert.ok(!r.ciphertext.includes(clientSecretVal))
    assert.ok(!r.ciphertext.includes(webhookSecretVal))
  }
  assert.equal(await credential(1, ZOOM_CRED_CLIENT_ID), clientIdVal)
  assert.equal(await credential(1, ZOOM_CRED_CLIENT_SECRET), clientSecretVal)
  assert.equal(await credential(1, ZOOM_CRED_WEBHOOK_SECRET), webhookSecretVal)
  assert.equal(await credential(2, ZOOM_CRED_CLIENT_ID), null) // multi-company isolation

  // Blank secret fields must preserve saved credentials
  await callApi(2, 1, '/zoom/settings', 'PUT', { client_secret: '', auto_sync_enabled: true })
  assert.equal(await credential(1, ZOOM_CRED_CLIENT_SECRET), clientSecretVal)

  // =========================================================================
  // 3. OAuth 2.0 + PKCE Flow, Single-Use State, Auto Token Refresh & Mutex
  // =========================================================================
  const startOauth = await callApi(2, 1, '/zoom/oauth/start', 'POST', { redirect_after: '/admin/settings/zoom' })
  const authUrl = new URL(startOauth.authorize_url)
  assert.equal(authUrl.origin + authUrl.pathname, 'https://zoom.us/oauth/authorize')
  assert.equal(authUrl.searchParams.get('client_id'), clientIdVal)
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'https://workx.example.test/api/v1/zoom/oauth/callback')
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256')
  const stateParam = authUrl.searchParams.get('state')
  assert.ok(stateParam)

  const cbRes = await realFetch(
    `${origin}/api/v1/zoom/oauth/callback?code=auth_code_123&state=${encodeURIComponent(stateParam)}`,
    { redirect: 'manual' }
  )
  assert.equal(cbRes.status, 302)
  assert.match(cbRes.headers.get('location') || '', /zoom_oauth=connected/)

  // Replay of same state must fail cleanly (single-use)
  const replayCb = await realFetch(
    `${origin}/api/v1/zoom/oauth/callback?code=auth_code_123&state=${encodeURIComponent(stateParam)}`,
    { redirect: 'manual' }
  )
  assert.equal(replayCb.status, 302)
  assert.match(replayCb.headers.get('location') || '', /zoom_oauth=error/)

  // Verify encrypted tokens stored and connection test succeeds
  const storedTokens = await credentialJson(1, ZOOM_CRED_TOKENS)
  assert.equal(storedTokens.access_token, 'zm_access_v1')
  const testRes = await callApi(2, 1, '/zoom/settings/test', 'POST')
  assert.equal(testRes.ok, true)
  assert.equal(testRes.user.email, 'alice@workx.test')

  // Simulate expired token + concurrent requests to verify serialized token renewal & rotation
  await setCredential(1, ZOOM_CRED_TOKENS, {
    ...storedTokens,
    expires_at: new Date(Date.now() - 10_000).toISOString(),
  })
  const [t1, t2] = await Promise.all([
    callApi(2, 1, '/zoom/settings/test', 'POST'),
    callApi(2, 1, '/zoom/settings/test', 'POST'),
  ])
  assert.equal(t1.ok, true)
  assert.equal(t2.ok, true)
  assert.equal(tokenRefreshCount, 1, 'Concurrent calls must share one serialized refresh')
  const rotated = await credentialJson(1, ZOOM_CRED_TOKENS)
  assert.equal(rotated.access_token, 'zm_access_v2')
  assert.equal(rotated.refresh_token, 'zm_refresh_v2')

  // =========================================================================
  // 4. External Launch & Schedule Meeting (No Embedded Client)
  // =========================================================================
  const launched = await callApi(
    2,
    1,
    '/zoom/meetings',
    'POST',
    {
      mode: 'instant',
      topic: 'Cape Roasters Quick Call',
      customer_id: 1,
      colab_project_slug: 'wholesale-portal',
    },
    201
  )
  assert.match(launched.start_url, /^https:\/\/zoom\.us\/s\//)
  assert.match(launched.join_url, /^https:\/\/zoom\.us\/j\//)
  const freshLaunch = await callApi(2, 1, `/zoom/meetings/${launched.data.id}/launch-url`, 'POST')
  assert.match(freshLaunch.launch_url, /refreshed_token/)

  // Cross-company link attempt must be rejected
  await callApi(2, 1, '/zoom/meetings', 'POST', { mode: 'instant', topic: 'Bad', customer_id: 2 }, 422)

  // =========================================================================
  // 5. Webhook Verification, CRC Validation, Deduplication & Post-Meeting Pipeline
  // =========================================================================
  async function postWebhook(payloadObj, opts = {}) {
    const raw = JSON.stringify(payloadObj)
    const ts = opts.timestamp || String(Math.floor(Date.now() / 1000))
    const sig = opts.signature || computeZoomSignature(raw, ts, opts.secret || webhookSecretVal)
    return realFetch(origin + '/api/v1/zoom/webhook' + (opts.slug ? '/' + opts.slug : ''), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-zm-request-timestamp': ts,
        'x-zm-signature': sig,
        ...(opts.trackingId ? { 'x-zm-trackingid': opts.trackingId } : {}),
      },
      body: raw,
    })
  }

  // Bad signature -> 401
  const badSigRes = await postWebhook({ event: 'meeting.ended', payload: {} }, { signature: 'v0=deadbeef' })
  assert.equal(badSigRes.status, 401)

  // Stale timestamp -> 401
  const staleRes = await postWebhook(
    { event: 'meeting.ended', payload: {} },
    { timestamp: String(Math.floor(Date.now() / 1000) - 900) }
  )
  assert.equal(staleRes.status, 401)

  // endpoint.url_validation CRC challenge
  const crcRes = await postWebhook({
    event: 'endpoint.url_validation',
    payload: { plainToken: 'zoom-crc-plain-token-xyz' },
  })
  assert.equal(crcRes.status, 200)
  const crcJson = await crcRes.json()
  assert.equal(crcJson.plainToken, 'zoom-crc-plain-token-xyz')
  assert.equal(
    crcJson.encryptedToken,
    crypto.createHmac('sha256', webhookSecretVal).update('zoom-crc-plain-token-xyz').digest('hex')
  )

  // meeting.summary_completed + duplicate delivery deduplication
  const summaryWebhookPayload = {
    event: 'meeting.summary_completed',
    event_ts: Date.now(),
    payload: {
      account_id: 'zm_acct_alpha',
      object: {
        id: 5511223344,
        uuid: sampleUuidWithSlash,
        topic: 'Cape Roasters Wholesale Portal Kickoff',
        start_time: '2026-12-15T09:00:00Z',
        end_time: '2026-12-15T09:45:00Z',
        duration: 45,
      },
    },
  }
  const wh1 = await postWebhook(summaryWebhookPayload, { trackingId: 'trk-001' })
  assert.equal(wh1.status, 200)
  const wh1Json = await wh1.json()
  assert.equal(wh1Json.queued, true)

  const wh2 = await postWebhook(summaryWebhookPayload, { trackingId: 'trk-001' })
  assert.equal(wh2.status, 200)
  const wh2Json = await wh2.json()
  assert.equal(wh2Json.deduplicated, true)

  // Drain background job queue (runs syncSingleMeetingArtifacts + Colab AI extraction + matcher)
  const processedCount = await drainDueZoomJobs(20)
  assert.ok(processedCount >= 1)

  // Verify meeting persisted with VTT transcript, AI summary, in-meeting chat, AI insights, and client/project suggestions
  const historyRes = await callApi(2, 1, '/zoom/meetings?view=history&search=tiered+wholesale+pricing')
  assert.equal(historyRes.data.length, 1)
  const kickoff = historyRes.data[0]
  assert.equal(kickoff.has_transcript, true)
  assert.equal(kickoff.has_ai_summary, true)
  assert.equal(kickoff.has_recording, true)
  assert.equal(kickoff.ai_analysis_status, 'completed')
  assert.match(kickoff.search_snippet || '', /wholesale/i)

  // Company 2 MUST NOT see Company 1's meetings
  const betaHistory = await callApi(5, 2, '/zoom/meetings?view=all')
  assert.equal(betaHistory.data.length, 0)
  await callApi(5, 2, `/zoom/meetings/${kickoff.id}`, 'GET', undefined, 404)

  // Inspect full meeting detail
  const detail = (await callApi(2, 1, `/zoom/meetings/${kickoff.id}`)).data
  assert.match(detail.transcript_text, /Alice Host: Welcome to the Cape Roasters/)
  assert.ok(detail.meeting_chat_messages.length === 2, 'In-meeting chat messages must be parsed')
  assert.ok(detail.suggested_links_json.customers.some((c) => c.id === 1), 'Must suggest Cape Roasters client')
  assert.ok(detail.suggested_links_json.projects.some((p) => p.slug === 'wholesale-portal'), 'Must suggest Wholesale Portal Colab project')
  assert.ok(detail.action_items.length >= 3, 'Must persist extracted decisions, scope changes, and action items')

  // Verify project-brief endpoint for reusing Colab AI Project Builder
  const brief = (await callApi(2, 1, `/zoom/meetings/${kickoff.id}/project-brief`)).data
  assert.match(brief.prompt_text, /Cape Roasters Wholesale Portal Kickoff/)
  assert.match(brief.prompt_text, /tiered wholesale pricing/)

  // Approve an action item -> converts into Colab project task
  const scopeChangeItem = detail.action_items.find((i) => i.item_type === 'scope_change')
  assert.ok(scopeChangeItem)
  const approvedColab = (
    await callApi(2, 1, `/zoom/action-items/${scopeChangeItem.id}/approve`, 'POST', {
      convert_to_task: true,
      target_colab_project_slug: 'wholesale-portal',
    })
  ).data
  assert.equal(approvedColab.approval_status, 'converted')
  assert.ok(upstreamCalls.some((c) => c.url.endsWith('/projects/wholesale-portal/batch-import')))

  // Approve another action item -> appends to Local Workx project deliverables
  const followUpItem = detail.action_items.find((i) => i.item_type === 'action_item' && i.approval_status === 'pending')
  assert.ok(followUpItem)
  const approvedLocal = (
    await callApi(2, 1, `/zoom/action-items/${followUpItem.id}/approve`, 'POST', {
      convert_to_task: true,
      target_project_id: 1,
    })
  ).data
  assert.equal(approvedLocal.approval_status, 'converted')
  const updatedLocalProj = await queryOne('SELECT deliverables FROM projects WHERE id = 1')
  assert.match(updatedLocalProj.deliverables, /\[Zoom: Cape Roasters Wholesale Portal Kickoff\]/)

  // =========================================================================
  // 6. Full Sync, Graceful Degradation (Team Chat 403), Contacts & Linking
  // =========================================================================
  simulateChatForbidden = true
  const syncRes = await callApi(2, 1, '/zoom/sync', 'POST', { scope: 'all', immediate: true })
  assert.equal(syncRes.status, 'partial', 'Missing Team Chat scope should yield partial sync without crashing')
  assert.ok(syncRes.summary.warnings.some((w) => /Team Chat unavailable/i.test(w)))

  const contactsRes = await callApi(2, 1, '/zoom/contacts')
  const samContact = contactsRes.data.find((c) => c.email === 'ops@example.org')
  assert.ok(samContact)
  assert.equal(samContact.suggested_customer?.id, 1)
  await callApi(2, 1, `/zoom/contacts/${samContact.id}`, 'PATCH', { customer_id: 1 })
  const contactsAfter = await callApi(2, 1, '/zoom/contacts?unlinked_only=1')
  assert.ok(!contactsAfter.data.some((c) => c.id === samContact.id))

  // Global search includes Zoom meetings
  const globalSearch = await callApi(2, 1, '/search?search=Kickoff')
  assert.ok(globalSearch.zoom_meetings.some((m) => m.id === kickoff.id))

  // =========================================================================
  // 7. Job Retry Backoff on Transient Error & Disconnect
  // =========================================================================
  simulateTransientSyncError = true
  const retryJob = await enqueueZoomJob({
    companyId: 1,
    jobType: 'reconcile',
    dedupeKey: 'test-reconcile-1',
    maxAttempts: 3,
  })
  assert.ok(retryJob.id > 0)
  await drainDueZoomJobs(5)
  const jobRow = await queryOne('SELECT status FROM zoom_sync_jobs WHERE id = $1', [retryJob.id])
  assert.equal(jobRow.status, 'completed')

  // Disconnect clears OAuth tokens cleanly while preserving synced history
  const discRes = await callApi(2, 1, '/zoom/disconnect', 'POST')
  assert.equal(discRes.data.connected, false)
  assert.equal(await credentialJson(1, ZOOM_CRED_TOKENS), null)
  const historyAfterDisconnect = await callApi(2, 1, '/zoom/meetings?view=history')
  assert.ok(historyAfterDisconnect.data.length >= 1, 'Historical meetings must remain after disconnect')
})
