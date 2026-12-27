// Run after npm run build, with TEST_DATABASE_URL set to a disposable PostgreSQL database.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Pool } = require('pg')

test('colab AI builder proxy, batch-import, logo upload, and role authorization', async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must be set')
  const schema = 'colab_ai_' + crypto.randomBytes(8).toString('hex')
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  const root = fs.mkdtempSync('/tmp/ct-colab-ai-test-')
  for (const folder of ['uploads', 'backups', 'proofs']) {
    fs.mkdirSync(path.join(root, folder), { recursive: true })
  }

  await admin.query('CREATE SCHEMA ' + schema)
  Object.assign(process.env, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    PGOPTIONS: '-c search_path=' + schema,
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    JWT_SECRET: crypto.randomUUID(),
    STORAGE_DIR: root,
    COLAB_INTERNAL_URL: '',
  })

  const { app } = require('../dist/index')
  const { pool } = require('../dist/db/pool')
  const { initDatabase } = require('../dist/db/init')
  const { signAdminToken } = require('../dist/middleware/auth')
  const { encryptColabKey } = require('../dist/services/colab')

  const server = app.listen(0, '127.0.0.1')
  const realFetch = global.fetch

  t.after(async () => {
    global.fetch = realFetch
    server.close()
    await pool.end()
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    await admin.end()
    fs.rmSync(root, { recursive: true, force: true })
  })

  await initDatabase()
  await pool.query(
    `INSERT INTO users(name,role) VALUES('Owner','super admin'),('Manager','user'),('Billing','user'),('Staff','user');
     INSERT INTO companies(name,slug) VALUES('Main Co','main-co');
     INSERT INTO user_company(user_id,company_id,role) VALUES(2,1,'company admin'),(3,1,'billing'),(4,1,'project');`
  )
  await pool.query(
    `INSERT INTO company_colab_settings(company_id, enabled, base_url, encrypted_api_key, scopes)
     VALUES(1, TRUE, 'http://colab.local/api/v1', $1, '["read","write","admin"]'::jsonb);`,
    [encryptColabKey('hc_live_test_secret_token_123456')]
  )

  const upstreamCalls = []
  let mockAiConfigured = true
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
    let bodyText = ''
    let bodyBytes = null
    if (init.body instanceof Uint8Array || Buffer.isBuffer(init.body)) {
      bodyBytes = Buffer.from(init.body)
    } else if (typeof init.body === 'string') {
      bodyText = init.body
    }
    upstreamCalls.push({ url: u, method: init.method || 'GET', headers, bodyText, bodyBytes })

    if (u === 'http://colab.local/api/v1/ai/status') {
      return Response.json({ configured: mockAiConfigured, model: 'gemini-2.5-flash' })
    }
    if (u === 'http://colab.local/api/v1/ai/generate') {
      if (!mockAiConfigured) {
        return Response.json(
          { error: 'Configure Gemini in Settings → Colab mail and Gemini.' },
          { status: 400 }
        )
      }
      return Response.json({
        ok: true,
        result: {
          modelUsed: 'gemini-2.5-flash',
          projectName: 'Wholesale Portal',
          businessName: 'Cape Roasters',
          intro: 'Build a trade ordering portal.',
          accentColor: '#4F46E5',
          references: [['Spec', 'https://example.com/spec']],
          existingSections: [],
          sections: [
            {
              group: 'Core Platform',
              name: 'Trade Onboarding',
              intro: '',
              matchedSectionId: null,
              matchedSectionName: null,
              tasks: [
                {
                  title: 'Build trade approval queue',
                  detail: 'Allow admins to approve wholesale accounts.',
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
    if (u === 'http://colab.local/api/v1/projects/wholesale-portal/logo') {
      return Response.json({
        saved: true,
        logoPath: '/client-assets/wholesale-portal/logo.png?v=123',
      })
    }
    return Response.json({ error: 'Not found' }, { status: 404 })
  }

  const origin = 'http://127.0.0.1:' + server.address().port
  async function callJson(userId, apiPath, method = 'GET', body, expectedStatus = 200) {
    const token = signAdminToken(userId)
    const res = await realFetch(origin + '/api/v1' + apiPath, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        company: '1',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    assert.equal(res.status, expectedStatus, `${method} ${apiPath} -> ${res.status}: ${text}`)
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
  }

  // 1. Role permissions: billing and project roles cannot access AI builder endpoints
  await callJson(3, '/colab/ai/status', 'GET', undefined, 403)
  await callJson(4, '/colab/ai/status', 'GET', undefined, 403)
  await callJson(3, '/colab/ai/generate', 'POST', { promptText: 'Test' }, 403)
  await callJson(4, '/colab/ai/generate', 'POST', { promptText: 'Test' }, 403)
  await callJson(4, '/colab/projects/wholesale-portal/batch-import', 'POST', { sections: [] }, 403)

  // 2. AI status for company admin and super admin
  const statusRes = await callJson(2, '/colab/ai/status')
  assert.equal(statusRes.configured, true)
  assert.equal(statusRes.model, 'gemini-2.5-flash')

  // 3. Upstream error message surfacing when Gemini is unconfigured
  mockAiConfigured = false
  const errRes = await callJson(2, '/colab/ai/generate', 'POST', { promptText: 'Test' }, 400)
  assert.match(errRes.message, /Configure Gemini/)
  mockAiConfigured = true

  // 4. AI generation proxy
  const genRes = await callJson(2, '/colab/ai/generate', 'POST', {
    mode: 'create',
    promptText: 'Build wholesale portal for Cape Roasters',
  })
  assert.equal(genRes.ok, true)
  assert.equal(genRes.result.projectName, 'Wholesale Portal')
  assert.equal(genRes.result.sections[0].tasks[0].title, 'Build trade approval queue')
  const genCall = upstreamCalls.find((c) => c.url.endsWith('/ai/generate') && JSON.parse(c.bodyText).promptText.includes('Cape Roasters'))
  assert.ok(genCall)
  assert.equal(genCall.headers['authorization'], 'Bearer hc_live_test_secret_token_123456')

  // 5. Batch-import attaches author attribution
  const impRes = await callJson(2, '/colab/projects/wholesale-portal/batch-import', 'POST', {
    sections: [{ group: 'Core', name: 'Phase 2', tasks: [{ title: 'Item 1', detail: 'Desc', status: 'open' }] }],
  })
  assert.equal(impRes.saved, true)
  assert.equal(impRes.tasksAdded, 1)
  const impCall = upstreamCalls.find((c) => c.url.endsWith('/batch-import'))
  assert.equal(JSON.parse(impCall.bodyText).author, 'Manager')

  // 6. Multipart logo upload proxies binary bytes and returns proxiedLogoUrl
  const pngStub = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const form = new FormData()
  form.append('file', new Blob([pngStub], { type: 'image/png' }), 'logo.png')
  const logoRes = await realFetch(origin + '/api/v1/colab/projects/wholesale-portal/logo', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + signAdminToken(1),
      company: '1',
    },
    body: form,
  })
  assert.equal(logoRes.status, 200)
  const logoJson = await logoRes.json()
  assert.equal(logoJson.saved, true)
  assert.match(logoJson.proxiedLogoUrl, /^\/api\/v1\/colab\/asset\?path=/)
  const logoCall = upstreamCalls.find((c) => c.url.endsWith('/logo'))
  assert.ok(logoCall.bodyBytes.equals(pngStub))
  assert.equal(logoCall.headers['content-type'], 'image/png')
})
