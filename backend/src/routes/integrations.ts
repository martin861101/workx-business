import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { audit } from '../services/credentials'
import { encryptJson, randomToken, sha256Hex } from '../utils/crypto'
import { deliverSingleWebhook } from '../services/webhooks'
import { assistantModules, assistantScopes } from '../middleware/assistantScopes'

export const integrationsRouter = Router()

// API Keys
integrationsRouter.get('/api-keys/scopes', (_req, res) => res.json({data: assistantModules}))
integrationsRouter.get('/api-keys', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT id, company_id, user_id, name, key_prefix, scopes, last_used_at, expires_at, revoked_at, created_at
     FROM api_keys WHERE company_id = $1 ORDER BY created_at DESC`,
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

integrationsRouter.post('/api-keys', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.name) {
    res.status(422).json({ message: 'API key name is required.' })
    return
  }
  const plainKey = `ctk_${randomToken(24)}`
  const keyPrefix = plainKey.slice(0, 12)
  const keyHash = sha256Hex(plainKey)
  const scopes = b.scopes
  const assistant = b.profile === 'assistant'
  if (!Array.isArray(scopes) || !scopes.length || !scopes.every(s => typeof s === 'string' && (assistant ? assistantScopes.has(s) : /^(customers|invoices|estimates|payments|items|recurring-invoices):(read|write)$/.test(s)))) return res.sendStatus(422)

  const created = await queryOne(
    `INSERT INTO api_keys (company_id, user_id, name, key_prefix, key_hash, scopes, expires_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,NOW(),NOW())
     RETURNING id, company_id, user_id, name, key_prefix, scopes, expires_at, created_at`,
    [req.companyId, req.user!.id, b.name, keyPrefix, keyHash, JSON.stringify(scopes), b.expires_at || null]
  )

  await audit(req,'api-key.created',{id:created?.id,scopes})
  res.status(201).json({ data: created, plain_key: plainKey })
})

integrationsRouter.delete('/api-keys/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  await pool.query(
    'UPDATE api_keys SET revoked_at = NOW(), updated_at = NOW() WHERE id = $1 AND company_id = $2',
    [id, req.companyId]
  )
  await audit(req,'api-key.revoked',{id})
  res.json({ success: true })
})

// Webhooks
integrationsRouter.get('/webhooks', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    'SELECT id,name,url,events,active,updated_at FROM webhooks WHERE company_id = $1 ORDER BY created_at DESC',
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

integrationsRouter.post('/webhooks', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.name || !b.url) {
    res.status(422).json({ message: 'Webhook name and URL are required.' })
    return
  }
  const secret = 'gcm:'+encryptJson(b.secret || `whsec_${randomToken(20)}`)
  const events = Array.isArray(b.events) ? b.events : ['*']
  const row = await queryOne(
    `INSERT INTO webhooks (company_id, name, url, secret, events, active, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,NOW(),NOW()) RETURNING id,name,url,events,active,updated_at`,
    [req.companyId, b.name, b.url, secret, JSON.stringify(events), b.active !== false]
  )
  await audit(req,'webhook.created',{id:row?.id})
  res.status(201).json({ data: row })
})

integrationsRouter.put('/webhooks/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const b = req.body || {}
  const row = await queryOne(
    `UPDATE webhooks SET name=$1, url=$2, events=$3::jsonb, active=$4, secret=coalesce($7,secret), updated_at=NOW()
     WHERE id=$5 AND company_id=$6 RETURNING id,name,url,events,active,updated_at`,
    [b.name, b.url, JSON.stringify(b.events || ['*']), b.active !== false, id, req.companyId,b.secret?'gcm:'+encryptJson(b.secret):null]
  )
  if (row) await audit(req,'webhook.updated',{id})
  res.json({ data: row })
})

integrationsRouter.delete('/webhooks/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM webhooks WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  await audit(req,'webhook.removed',{id:req.params.id})
  res.json({ success: true })
})

integrationsRouter.post('/webhooks/:id/test', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const hook = await queryOne<any>('SELECT * FROM webhooks WHERE id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  if (!hook) {
    res.status(404).json({ message: 'Webhook not found' })
    return
  }
  const result = await deliverSingleWebhook(hook.id, hook.url, hook.secret, 'webhook.test', {
    message: 'Test event from workx',
    company_id: req.companyId,
  })
  res.json({ data: result })
})

integrationsRouter.get('/webhooks/:id/deliveries', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const rows = await pool.query(
    `SELECT d.* FROM webhook_deliveries d
     JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.webhook_id = $1 AND w.company_id = $2
     ORDER BY d.delivered_at DESC LIMIT 50`,
    [id, req.companyId]
  )
  res.json({ data: rows.rows })
})
