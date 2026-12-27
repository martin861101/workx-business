import { Router, raw } from 'express'
import multer from 'multer'
import { randomUUID } from 'node:crypto'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { env } from '../config/env'
import { credentialJson, setCredential } from '../services/credentials'
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'
import { sendCompanyEmail } from '../services/mail'
import { renderHtmlToPdf } from '../pdf/renderer'

export const files = Router()
export const sharedFiles = Router()
const upload = multer({ limits: { fileSize: 25 * 1024 * 1024, files: 1 }, storage: multer.memoryStorage() })
function receive(req: AuthRequest, res: import('express').Response, next: import('express').NextFunction) {
  upload.single('file')(req, res, (error) => {
    if (error) return res.status(400).json({ message: 'Upload one file up to 25 MB.' })
    next()
  })
}
const fields = 'id,name,parent,bytes,updated,object_id IS NULL AS folder,token IS NOT NULL AS shared'
function fail(status: number, publicMessage: string): never {
  throw Object.assign(new Error(publicMessage), { status, publicMessage })
}
function nameOf(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1f/\\]/.test(value))
    fail(400, 'Choose a valid name.')
  return value.trim()
}
type Settings = { account: string; bucket: string; accessKeyId: string; secretAccessKey: string }
const credentialName = 'workx-files-r2'
function connect(settings: Settings) {
  const { account, bucket, accessKeyId, secretAccessKey } = settings
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return { client, Bucket: bucket }
}
async function object(company: number, id: string, method = 'GET', body?: Buffer) {
  const settings = await credentialJson<Settings>(company, credentialName)
  if (!settings) fail(503, 'Connect a Cloudflare bucket in Files → Storage.')
  const { client, Bucket } = connect(settings)
  const params = { Bucket, Key: `workx/${company}/${id}` }
  try {
    if (method === 'PUT') await client.send(new PutObjectCommand({ ...params, Body: body }))
    else if (method === 'DELETE') await client.send(new DeleteObjectCommand(params))
    else {
      const response = await client.send(new GetObjectCommand(params))
      return Buffer.from(await response.Body!.transformToByteArray())
    }
  } catch {
    fail(502, 'Unable to access Workx storage. Check the bucket and access keys.')
  } finally {
    client.destroy()
  }
}
async function content(row: any) {
  return (await object(row.company_id, row.object_id))!
}
sharedFiles.get('/:token', async (req, res) => {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(req.params.token)) return res.sendStatus(404)
  const row = await queryOne('SELECT * FROM workx_files WHERE token=$1', [req.params.token])
  if (!row) return res.sendStatus(404)
  res
    .set('Cache-Control', 'private, no-store')
    .attachment(row.name)
    .type('application/octet-stream')
    .send(await content(row))
})
files.use((req: AuthRequest, res, next) => {
  if (req.apiKey || !['super admin', 'company admin'].includes(req.user!.role)) return res.sendStatus(403)
  res.set('Cache-Control', 'no-store')
  next()
})
files.get('/storage', async (req: AuthRequest, res) => {
  const config = await credentialJson<Settings>(req.companyId!, credentialName)
  res.json(config ? { account: config.account, bucket: config.bucket } : null)
})
files.put('/storage', async (req: AuthRequest, res) => {
  const { account, bucket, accessKeyId, secretAccessKey } = req.body
  if (
    ![account, bucket, accessKeyId, secretAccessKey].every(
      (v) => typeof v === 'string' && v.trim() && v.length <= 256,
    ) ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    !accessKeyId ||
    !secretAccessKey
  )
    fail(400, 'Check the account ID, bucket and keys.')
  const settings = { account, bucket, accessKeyId, secretAccessKey }
  const { client, Bucket } = connect(settings)
  try {
    await client.send(
      new ListObjectsV2Command({ Bucket, Prefix: 'workx/' + req.companyId + '/', MaxKeys: 1 }),
    )
  } catch {
    fail(422, 'Could not connect to the R2 bucket. Check the credentials.')
  } finally {
    client.destroy()
  }
  await withTransaction(async (db) => {
    const company = req.companyId!
    await db.query('SELECT id FROM companies WHERE id=$1 FOR UPDATE', [company])
    const old = await credentialJson<Settings>(company, credentialName)
    if (old && (old.bucket !== bucket || old.account !== account))
      fail(409, 'Only key rotation is supported after connection.')
    await setCredential(company, credentialName, settings, db)
  })
  res.sendStatus(204)
})
files.get('/', async (req: AuthRequest, res) => {
  const result = await pool.query(
    `SELECT ${fields} FROM workx_files WHERE company_id=$1 ORDER BY object_id IS NULL DESC,lower(name)`,
    [req.companyId],
  )
  res.json(result.rows)
})
files.post('/pdf', raw({ type: 'text/plain', limit: '1mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body)) fail(400, 'Expected text')
  const safe = req.body.toString().replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  res
    .type('application/pdf')
    .send(
      await renderHtmlToPdf(
        '<style>body{white-space:pre-wrap;overflow-wrap:anywhere;font:12pt/1.6 serif;margin:16mm}</style><body>' +
          safe +
          '</body>',
      ),
    )
})
files.post('/', receive, async (req: AuthRequest, res) => {
  const company = req.companyId!
  const parent = req.body.parent || null
  const name = nameOf(req.body.name || req.file?.originalname)
  if (
    parent &&
    !(await queryOne('SELECT id FROM workx_files WHERE company_id=$1 AND id=$2 AND object_id IS NULL', [
      company,
      parent,
    ]))
  )
    fail(400, 'Folder unavailable.')
  const key = req.file ? randomUUID() : null
  if (key) await object(company, key, 'PUT', req.file!.buffer)
  try {
    const row = await queryOne(
      `INSERT INTO workx_files(id,company_id,parent,name,object_id,bytes) VALUES($1,$2,$3,$4,$5,$6) RETURNING ${fields}`,
      [randomUUID(), company, parent, name, key, req.file?.size || 0],
    )
    res.json(row)
  } catch (err: any) {
    if (key) await object(company, key, 'DELETE').catch(() => {})
    if (err.code === '23505') fail(409, 'Folder already exists.')
    throw err
  }
})
files.use('/:id', async (req: AuthRequest, res, next) => {
  const row = await queryOne('SELECT * FROM workx_files WHERE company_id=$1 AND id=$2', [
    req.companyId,
    req.params.id,
  ])
  if (!row) return res.sendStatus(404)
  res.locals.file = row
  next()
})
files.get('/:id', async (req, res) => {
  const row = res.locals.file
  if (!row.object_id) return res.sendStatus(404)
  res.type('application/octet-stream').send(await content(row))
})
files.put('/:id', receive, async (req, res) => {
  const row = res.locals.file
  if (!row.object_id || !req.file || !/\.(txt|md|docx)$/i.test(row.name)) fail(400, 'Unsupported document')
  const key = randomUUID()
  await object(row.company_id, key, 'PUT', req.file.buffer)
  let saved
  try {
    saved = await queryOne(
      `UPDATE workx_files SET object_id=$1,bytes=$2,updated=now() WHERE id=$3 AND object_id=$4 AND updated=$5 RETURNING ${fields}`,
      [key, req.file.size, row.id, row.object_id, req.body.updated],
    )
    if (!saved) fail(409, 'File changed. Reopen it to edit.')
  } catch (err) {
    await object(row.company_id, key, 'DELETE').catch(() => {})
    throw err
  }
  await object(row.company_id, row.object_id, 'DELETE').catch(() =>
    console.error('Old file cleanup failed', row.object_id),
  )
  res.json(saved)
})
files.patch('/:id', async (req, res) => {
  const row = res.locals.file
  try {
    await pool.query('UPDATE workx_files SET name=$1 WHERE id=$2', [nameOf(req.body.name), row.id])
    res.sendStatus(204)
  } catch (err: any) {
    if (err.code === '23505') fail(409, 'Folder already exists.')
    throw err
  }
})
files.delete('/:id', async (req, res) => {
  const row = res.locals.file
  try {
    await withTransaction(async (db) => {
      const deleted = await db.query(
        'DELETE FROM workx_files WHERE id=$1 AND object_id IS NOT DISTINCT FROM $2 RETURNING id',
        [row.id, row.object_id],
      )
      if (!deleted.rowCount) fail(409, 'File changed. Refresh first.')
      if (row.object_id) await object(row.company_id, row.object_id, 'DELETE')
    })
  } catch (err: any) {
    if (err.code === '23503') fail(409, 'Empty the folder first.')
    throw err
  }
  res.sendStatus(204)
})
files.post('/:id/share', async (req, res) => {
  const row = res.locals.file
  if (!row.object_id) return res.sendStatus(404)
  if (req.body.revoke) {
    await pool.query('UPDATE workx_files SET token=null WHERE id=$1', [row.id])
    return res.sendStatus(204)
  }
  const saved = await queryOne(
    'UPDATE workx_files SET token=coalesce(token,$1) WHERE id=$2 RETURNING token',
    [randomUUID(), row.id],
  )
  if (!saved) return res.sendStatus(404)
  const path = '/api/v1/shared-files/' + saved.token
  if (req.body.email) {
    const to = String(req.body.email).trim()
    if (!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(to)) fail(400, 'Enter a valid email address.')
    const link = new URL(path, env.appUrl).href
    await sendCompanyEmail({
      companyId: row.company_id,
      to,
      subject: 'Shared file — ' + row.name,
      html: `<p>A file was shared with you.</p><a href="${link}">Download file</a>`,
    })
  }
  res.json({ path })
})
