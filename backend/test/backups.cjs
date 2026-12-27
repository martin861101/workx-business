// Run after npm run build, with TEST_DATABASE_URL set to a disposable PostgreSQL database.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')
const { Pool } = require('pg')
const {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3')

async function readStreamOrBuffer(body) {
  if (!body) return Buffer.alloc(0)
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body)
  const chunks = []
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

test('backup settings, auto-cronjob, local & Cloudflare R2 pg_dump flow', async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must be set')
  const schema = 'backups_' + crypto.randomBytes(8).toString('hex')
  const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  const root = fs.mkdtempSync('/tmp/ct-backup-test-')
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
  })

  const { app } = require('../dist/index')
  const { pool, queryOne } = require('../dist/db/pool')
  const { initDatabase } = require('../dist/db/init')
  const { signAdminToken } = require('../dist/middleware/auth')
  const {
    setR2ClientFactoryForTest,
    stopBackupCronJob,
  } = require('../dist/services/backups')

  const r2Store = new Map()
  let lastClientParams = null
  setR2ClientFactoryForTest((params) => {
    lastClientParams = params
    return {
      async send(command) {
        if (command instanceof PutObjectCommand) {
          const buf = await readStreamOrBuffer(command.input.Body)
          r2Store.set(command.input.Key, {
            body: buf,
            size: buf.length,
            lastModified: new Date(),
          })
          return {}
        }
        if (command instanceof GetObjectCommand) {
          const entry = r2Store.get(command.input.Key)
          if (!entry) {
            const err = new Error('NoSuchKey')
            err.name = 'NoSuchKey'
            throw err
          }
          return {
            ContentLength: entry.size,
            Body: Readable.from([entry.body]),
          }
        }
        if (command instanceof DeleteObjectCommand) {
          r2Store.delete(command.input.Key)
          return {}
        }
        if (command instanceof ListObjectsV2Command) {
          const prefix = command.input.Prefix || ''
          const Contents = []
          for (const [Key, val] of r2Store.entries()) {
            if (!prefix || Key.startsWith(prefix)) {
              Contents.push({
                Key,
                Size: val.size,
                LastModified: val.lastModified,
              })
            }
          }
          return { Contents, IsTruncated: false }
        }
        throw new Error('Unsupported mock S3 command')
      },
    }
  })

  const server = app.listen(0, '127.0.0.1')

  t.after(async () => {
    stopBackupCronJob()
    setR2ClientFactoryForTest(null)
    server.close()
    await pool.end()
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    await admin.end()
    fs.rmSync(root, { recursive: true, force: true })
  })

  await initDatabase()
  await pool.query(
    `INSERT INTO users(name,role) VALUES('owner','super admin'),('admin','user');
     INSERT INTO companies(name,slug) VALUES('main','main');
     INSERT INTO user_company(user_id,company_id,role) VALUES(2,1,'company admin');`
  )

  const origin = 'http://127.0.0.1:' + server.address().port
  async function call(user, pathUrl, method = 'GET', body, expectedStatus = 200) {
    const token = signAdminToken(user)
    const res = await fetch(origin + '/api/v1' + pathUrl, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        company: '1',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    assert.equal(res.status, expectedStatus, `${method} ${pathUrl} -> ${res.status}: ${text}`)
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
  }

  // 1. Role protection: company admin cannot access backup endpoints
  await call(2, '/backups/config', 'GET', undefined, 403)
  await call(2, '/backups/config', 'PUT', { storage_type: 'local' }, 403)
  await call(2, '/backups/test-r2', 'POST', {}, 403)
  await call(2, '/backups', 'GET', undefined, 403)
  await call(2, '/backups', 'POST', {}, 403)

  // 2. Default config & local cron activation + manual deactivation
  const initialCfg = (await call(1, '/backups/config')).data
  assert.equal(initialCfg.storage_type, 'local')
  assert.equal(initialCfg.frequency, 'manual')
  assert.equal(initialCfg.scheduler_active, false)
  assert.equal(initialCfg.next_run_at, null)

  const scheduledLocal = (
    await call(1, '/backups/config', 'PUT', {
      storage_type: 'local',
      frequency: 'daily',
      timezone: 'Africa/Johannesburg',
      retention_count: 2,
    })
  ).data
  assert.equal(scheduledLocal.storage_type, 'local')
  assert.equal(scheduledLocal.schedule_enabled, true)
  assert.equal(scheduledLocal.cron_expression, '0 2 * * *')
  assert.equal(scheduledLocal.scheduler_active, true)
  assert.ok(scheduledLocal.next_run_at && !Number.isNaN(Date.parse(scheduledLocal.next_run_at)))

  const manualLocal = (
    await call(1, '/backups/config', 'PUT', {
      storage_type: 'local',
      frequency: 'manual',
    })
  ).data
  assert.equal(manualLocal.schedule_enabled, false)
  assert.equal(manualLocal.scheduler_active, false)
  assert.equal(manualLocal.next_run_at, null)

  // 3. R2 validation errors & custom cron validation
  const acctA = '0123456789abcdef0123456789abcdef'
  const acctB = 'fedcba9876543210fedcba9876543210'
  await call(
    1,
    '/backups/config',
    'PUT',
    {
      storage_type: 'r2',
      frequency: 'hourly',
      r2_account_id: 'bad-id',
      r2_bucket: 'my-backups',
      r2_access_key_id: 'ak',
      r2_secret_access_key: 'sk',
    },
    422
  )
  await call(
    1,
    '/backups/config',
    'PUT',
    {
      storage_type: 'r2',
      frequency: 'hourly',
      r2_account_id: acctA,
      r2_bucket: 'INVALID_BUCKET',
      r2_access_key_id: 'ak',
      r2_secret_access_key: 'sk',
    },
    422
  )
  await call(
    1,
    '/backups/config',
    'PUT',
    {
      storage_type: 'r2',
      frequency: 'hourly',
      r2_account_id: acctA,
      r2_bucket: 'cashtrack-backups',
    },
    422
  )
  await call(
    1,
    '/backups/config',
    'PUT',
    {
      storage_type: 'local',
      frequency: 'custom',
      cron_expression: 'not a cron',
    },
    422
  )

  // 4. Local pg_dump + retention pruning (retention_count = 2)
  await call(1, '/backups/config', 'PUT', {
    storage_type: 'local',
    frequency: 'manual',
    retention_count: 2,
  })
  const b1 = (await call(1, '/backups', 'POST', {}, 201)).data
  assert.equal(b1.storage_type, 'local')
  assert.ok(b1.size > 100)
  await new Promise((r) => setTimeout(r, 20))
  await call(1, '/backups', 'POST', {}, 201)
  await new Promise((r) => setTimeout(r, 20))
  await call(1, '/backups', 'POST', {}, 201)
  const afterLocalList = await call(1, '/backups')
  assert.equal(afterLocalList.data.length, 2, 'Local retention should keep only 2 backups')

  // 5. Save R2 configuration with encryption & custom cron, test connection, verify secrets hidden
  const secretKeyId = 'r2_key_' + crypto.randomUUID()
  const secretAccess = 'r2_secret_' + crypto.randomUUID()
  const r2Cfg = (
    await call(1, '/backups/config', 'PUT', {
      storage_type: 'r2',
      frequency: 'custom',
      cron_expression: '15 */6 * * *',
      timezone: 'UTC',
      retention_count: 2,
      keep_local_copy: false,
      r2_account_id: `https://${acctA}.r2.cloudflarestorage.com`,
      r2_jurisdiction: 'default',
      r2_bucket: 'cashtrack-r2-bucket',
      r2_prefix: '/prod/sql/',
      r2_access_key_id: secretKeyId,
      r2_secret_access_key: secretAccess,
    })
  ).data

  assert.equal(r2Cfg.storage_type, 'r2')
  assert.equal(r2Cfg.r2_account_id, acctA)
  assert.equal(r2Cfg.r2_prefix, 'prod/sql')
  assert.equal(r2Cfg.r2_endpoint, `https://${acctA}.r2.cloudflarestorage.com`)
  assert.equal(r2Cfg.has_r2_credentials, true)
  assert.equal(r2Cfg.scheduler_active, true)
  assert.equal(r2Cfg.cron_expression, '15 */6 * * *')
  assert.ok(!JSON.stringify(r2Cfg).includes(secretKeyId))
  assert.ok(!JSON.stringify(r2Cfg).includes(secretAccess))

  const dbRow = await queryOne('SELECT r2_credentials_encrypted FROM backup_settings WHERE id = 1')
  assert.ok(dbRow.r2_credentials_encrypted)
  assert.ok(!dbRow.r2_credentials_encrypted.includes(secretKeyId))
  assert.ok(!dbRow.r2_credentials_encrypted.includes(secretAccess))

  // Changing account ID without re-entering credentials must be rejected
  await call(
    1,
    '/backups/config',
    'PUT',
    {
      storage_type: 'r2',
      frequency: 'daily',
      r2_account_id: acctB,
      r2_bucket: 'cashtrack-r2-bucket',
    },
    422
  )

  // Test R2 connection (Put/Get/Delete probe cleaned up afterwards)
  const testRes = await call(1, '/backups/test-r2', 'POST', {})
  assert.equal(testRes.ok, true)
  assert.equal(testRes.bucket, 'cashtrack-r2-bucket')
  assert.equal(lastClientParams.accessKeyId, secretKeyId)
  assert.equal(lastClientParams.secretAccessKey, secretAccess)
  assert.equal(r2Store.size, 0, 'Probe object must be deleted after test')

  // 6. R2 pg_dump upload with keep_local_copy=false (temp file removed) + retention pruning
  const localCountBeforeR2 = fs.readdirSync(path.join(root, 'backups')).length
  const r2Run1 = (await call(1, '/backups', 'POST', {}, 201)).data
  assert.equal(r2Run1.storage_type, 'r2')
  assert.equal(r2Run1.local_kept, false)
  assert.ok(r2Run1.r2_key.startsWith('prod/sql/cashtrack-backup-'))
  assert.equal(
    fs.readdirSync(path.join(root, 'backups')).length,
    localCountBeforeR2,
    'No temp or local copy should remain when keep_local_copy=false'
  )
  assert.equal(r2Store.size, 1)

  const uploadedSql = r2Store.get(r2Run1.r2_key).body.toString('utf8')
  assert.match(uploadedSql, /PostgreSQL database dump/i)

  // Enable keep_local_copy=true and create two more R2 backups to verify R2 retention=2 & local copy kept
  await call(1, '/backups/config', 'PUT', {
    storage_type: 'r2',
    frequency: 'daily',
    retention_count: 2,
    keep_local_copy: true,
    r2_account_id: acctA,
    r2_bucket: 'cashtrack-r2-bucket',
    r2_prefix: 'prod/sql',
  })
  await new Promise((r) => setTimeout(r, 20))
  const r2Run2 = (await call(1, '/backups', 'POST', {}, 201)).data
  assert.equal(r2Run2.local_kept, true)
  await new Promise((r) => setTimeout(r, 20))
  const r2Run3 = (await call(1, '/backups', 'POST', {}, 201)).data
  assert.equal(r2Store.size, 2, 'R2 retention should keep only 2 backups')

  // 7. List backups, download from R2, reject outside-prefix key, delete from R2
  const listed = await call(1, '/backups')
  assert.equal(listed.r2_configured, true)
  assert.equal(listed.r2.length, 2)
  assert.ok(listed.runs.length >= 6)
  assert.equal(listed.runs[0].status, 'success')

  const downloadedSql = await call(
    1,
    `/download-backup?source=r2&key=${encodeURIComponent(r2Run3.r2_key)}`
  )
  assert.match(downloadedSql, /PostgreSQL database dump/i)

  await call(
    1,
    `/download-backup?source=r2&key=${encodeURIComponent('other-prefix/secret.sql')}`,
    'GET',
    undefined,
    403
  )
  await call(
    1,
    `/download-backup?source=r2&key=${encodeURIComponent('prod/sql/../evil.sql')}`,
    'GET',
    undefined,
    400
  )

  await call(
    1,
    `/backups/${encodeURIComponent(r2Run3.filename)}?source=r2&key=${encodeURIComponent(r2Run3.r2_key)}`,
    'DELETE'
  )
  assert.equal(r2Store.has(r2Run3.r2_key), false)
})
