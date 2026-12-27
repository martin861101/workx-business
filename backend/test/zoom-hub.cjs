// Run after npm run build, with TEST_DATABASE_URL set to a disposable PostgreSQL database.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Pool } = require('pg')

test('Zoom Canvas & Hub — sync, FTS search, imports, bulk linking, Colab Files push, multi-source AI builder & isolation', async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must be set')
  const schema = 'zoom_hub_' + crypto.randomBytes(8).toString('hex')
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  const root = fs.mkdtempSync('/tmp/ct-zoom-hub-test-')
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
  const { setCredential } = require('../dist/services/credentials')
  const {
    ZOOM_CRED_CLIENT_ID,
    ZOOM_CRED_CLIENT_SECRET,
    ZOOM_CRED_WEBHOOK_SECRET,
    ZOOM_CRED_TOKENS,
  } = require('../dist/services/zoomClient')
  const { computeZoomSignature } = require('../dist/services/zoomWebhooks')
  const { stopZoomSchedulers } = require('../dist/jobs/zoomSync')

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

  // Verify migration 002_zoom_canvas_hub.sql was recorded and zoom_hub_items exists
  const migRow = await queryOne(
    "SELECT name FROM schema_migrations WHERE name = '002_zoom_canvas_hub.sql'"
  )
  assert.ok(migRow, '002_zoom_canvas_hub.sql should be recorded in schema_migrations')

  // Seed two companies, users with every role, customers, local projects, and Colab settings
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
    [encryptColabKey('hc_live_zoom_hub_test_key')]
  )

  // Seed Zoom credentials + connected OAuth state for company 1
  const webhookSecret = 'whsec_hub_test_secret_123'
  await setCredential(1, ZOOM_CRED_CLIENT_ID, 'zm_client_id_hub')
  await setCredential(1, ZOOM_CRED_CLIENT_SECRET, 'zm_client_secret_hub')
  await setCredential(1, ZOOM_CRED_WEBHOOK_SECRET, webhookSecret)
  await setCredential(1, ZOOM_CRED_TOKENS, {
    access_token: 'zm_hub_access_v1',
    refresh_token: 'zm_hub_refresh_v1',
    token_type: 'bearer',
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    scope:
      'user:read:user meeting:read:list_upcoming_meetings meeting:read:list_summaries meeting:read:summary cloud_recording:read:meeting_transcript docs:read:list_files hub:read:list_shared_folders hub:read:file_content team_chat:read:list_user_files whiteboard:read:list_whiteboards clips:read:list_clips',
  })
  await pool.query(
    `INSERT INTO company_zoom_integrations(
       company_id, enabled, connected, zoom_account_id, zoom_user_id, zoom_user_email, zoom_user_name,
       oauth_scopes, last_status, auto_sync_enabled, auto_analyze_enabled
     ) VALUES (
       1, TRUE, TRUE, 'zm_acct_hub', 'zm_user_hub', 'alice@workx.test', 'Alice Host',
       '["user:read:user","docs:read:list_files","hub:read:list_shared_folders","team_chat:read:list_user_files"]'::jsonb,
       'connected', TRUE, TRUE
     )`
  )

  // Seed a scoped API key for company 1 to verify 403 rejection on /zoom/*
  const rawApiKey = 'ctk_hubtest_' + crypto.randomBytes(16).toString('hex')
  const keyHash = crypto.createHash('sha256').update(rawApiKey).digest('hex')
  await pool.query(
    `INSERT INTO api_keys(company_id, user_id, name, key_prefix, key_hash, scopes)
     VALUES (1, 1, 'Scoped CI Key', $1, $2, '["read","write"]'::jsonb)`,
    [rawApiKey.slice(0, 14), keyHash]
  )

  // Mock upstream Zoom API & Colab API
  let simulateRestrictedWhiteboardsAndClips = false
  const colabFileUploads = []
  const colabFileLinks = []
  const aiCalls = []

  const samplePdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
  const sampleVtt = [
    'WEBVTT',
    '',
    '1',
    '00:00:01.000 --> 00:00:05.000',
    'Alice Host: Let us finalize the Cape Roasters Wholesale Portal Canvas roadmap.',
    '',
    '2',
    '00:00:06.000 --> 00:00:12.000',
    'Sam Client: Please include batch roasting inventory and automated invoice reminders.',
  ].join('\n')

  global.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.startsWith('http://127.0.0.1:')) {
      return realFetch(url, init)
    }

    const method = (init.method || 'GET').toUpperCase()
    const bodyText = typeof init.body === 'string' ? init.body : ''

    // Zoom API v2 mocks
    if (u.startsWith('https://api.zoom.us/v2/')) {
      // Upcoming meetings: simulate /users/me/meetings returning 403 missing scope so fallback to /users/me/upcoming_meetings is exercised!
      if (u.includes('/users/me/meetings?')) {
        return Response.json(
          { code: 4711, message: 'Invalid access token, does not contain scopes: [meeting:read:list_meetings].' },
          { status: 403 }
        )
      }
      if (u.includes('/users/me/upcoming_meetings')) {
        return Response.json({
          meetings: [
            {
              id: 880112233,
              uuid: 'upcoming-uuid-1',
              topic: 'Cape Roasters Sprint 2 Review',
              start_time: new Date(Date.now() + 86400_000).toISOString(),
              duration: 45,
              join_url: 'https://zoom.us/j/880112233',
            },
          ],
        })
      }

      // Meeting history: /users/me/recordings returns 403, so Source C (/users/me/meeting_summaries) discovers the past meeting!
      if (u.includes('/users/me/recordings')) {
        return Response.json(
          { code: 4711, message: 'Invalid access token, does not contain scopes: [cloud_recording:read:list_user_recordings].' },
          { status: 403 }
        )
      }
      if (u.includes('/users/me/meeting_summaries')) {
        return Response.json({
          summaries: [
            {
              meeting_id: 9900445566,
              meeting_uuid: 'past-summary-uuid-1',
              meeting_topic: 'Cape Roasters Portal Discovery Call',
              meeting_start_time: new Date(Date.now() - 86400_000).toISOString(),
              meeting_host_email: 'alice@workx.test',
              summary_overview:
                'Discussed Cape Roasters B2B wholesale ordering portal, tiered pricing, and ERP sync.',
            },
          ],
        })
      }
      if (u.includes('/meetings/past-summary-uuid-1/meeting_summary')) {
        return Response.json({
          meeting_topic: 'Cape Roasters Portal Discovery Call',
          summary_overview:
            'Cape Roasters needs a B2B wholesale ordering portal with tiered pricing and automated ERP invoice sync.',
          summary_details: [
            {
              label: 'Key Requirements',
              summary: 'Build wholesale catalog, tier discounts, and batch roasting inventory tracking.',
            },
          ],
          next_steps: [
            'Draft wholesale portal architecture Canvas doc',
            'Deliver Phase 1 milestone schedule by Friday',
          ],
        })
      }
      if (u.includes('/meetings/past-summary-uuid-1/recordings')) {
        return Response.json({
          id: 9900445566,
          uuid: 'past-summary-uuid-1',
          topic: 'Cape Roasters Portal Discovery Call',
          share_url: 'https://zoom.us/rec/share/roasters-rec-1',
          recording_files: [
            {
              id: 'rec-mp4-1',
              file_type: 'MP4',
              recording_type: 'shared_screen_with_speaker_view',
              file_size: 42000000,
              play_url: 'https://zoom.us/rec/play/roasters-rec-1',
              download_url: 'https://zoom.us/rec/download/roasters-rec-1.mp4',
            },
            {
              id: 'rec-vtt-1',
              file_type: 'TRANSCRIPT',
              file_extension: 'VTT',
              download_url: 'https://zoom.us/rec/download/roasters-transcript-1.vtt',
            },
          ],
        })
      }
      if (u.includes('/past_meetings/past-summary-uuid-1/participants')) {
        return Response.json({
          participants: [
            { name: 'Alice Host', user_email: 'alice@workx.test', duration: 1800 },
            { name: 'Sam Client', user_email: 'ops@example.org', duration: 1750 },
          ],
        })
      }

      // 1A. Zoom Hub Shared Folders
      if (u.includes('/hub/shared_folders')) {
        return Response.json({
          shared_folders: [
            {
              shared_folder_id: 'sf_roasters_1',
              shared_folder_name: 'Cape Roasters Client Hub',
              shared_folder_link: 'https://docs.zoom.us/folder/sf_roasters_1',
              modified_time: '2026-04-10T10:00:00Z',
            },
          ],
        })
      }

      // 1B. Zoom Docs/Canvas children (root + shared folder)
      if (u.includes('/docs/files/root/children')) {
        return Response.json({
          files: [
            {
              file_id: 'doc_canvas_arch_1',
              file_name: 'Cape Roasters Architecture Canvas',
              file_type: 'doc',
              web_url: 'https://docs.zoom.us/doc/doc_canvas_arch_1',
              owner_name: 'Alice Host',
              owner_email: 'alice@workx.test',
              modified_time: '2026-04-11T12:00:00Z',
            },
            {
              file_id: 'doc_table_pricing_2',
              file_name: 'Wholesale Tier Pricing Matrix',
              file_type: 'spreadsheet',
              web_url: 'https://docs.zoom.us/doc/doc_table_pricing_2',
              owner_name: 'Alice Host',
              owner_email: 'alice@workx.test',
              modified_time: '2026-04-11T13:00:00Z',
            },
          ],
        })
      }
      if (u.includes('/docs/files/sf_roasters_1/children')) {
        return Response.json({
          files: [
            {
              file_id: 'doc_async_spec_3',
              file_name: 'Cape Roasters SLA & Rollout Checklist',
              file_type: 'doc',
              web_url: 'https://docs.zoom.us/doc/doc_async_spec_3',
              owner_name: 'Alice Host',
              modified_time: '2026-04-12T09:00:00Z',
            },
          ],
        })
      }

      // Direct metadata lookup for URL/ID import
      if (u.includes('/docs/files/doc_manual_import_9') && !u.includes('/content') && !u.includes('/children')) {
        return Response.json({
          file_id: 'doc_manual_import_9',
          file_name: 'Imported Canvas Scope Brief',
          file_type: 'doc',
          web_url: 'https://docs.zoom.us/doc/doc_manual_import_9',
          owner_name: 'Alice Host',
          modified_time: '2026-04-13T08:00:00Z',
        })
      }

      // Hub Content Export API
      if (u.includes('/hub/files/doc_canvas_arch_1/content')) {
        return Response.json({
          file_name: 'Cape Roasters Architecture Canvas',
          file_content:
            '# Cape Roasters Portal Architecture\n\n- Next.js wholesale storefront\n- PostgreSQL inventory ledger\n- Webhook invoice synchronization with Workx\n- Quantum Espresso telemetry module',
        })
      }
      if (u.includes('/hub/files/doc_table_pricing_2/content')) {
        return Response.json({
          file_name: 'Wholesale Tier Pricing Matrix',
          file_content: 'Tier,MinKg,DiscountPct\nBronze,10,5\nSilver,50,12\nGold,200,20',
        })
      }
      if (u.includes('/hub/files/doc_manual_import_9/content')) {
        return Response.json({
          file_name: 'Imported Canvas Scope Brief',
          file_content: '# Imported Brief\n\nDeliver client onboarding checklist and API sandbox.',
        })
      }
      // Simulate Hub direct content 404 for doc_async_spec_3 -> falls back to async /docs/exports!
      if (u.includes('/hub/files/doc_async_spec_3/content') || u.includes('/docs/files/doc_async_spec_3/content')) {
        return Response.json({ message: 'Not available directly' }, { status: 404 })
      }
      if (u.endsWith('/docs/exports') && method === 'POST') {
        const parsed = JSON.parse(bodyText || '{}')
        return Response.json({ export_id: 'exp_' + parsed.file_id })
      }
      if (u.includes('/docs/exports/exp_doc_async_spec_3/status')) {
        return Response.json({
          status: 'completed',
          file_name: 'Cape Roasters SLA & Rollout Checklist',
          download_url: 'https://docs.zoom.us/downloads/exp_doc_async_spec_3.md',
        })
      }

      // 1C. Zoom Docs Archives (My Notes)
      if (u.includes('/docs/archives')) {
        return Response.json({
          archives: [
            {
              file_id: 'note_archive_1',
              file_name: 'Roasters Founder Discovery Note',
              product: 'my_notes',
              download_url: 'https://docs.zoom.us/archives/note_archive_1.json',
              archive_time: '2026-04-12T15:00:00Z',
            },
          ],
        })
      }

      // 2. Whiteboards
      if (u.includes('/whiteboards')) {
        if (simulateRestrictedWhiteboardsAndClips) {
          return Response.json(
            { code: 4711, message: 'Invalid access token, does not contain scopes: [whiteboard:read:list_whiteboards].' },
            { status: 403 }
          )
        }
        return Response.json({
          whiteboards: [
            {
              whiteboard_id: 'wb_flow_1',
              name: 'Roasters Checkout Wireframe Whiteboard',
              share_link: 'https://zoom.us/wb/wb_flow_1',
              owner_name: 'Alice Host',
              modified_at: '2026-04-12T11:00:00Z',
            },
          ],
        })
      }

      // 3. Clips
      if (u.includes('/clips')) {
        if (simulateRestrictedWhiteboardsAndClips) {
          return Response.json(
            { code: 4711, message: 'Invalid access token, does not contain scopes: [clips:read:list_clips].' },
            { status: 403 }
          )
        }
        return Response.json({
          clips: [
            {
              clip_id: 'clip_demo_1',
              title: 'Roasters Prototype Walkthrough Clip',
              description: '3-minute walkthrough of the wholesale ordering UX',
              share_url: 'https://zoom.us/clips/share/clip_demo_1',
              file_size: 8500000,
              created_at: '2026-04-12T14:00:00Z',
            },
          ],
        })
      }

      // 4. Team Chat Shared Files (1 text MD file + 1 binary PDF spec)
      if (u.includes('/chat/users/me/files')) {
        return Response.json({
          files: [
            {
              file_id: 'chat_file_md_1',
              file_name: 'roasters-requirements.md',
              file_size: 420,
              download_url: 'https://files.zoom.us/chat/roasters-requirements.md',
              file_url: 'https://zoom.us/chat/files/chat_file_md_1',
              channel_name: 'Cape Roasters Delivery',
              sender_name: 'Sam Client',
              sender_email: 'ops@example.org',
              date_time: '2026-04-12T16:00:00Z',
            },
            {
              file_id: 'chat_file_pdf_2',
              file_name: 'roasters-signed-sow.pdf',
              file_size: samplePdfBytes.length,
              download_url: 'https://files.zoom.us/chat/roasters-signed-sow.pdf',
              file_url: 'https://zoom.us/chat/files/chat_file_pdf_2',
              channel_name: 'Cape Roasters Delivery',
              sender_name: 'Sam Client',
              sender_email: 'ops@example.org',
              date_time: '2026-04-12T16:05:00Z',
            },
          ],
        })
      }

      if (u.includes('/chat/users/me/channels')) {
        return Response.json({ channels: [] })
      }
      if (u.includes('/contacts')) {
        return Response.json({ contacts: [] })
      }

      return Response.json({ message: 'Unmocked Zoom URL: ' + u }, { status: 404 })
    }

    // Zoom File / Archive / Transcript Downloads
    if (u === 'https://zoom.us/rec/download/roasters-transcript-1.vtt') {
      return new Response(sampleVtt, { status: 200, headers: { 'content-type': 'text/vtt' } })
    }
    if (u === 'https://docs.zoom.us/downloads/exp_doc_async_spec_3.md') {
      return new Response('# SLA & Rollout Checklist\n\n99.9% uptime SLA and phased rollout over 4 weeks.', {
        status: 200,
        headers: { 'content-type': 'text/markdown' },
      })
    }
    if (u === 'https://docs.zoom.us/archives/note_archive_1.json') {
      return Response.json({
        title: 'Roasters Founder Discovery Note',
        blocks: [
          { text: 'Founder wants automated weekly standing orders for cafes.' },
          { text: 'Priority: Mobile-friendly reorder flow and Xero export.' },
        ],
      })
    }
    if (u === 'https://files.zoom.us/chat/roasters-requirements.md') {
      return new Response('## Requirements\n- Single sign-on for wholesale buyers\n- Custom delivery windows', {
        status: 200,
        headers: { 'content-type': 'text/markdown' },
      })
    }
    if (u === 'https://files.zoom.us/chat/roasters-signed-sow.pdf') {
      return new Response(samplePdfBytes, {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      })
    }

    // Colab API mocks
    if (u.startsWith('http://colab.local/api/v1/')) {
      if (u.endsWith('/projects') && method === 'GET') {
        return Response.json({
          projects: [
            {
              slug: 'cape-roasters-portal',
              name: 'Cape Roasters Portal',
              description: 'B2B wholesale ordering portal',
            },
          ],
        })
      }
      if (u.endsWith('/projects/cape-roasters-portal') && method === 'GET') {
        return Response.json({
          project: {
            slug: 'cape-roasters-portal',
            name: 'Cape Roasters Portal',
          },
        })
      }
      if (u.endsWith('/projects/cape-roasters-portal/files') && method === 'POST') {
        if (init.body instanceof FormData) {
          colabFileUploads.push({ url: u, method })
          return Response.json(
            {
              file: {
                id: 1000 + colabFileUploads.length,
                name: 'uploaded.md',
                category: 'Specs',
              },
            },
            { status: 201 }
          )
        }
        const parsed = JSON.parse(bodyText || '{}')
        colabFileLinks.push(parsed)
        return Response.json(
          {
            file: {
              id: 2000 + colabFileLinks.length,
              title: parsed.title,
              url: parsed.url,
              category: parsed.category,
            },
          },
          { status: 201 }
        )
      }
      if (u.endsWith('/ai/status') && method === 'GET') {
        return Response.json({ configured: true, model: 'gemini-2.5-flash' })
      }
      if (u.endsWith('/ai/generate') && method === 'POST') {
        const parsed = JSON.parse(bodyText || '{}')
        aiCalls.push(parsed)
        return Response.json({
          ok: true,
          result: {
            projectName: 'Cape Roasters Wholesale Portal',
            businessName: 'Cape Roasters',
            intro: 'AI synthesized architecture and pricing plan from Zoom Canvas & Hub materials.',
            modelUsed: 'gemini-2.5-flash',
            sections: [
              {
                group: 'Requirements',
                name: 'Wholesale Storefront',
                tasks: [
                  {
                    title: 'Implement tiered wholesale pricing matrix',
                    detail: 'Support Bronze/Silver/Gold kg tiers',
                  },
                ],
              },
              {
                group: 'Action Items',
                name: 'Follow-ups',
                tasks: [
                  {
                    title: 'Build Workx invoice webhook sync',
                    detail: 'Owner: Alice. Due: Friday.',
                  },
                ],
              },
            ],
          },
        })
      }
      return Response.json({ message: 'Unmocked Colab URL: ' + u }, { status: 404 })
    }

    return Response.json({ message: 'Unexpected external fetch: ' + u }, { status: 500 })
  }

  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const tokenOwner = signAdminToken(1)
  const tokenAdmin1 = signAdminToken(2)
  const tokenBilling1 = signAdminToken(3)
  const tokenProject1 = signAdminToken(4)
  const tokenAdmin2 = signAdminToken(5)

  async function apiReq(reqPath, { method = 'GET', token = tokenAdmin1, companyId = 1, body, headers = {} } = {}) {
    const hdrs = { ...headers }
    if (token) hdrs.Authorization = `Bearer ${token}`
    if (companyId) hdrs.company = String(companyId)
    let finalBody = body
    if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
      hdrs['Content-Type'] = 'application/json'
      finalBody = JSON.stringify(body)
    }
    const res = await realFetch(base + reqPath, { method, headers: hdrs, body: finalBody })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // non-json response
    }
    return { status: res.status, headers: res.headers, text, json }
  }

  // =========================================================================
  // 1. Full Sync: Upcoming fallback + Summaries discovery + All Canvas/Hub sources
  // =========================================================================
  const syncRes = await apiReq('/zoom/sync', { method: 'POST', body: { scope: 'all', immediate: true } })
  assert.equal(syncRes.status, 200, syncRes.text)
  assert.equal(syncRes.json.summary.upcoming, 1, 'Upcoming fallback (/users/me/upcoming_meetings) should sync 1 meeting')
  assert.ok(syncRes.json.summary.history >= 1, 'Summaries discovery (/users/me/meeting_summaries) should sync past meeting')
  assert.ok(syncRes.json.summary.hub_items >= 8, `Expected >= 8 Hub items synced, got ${syncRes.json.summary.hub_items}`)

  // List all Hub items and verify every source was captured
  const listAll = await apiReq('/zoom/hub/items?limit=100')
  assert.equal(listAll.status, 200, listAll.text)
  const items = listAll.json.data
  const byKey = new Map(items.map((it) => [it.zoom_item_key, it]))

  assert.ok(byKey.has('hub_shared_folder:sf_roasters_1'), 'Shared folder synced')
  assert.ok(byKey.has('canvas:doc_canvas_arch_1'), 'Root Canvas doc synced')
  assert.ok(byKey.has('canvas:doc_table_pricing_2'), 'Spreadsheet Canvas doc synced')
  assert.ok(byKey.has('canvas:doc_async_spec_3'), 'Shared folder Canvas doc via async export synced')
  assert.ok(byKey.has('zoom_note:note_archive_1'), 'Zoom Docs archive My Note synced')
  assert.ok(byKey.has('whiteboard:wb_flow_1'), 'Zoom Whiteboard synced')
  assert.ok(byKey.has('clip:clip_demo_1'), 'Zoom Clip synced')
  assert.ok(byKey.has('chat_file:chat_file_md_1'), 'Team Chat markdown file synced')
  assert.ok(byKey.has('chat_file:chat_file_pdf_2'), 'Team Chat PDF file synced')

  // Verify materialized meeting items (recording, transcript, AI summary)
  const meetingRec = items.find((i) => i.source_api === 'zoom_recording' && i.item_kind === 'recording')
  const meetingTr = items.find((i) => i.source_api === 'zoom_transcript' && i.item_kind === 'transcript')
  const meetingSum = items.find((i) => i.source_api === 'zoom_meeting_summary' && i.item_kind === 'note')
  assert.ok(meetingRec, 'Materialized meeting recording Hub item exists')
  assert.ok(meetingTr, 'Materialized meeting transcript Hub item exists')
  assert.ok(meetingSum, 'Materialized meeting AI summary Hub item exists')

  // Verify content fetched for Hub direct export, CSV spreadsheet, async export, archive JSON, and chat MD
  const archCanvas = await apiReq(`/zoom/hub/items/${byKey.get('canvas:doc_canvas_arch_1').id}`)
  assert.equal(archCanvas.status, 200)
  assert.match(archCanvas.json.data.content_text, /Quantum Espresso telemetry/)
  assert.equal(archCanvas.json.data.content_format, 'markdown')
  assert.equal(archCanvas.json.data.local_storage_path, undefined, 'Must never leak local_storage_path')

  const pricingCanvas = await apiReq(`/zoom/hub/items/${byKey.get('canvas:doc_table_pricing_2').id}`)
  assert.equal(pricingCanvas.json.data.content_format, 'csv')
  assert.match(pricingCanvas.json.data.content_text, /Gold,200,20/)

  const asyncCanvas = await apiReq(`/zoom/hub/items/${byKey.get('canvas:doc_async_spec_3').id}`)
  assert.match(asyncCanvas.json.data.content_text, /99\.9% uptime SLA/)

  const noteArchive = await apiReq(`/zoom/hub/items/${byKey.get('zoom_note:note_archive_1').id}`)
  assert.match(noteArchive.json.data.content_text, /automated weekly standing orders/)

  const chatMd = await apiReq(`/zoom/hub/items/${byKey.get('chat_file:chat_file_md_1').id}`)
  assert.match(chatMd.json.data.content_text, /Single sign-on for wholesale buyers/)

  // Verify auto-suggestions matched Cape Roasters
  assert.ok(
    archCanvas.json.data.suggested_links_json?.customers?.some((c) => c.id === 1),
    'Canvas item should suggest Cape Roasters customer'
  )

  // =========================================================================
  // 2. Full-Text Search (zoom_hub_items GIN index + ts_headline) & Global Search
  // =========================================================================
  const ftsRes = await apiReq('/zoom/hub/items?search=Quantum+Espresso')
  assert.equal(ftsRes.status, 200)
  assert.equal(ftsRes.json.data.length, 1)
  assert.equal(ftsRes.json.data[0].zoom_item_key, 'canvas:doc_canvas_arch_1')
  assert.ok(ftsRes.json.data[0].search_snippet, 'ts_headline snippet should be populated')

  const globalSearch = await apiReq('/search?search=Quantum')
  assert.equal(globalSearch.status, 200, globalSearch.text)
  assert.ok(
    globalSearch.json.zoom_hub_items?.some((x) => x.title === 'Cape Roasters Architecture Canvas'),
    'Global /search should return matching zoom_hub_items'
  )

  // =========================================================================
  // 3. Graceful Partial Sync when Whiteboards & Clips return 403
  // =========================================================================
  simulateRestrictedWhiteboardsAndClips = true
  const partialHubSync = await apiReq('/zoom/sync', { method: 'POST', body: { scope: 'hub', immediate: true } })
  assert.equal(partialHubSync.status, 200, partialHubSync.text)
  assert.ok(
    partialHubSync.json.summary.warnings.some((w) => /Whiteboards unavailable/i.test(w)),
    'Should warn gracefully about restricted whiteboards'
  )
  assert.ok(
    partialHubSync.json.summary.warnings.some((w) => /Clips unavailable/i.test(w)),
    'Should warn gracefully about restricted clips'
  )
  simulateRestrictedWhiteboardsAndClips = false

  // =========================================================================
  // 4. Manual Imports: Zoom URL/ID, Local Note, and Multipart PDF Upload + Download
  // =========================================================================
  const importUrlRes = await apiReq('/zoom/hub/import', {
    method: 'POST',
    body: {
      mode: 'zoom_id',
      zoom_url_or_id: 'https://docs.zoom.us/doc/doc_manual_import_9',
      customer_id: 1,
    },
  })
  assert.equal(importUrlRes.status, 201, importUrlRes.text)
  assert.equal(importUrlRes.json.data.zoom_external_id, 'doc_manual_import_9')
  assert.match(importUrlRes.json.data.content_text, /client onboarding checklist/)

  const importNoteRes = await apiReq('/zoom/hub/import', {
    method: 'POST',
    body: {
      mode: 'note',
      item_kind: 'note',
      title: 'Stakeholder Risk Note',
      content_text: 'Need PO approval before production launch.',
      project_id: 1,
    },
  })
  assert.equal(importNoteRes.status, 201, importNoteRes.text)
  const localNoteId = importNoteRes.json.data.id

  const fd = new FormData()
  fd.append('mode', 'upload')
  fd.append('title', 'Uploaded Roasters Wireframe PDF')
  fd.append('customer_id', '1')
  fd.append('file', new Blob([samplePdfBytes], { type: 'application/pdf' }), 'wireframe-v1.pdf')
  const uploadRes = await apiReq('/zoom/hub/import', { method: 'POST', body: fd })
  assert.equal(uploadRes.status, 201, uploadRes.text)
  assert.equal(uploadRes.json.data.local_storage_path, undefined, 'POST /zoom/hub/import must never leak local_storage_path')
  assert.equal(uploadRes.json.data.has_local_file, true)
  const uploadedPdfId = uploadRes.json.data.id

  const dlRes = await apiReq(`/zoom/hub/items/${uploadedPdfId}/download`)
  assert.equal(dlRes.status, 200)
  assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff')
  assert.match(dlRes.text, /%PDF-1\.4/)

  // =========================================================================
  // 5. Single & Bulk Linking + Tenant Isolation + Role & API Key RBAC
  // =========================================================================
  const archId = byKey.get('canvas:doc_canvas_arch_1').id
  const noteId = byKey.get('zoom_note:note_archive_1').id
  const pdfChatId = byKey.get('chat_file:chat_file_pdf_2').id
  const clipId = byKey.get('clip:clip_demo_1').id

  const bulkLinkRes = await apiReq('/zoom/hub/items/link-bulk', {
    method: 'POST',
    body: {
      item_ids: [archId, noteId, pdfChatId, clipId],
      customer_id: 1,
      project_id: 1,
      colab_project_slug: 'cape-roasters-portal',
    },
  })
  assert.equal(bulkLinkRes.status, 200, bulkLinkRes.text)
  assert.equal(bulkLinkRes.json.updated_hub_items, 4)

  // Cross-company link must fail with 422 (Beta Client id=2 / Beta project id=2)
  const crossCoLink = await apiReq(`/zoom/hub/items/${archId}`, {
    method: 'PATCH',
    body: { customer_id: 2 },
  })
  assert.equal(crossCoLink.status, 422, 'Cross-company customer link must be rejected')

  // Company 2 admin cannot see Company 1's Hub item
  const betaRead = await apiReq(`/zoom/hub/items/${archId}`, {
    token: tokenAdmin2,
    companyId: 2,
  })
  assert.equal(betaRead.status, 404, 'Other company must receive 404 on foreign Hub item')

  // RBAC: billing, project, and scoped API key must receive 403 on /zoom/hub/*
  for (const [label, opts] of [
    ['billing role', { token: tokenBilling1 }],
    ['project role', { token: tokenProject1 }],
    ['scoped API key', { token: rawApiKey }],
  ]) {
    const r = await apiReq('/zoom/hub/items', opts)
    assert.equal(r.status, 403, `${label} must get 403 on /zoom/hub/items, got ${r.status}`)
  }

  // Super admin can access Hub items
  const ownerList = await apiReq('/zoom/hub/items', { token: tokenOwner })
  assert.equal(ownerList.status, 200)

  // =========================================================================
  // 6. Push Hub Items to Colab Project Files (Markdown upload + Recording external link)
  // =========================================================================
  const pushCanvasRes = await apiReq(`/zoom/hub/items/${archId}/push-to-colab`, {
    method: 'POST',
    body: { colab_project_slug: 'cape-roasters-portal', mode: 'auto' },
  })
  assert.equal(pushCanvasRes.status, 200, pushCanvasRes.text)
  assert.equal(colabFileUploads.length, 1, 'Markdown Canvas doc should upload as file to Colab')
  assert.equal(Number(pushCanvasRes.json.data.synced_to_colab_file_id), 1001)

  const pushClipRes = await apiReq(`/zoom/hub/items/${clipId}/push-to-colab`, {
    method: 'POST',
    body: { colab_project_slug: 'cape-roasters-portal', mode: 'auto' },
  })
  assert.equal(pushClipRes.status, 200, pushClipRes.text)
  assert.equal(colabFileLinks.length, 1, 'Video Clip should attach as external link in Colab Files')
  assert.equal(colabFileLinks[0].url, 'https://zoom.us/clips/share/clip_demo_1')

  // =========================================================================
  // 7. Multi-Source AI Project Brief + Individual Hub AI Analysis + Local Project Creation
  // =========================================================================
  const meetingsRes = await apiReq('/zoom/meetings?view=history')
  assert.equal(meetingsRes.status, 200)
  const pastMeetingId = meetingsRes.json.data[0].id

  const briefRes = await apiReq('/zoom/ai/project-brief', {
    method: 'POST',
    body: {
      hub_item_ids: [archId, noteId, pdfChatId],
      meeting_ids: [pastMeetingId],
      include_binary_attachment: true,
    },
  })
  assert.equal(briefRes.status, 200, briefRes.text)
  const brief = briefRes.json.data
  assert.match(brief.prompt_text, /Cape Roasters Architecture Canvas/)
  assert.match(brief.prompt_text, /Roasters Founder Discovery Note/)
  assert.match(brief.prompt_text, /Cape Roasters Portal Discovery Call/)
  assert.ok(brief.references.length >= 2, 'Should include Zoom references')
  assert.ok(brief.attachment, 'Should attach binary PDF Zoom chat file for Colab AI')
  assert.equal(brief.attachment.mimeType, 'application/pdf')
  assert.equal(brief.attachment.filename, 'roasters-signed-sow.pdf')
  assert.ok(Buffer.from(brief.attachment.base64, 'base64').toString('utf8').includes('%PDF-1.4'))

  // Individual Hub item AI analysis
  const analyzeRes = await apiReq(`/zoom/hub/items/${archId}/analyze`, { method: 'POST' })
  assert.equal(analyzeRes.status, 200, analyzeRes.text)
  assert.equal(analyzeRes.json.data.status, 'completed')
  assert.equal(analyzeRes.json.data.modelUsed, 'gemini-2.5-flash')
  assert.ok(aiCalls.length >= 1)

  const afterAnalyze = await apiReq(`/zoom/hub/items/${archId}`)
  assert.equal(afterAnalyze.json.data.ai_analysis_status, 'completed')

  // Create Local Workx Project directly from AI plan & auto-link selected Hub items + meeting
  const createLocalRes = await apiReq('/zoom/ai/create-local-project', {
    method: 'POST',
    body: {
      name: 'Cape Roasters AI Local Project',
      customer_id: 1,
      description: 'Generated from Zoom Canvas, Notes & Transcript',
      sections: [
        {
          name: 'Storefront',
          tasks: [{ title: 'Build wholesale catalog' }, { title: 'Add tiered pricing' }],
        },
      ],
      hub_item_ids: [archId, noteId],
      meeting_ids: [pastMeetingId],
    },
  })
  assert.equal(createLocalRes.status, 201, createLocalRes.text)
  const newLocalProjectId = createLocalRes.json.data.id
  assert.ok(newLocalProjectId > 1)

  // Verify GET /zoom/project-context for both local project_id and colab_project_slug
  const localCtx = await apiReq(`/zoom/project-context?project_id=${newLocalProjectId}`)
  assert.equal(localCtx.status, 200, localCtx.text)
  assert.equal(localCtx.json.data.meetings.length, 1)
  assert.equal(localCtx.json.data.hub_items.length, 2)

  const colabCtx = await apiReq('/zoom/project-context?colab_project_slug=cape-roasters-portal')
  assert.equal(colabCtx.status, 200, colabCtx.text)
  assert.ok(colabCtx.json.data.hub_items.length >= 4)

  // =========================================================================
  // 8. Delete Local Note + Webhook routing for Canvas/Docs/Whiteboard events
  // =========================================================================
  const delNote = await apiReq(`/zoom/hub/items/${localNoteId}`, { method: 'DELETE' })
  assert.equal(delNote.status, 200)

  const webhookPayload = JSON.stringify({
    event: 'docs.data_table_row_created',
    event_ts: Date.now(),
    payload: {
      account_id: 'zm_acct_hub',
      object: {
        file_id: 'doc_table_pricing_2',
      },
    },
  })
  const ts = String(Math.floor(Date.now() / 1000))
  const sig = computeZoomSignature(webhookPayload, ts, webhookSecret)
  const whRes = await apiReq('/zoom/webhook', {
    method: 'POST',
    token: null,
    companyId: null,
    body: webhookPayload,
    headers: {
      'Content-Type': 'application/json',
      'x-zm-request-timestamp': ts,
      'x-zm-signature': sig,
    },
  })
  assert.equal(whRes.status, 200, whRes.text)

  const queuedHubJob = await queryOne(
    `SELECT * FROM zoom_sync_jobs WHERE company_id = 1 AND job_type = 'sync_hub' ORDER BY id DESC LIMIT 1`
  )
  assert.ok(queuedHubJob, 'Canvas/Docs webhook should enqueue a sync_hub background job')
})
