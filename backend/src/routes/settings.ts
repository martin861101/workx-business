import { isAssistantKey } from '../middleware/assistantScopes'
import { audit, sensitive } from '../services/credentials'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { deploymentUrls, env } from '../config/env'
import { encryptJson, hashPassword, randomHash } from '../utils/crypto'
import { createTransportFromConfig, resolveCompanySmtp } from '../services/mail'
import { renderCompanyEmailHtml } from '../services/emailTemplate'
import {
  getCompanyPdfTheme,
  PDF_COLOR_PRESETS,
  PdfDocKind,
  sanitizePdfThemeConfig,
} from '../pdf/theme'
import { buildPdfThemePreviewHtml } from '../pdf/documents'
import { renderHtmlToPdf } from '../pdf/renderer'

const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } })

export const settingsRouter = Router()

// ---------------- USER PROFILE & PREFERENCES (INCL. THEME) ----------------

settingsRouter.get('/me', async (req: AuthRequest, res: Response) => {
  const user = await queryOne<any>(
    'SELECT id, name, email, phone, role, contact_name, company_name, website FROM users WHERE id = $1',
    [req.user!.id]
  )
  const avatar = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%User' AND model_id = $1 AND collection_name = 'admin_avatar' ORDER BY id DESC LIMIT 1`,
    [req.user!.id]
  )
  res.json({
    user: {
      ...user,
      avatar: avatar ? `/storage/uploads/${avatar.id}/${avatar.file_name}` : null,
    },
  })
})

settingsRouter.put('/me', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const existing = await queryOne<any>('SELECT * FROM users WHERE id = $1', [req.user!.id])
  const password = b.password ? await hashPassword(b.password) : existing.password
  const updated = await queryOne(
    `UPDATE users SET name=$1, email=$2, phone=$3, password=$4, updated_at=NOW()
     WHERE id=$5 RETURNING id, name, email, phone, role`,
    [b.name ?? existing.name, b.email ?? existing.email, b.phone ?? existing.phone, password, req.user!.id]
  )
  res.json({ user: updated })
})

settingsRouter.post(
  '/me/upload-avatar',
  imageUpload.single('admin_avatar'),
  async (req: AuthRequest, res: Response) => {
    if (!req.file) {
      res.status(422).json({ message: 'Avatar file required' })
      return
    }
    await pool.query(
      `DELETE FROM media WHERE model_type LIKE '%User' AND model_id = $1 AND collection_name = 'admin_avatar'`,
      [req.user!.id]
    )
    const ins = await queryOne<{ id: number }>(
      `INSERT INTO media (model_type, model_id, collection_name, name, file_name, mime_type, disk, size, created_at, updated_at)
       VALUES ('Crater\\Models\\User', $1, 'admin_avatar', $2, $3, $4, 'public', $5, NOW(), NOW()) RETURNING id`,
      [req.user!.id, path.parse(req.file.originalname).name, req.file.originalname, req.file.mimetype, req.file.size]
    )
    if (ins) {
      const dir = path.join(env.storageDir, 'uploads', String(ins.id))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, req.file.originalname), req.file.buffer)
      res.json({ avatar: `/storage/uploads/${ins.id}/${req.file.originalname}` })
      return
    }
    res.json({ success: true })
  }
)

settingsRouter.get('/me/settings', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query<{ key: string; value: string }>(
    'SELECT key, value FROM user_settings WHERE user_id = $1',
    [req.user!.id]
  )
  const out: Record<string, string> = {}
  for (const r of rows.rows) out[r.key] = r.value
  res.json(out)
})

settingsRouter.put('/me/settings', async (req: AuthRequest, res: Response) => {
  const settings = req.body?.settings || req.body || {}
  for (const [key, val] of Object.entries(settings)) {
    if (val === undefined || val === null) continue
    await pool.query(
      `INSERT INTO user_settings (key, value, user_id, created_at, updated_at)
       VALUES ($1, $2, $3, NOW(), NOW())
       ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, String(val), req.user!.id]
    )
  }
  if (
    (settings.ui_app_theme === 'default' || settings.ui_app_theme === 'graffiti') &&
    ['super admin', 'company admin'].includes(req.user!.role)
  ) {
    await pool.query(
      `INSERT INTO settings (option, value, created_at, updated_at)
       VALUES ('app_theme', $1, NOW(), NOW())
       ON CONFLICT (option) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [settings.ui_app_theme]
    )
  }
  res.json({ success: true })
})

// ---------------- COMPANY INFO & SETTINGS ----------------

settingsRouter.put('/company', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const companyId = req.companyId!
  const existing = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [companyId])
  if (!existing) {
    res.status(404).json({ message: 'Company not found' })
    return
  }

  await pool.query('UPDATE companies SET name=$1, updated_at=NOW() WHERE id=$2', [
    b.name ?? existing.name,
    companyId,
  ])

  if (b.address) {
    const existingAddr = await queryOne<any>(
      'SELECT id FROM addresses WHERE company_id = $1 AND customer_id IS NULL AND user_id IS NULL LIMIT 1',
      [companyId]
    )
    const a = b.address
    if (existingAddr) {
      await pool.query(
        `UPDATE addresses SET name=$1, address_street_1=$2, address_street_2=$3, city=$4, state=$5, country_id=$6, zip=$7, phone=$8, updated_at=NOW()
         WHERE id=$9`,
        [
          a.name ?? existing.name,
          a.address_street_1 || null,
          a.address_street_2 || null,
          a.city || null,
          a.state || null,
          a.country_id || null,
          a.zip || null,
          a.phone || null,
          existingAddr.id,
        ]
      )
    } else {
      await pool.query(
        `INSERT INTO addresses (name, address_street_1, address_street_2, city, state, country_id, zip, phone, company_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())`,
        [
          a.name ?? existing.name,
          a.address_street_1 || null,
          a.address_street_2 || null,
          a.city || null,
          a.state || null,
          a.country_id || null,
          a.zip || null,
          a.phone || null,
          companyId,
        ]
      )
    }
  }

  const updated = await queryOne('SELECT * FROM companies WHERE id = $1', [companyId])
  const address = await queryOne(
    'SELECT * FROM addresses WHERE company_id = $1 AND customer_id IS NULL AND user_id IS NULL LIMIT 1',
    [companyId]
  )
  res.json({ company: { ...updated, address } })
})

settingsRouter.get('/company/info', async (req: AuthRequest, res: Response) => {
  const company = await queryOne(isAssistantKey(req) ? 'SELECT id,name,slug FROM companies WHERE id = $1' : 'SELECT * FROM companies WHERE id = $1', [req.companyId])
  const address = await queryOne(
    'SELECT * FROM addresses WHERE company_id = $1 AND customer_id IS NULL AND user_id IS NULL LIMIT 1',
    [req.companyId]
  )
  const logo = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
    [req.companyId]
  )
  res.json({
    company: {
      ...company,
      address,
      logo_url: logo ? `/storage/uploads/${logo.id}/${logo.file_name}` : null,
    },
  })
})

settingsRouter.post(
  '/company/upload-logo',
  imageUpload.single('company_logo'),
  async (req: AuthRequest, res: Response) => {
    if (!req.file) {
      res.status(422).json({ message: 'Logo file required' })
      return
    }
    await pool.query(
      `DELETE FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo'`,
      [req.companyId]
    )
    const ins = await queryOne<{ id: number }>(
      `INSERT INTO media (model_type, model_id, collection_name, name, file_name, mime_type, disk, size, created_at, updated_at)
       VALUES ('Crater\\Models\\Company', $1, 'logo', $2, $3, $4, 'public', $5, NOW(), NOW()) RETURNING id`,
      [req.companyId, path.parse(req.file.originalname).name, req.file.originalname, req.file.mimetype, req.file.size]
    )
    if (ins) {
      const dir = path.join(env.storageDir, 'uploads', String(ins.id))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, req.file.originalname), req.file.buffer)
      res.json({ logo_url: `/storage/uploads/${ins.id}/${req.file.originalname}` })
      return
    }
    res.json({ success: true })
  }
)

settingsRouter.get('/company/settings', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query<{ option: string; value: string }>(
    'SELECT option, value FROM company_settings WHERE company_id = $1',
    [req.companyId]
  )
  const out: Record<string, string> = {}
  for (const r of rows.rows) if (!sensitive.test(r.option)) out[r.option] = r.value
  res.json(out)
})

settingsRouter.post('/company/settings', async (req: AuthRequest, res: Response) => {
  const settings = req.body?.settings || req.body || {}
  for (const [option, value] of Object.entries(settings)) {
    if (sensitive.test(option)) return res.sendStatus(422)
    if (value === undefined || value === null) continue
    await pool.query(
      `INSERT INTO company_settings (option, value, company_id, created_at, updated_at)
       VALUES ($1, $2, $3, NOW(), NOW())
       ON CONFLICT (company_id, option) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [option, String(value), req.companyId]
    )
  }
  res.json({ success: true })
})

settingsRouter.get('/company/has-transactions', async (req: AuthRequest, res: Response) => {
  const r = await queryOne<{ cnt: number }>(
    `SELECT (
      (SELECT COUNT(*) FROM invoices WHERE company_id=$1) +
      (SELECT COUNT(*) FROM estimates WHERE company_id=$1) +
      (SELECT COUNT(*) FROM payments WHERE company_id=$1) +
      (SELECT COUNT(*) FROM expenses WHERE company_id=$1)
    )::int AS cnt`,
    [req.companyId]
  )
  res.json({ has_transactions: (r?.cnt || 0) > 0 })
})

settingsRouter.get('/settings', async (_req, res: Response) => {
  const rows = await pool.query<{ option: string; value: string }>('SELECT option, value FROM settings')
  const out: Record<string, string> = {}
  for (const r of rows.rows) if (!sensitive.test(r.option)) out[r.option] = r.value
  res.json(out)
})

settingsRouter.post('/settings', async (req: AuthRequest, res: Response) => {
  const settings = req.body?.settings || req.body || {}
  if (Object.keys(settings).some(key => Object.hasOwn(deploymentUrls, key))) {
    return res.status(422).json({ message: 'Deployment URLs are configured in the server environment.' })
  }
  for (const [option, value] of Object.entries(settings)) {
    if (sensitive.test(option)) return res.sendStatus(422)
    if (value === undefined || value === null) continue
    await pool.query(
      `INSERT INTO settings (option, value, created_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (option) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [option, String(value)]
    )
  }
  res.json({ success: true })
})

// ---------------- PER-COMPANY SMTP ----------------

settingsRouter.get('/mail/companies/:company/smtp', async (req: AuthRequest, res: Response) => {
  const companyId = parseInt(String(req.params.company), 10)
  const cfg = await resolveCompanySmtp(companyId)
  res.json({
    source: cfg.source,
    mail_driver: 'smtp',
    mail_host: cfg.host,
    mail_port: cfg.port,
    mail_username: cfg.username || '',
    updated_at: cfg.updated_at,
    has_password: Boolean(cfg.password),
    mail_encryption: cfg.encryption || 'tls',
    from_mail: cfg.fromAddress,
    from_name: cfg.fromName,
  })
})

settingsRouter.put('/mail/companies/:company/smtp', async (req: AuthRequest, res: Response) => {
  const companyId = parseInt(String(req.params.company), 10)
  const b = req.body || {}
  const prev = await resolveCompanySmtp(companyId)
  const password = b.remove_password ? null : b.mail_password ? String(b.mail_password) : prev.password

  const smtpPayload = {
    transport: 'smtp',
    host: String(b.mail_host ?? prev.host).trim().toLowerCase(),
    port: Number(b.mail_port || prev.port),
    username: b.mail_username ?? prev.username,
    password,
    encryption: b.mail_encryption === 'starttls' ? 'tls' : b.mail_encryption ?? prev.encryption,
    timeout: 10,
    from: {
      address: b.from_mail ?? prev.fromAddress,
      name: b.from_name ?? prev.fromName,
    },
  }

  if (prev.password && !b.mail_password && password && smtpPayload.host!==prev.host) {
    return res.status(422).json({message:'Enter the password again to change SMTP hosts.'})
  }
  const encrypted = encryptJson(smtpPayload)
  await pool.query(
    `INSERT INTO company_smtp_settings (company_id, smtp, created_at, updated_at)
     VALUES ($1, $2, NOW(), NOW())
     ON CONFLICT (company_id) DO UPDATE SET smtp = EXCLUDED.smtp, updated_at = NOW()`,
    [companyId, encrypted]
  )

  await audit(req,'smtp.updated',{hasPassword:!!password})
  res.json({ success: 'mail_variables_save_successfully' })
})

settingsRouter.post('/mail/companies/:company/smtp/test', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = parseInt(String(req.params.company), 10)
    const { to, subject, message } = req.body || {}
    const cfg = await resolveCompanySmtp(companyId)
    if (!cfg.host) {
      res.status(422).json({ message: 'Configure SMTP settings before testing.' })
      return
    }
    const transport = createTransportFromConfig(cfg)
    await transport.sendMail({
      from: `"${cfg.fromName}" <${cfg.fromAddress}>`,
      to,
      subject: subject || 'workx SMTP Test',
      text: message || 'SMTP configuration verified successfully.',
    })
    res.json({ success: true })
  } catch (err: any) {
    res.status(422).json({ message: 'SMTP test failed.' })
  }
})

// ---------------- TAX TYPES, CUSTOM FIELDS, NOTES, EXCHANGE RATES ----------------

settingsRouter.get('/tax-types', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query('SELECT * FROM tax_types WHERE company_id = $1 ORDER BY id ASC', [
    req.companyId,
  ])
  res.json({ data: rows.rows })
})

settingsRouter.post('/tax-types', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `INSERT INTO tax_types (name, percent, compound_tax, collective_tax, description, company_id, type, created_at, updated_at)
     VALUES ($1,$2,$3,0,$4,$5,'GENERAL',NOW(),NOW()) RETURNING *`,
    [b.name, Number(b.percent || 0), b.compound_tax ? 1 : 0, b.description || null, req.companyId]
  )
  res.status(201).json({ data: row })
})

settingsRouter.put('/tax-types/:id', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `UPDATE tax_types SET name=$1, percent=$2, compound_tax=$3, description=$4, updated_at=NOW()
     WHERE id=$5 AND company_id=$6 RETURNING *`,
    [
      b.name,
      Number(b.percent || 0),
      b.compound_tax ? 1 : 0,
      b.description || null,
      parseInt(String(req.params.id), 10),
      req.companyId,
    ]
  )
  res.json({ data: row })
})

settingsRouter.delete('/tax-types/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM tax_types WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})

settingsRouter.get('/custom-fields', async (req: AuthRequest, res: Response) => {
  const type = req.query.type ? String(req.query.type) : null
  const params: any[] = [req.companyId]
  let where = 'company_id = $1'
  if (type) {
    params.push(type)
    where += ` AND model_type = $2`
  }
  const rows = await pool.query(
    `SELECT * FROM custom_fields WHERE ${where} ORDER BY "order" ASC, id ASC`,
    params
  )
  res.json({ data: rows.rows })
})

settingsRouter.post('/custom-fields', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const slug =
    b.slug ||
    `CUSTOM_${String(b.model_type || 'CUSTOMER').toUpperCase()}_${String(b.name || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')}`
  const row = await queryOne(
    `INSERT INTO custom_fields (name, slug, label, model_type, type, placeholder, options, is_required, "order", company_id, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,NOW(),NOW()) RETURNING *`,
    [
      b.name,
      slug,
      b.label || b.name,
      b.model_type || 'Customer',
      b.type || 'Input',
      b.placeholder || null,
      b.options ? JSON.stringify(b.options) : null,
      Boolean(b.is_required),
      Number(b.order || 1),
      req.companyId,
    ]
  )
  res.status(201).json({ data: row })
})

settingsRouter.put('/custom-fields/:id', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `UPDATE custom_fields SET name=$1, label=$2, model_type=$3, type=$4, placeholder=$5, options=$6::jsonb, is_required=$7, "order"=$8, updated_at=NOW()
     WHERE id=$9 AND company_id=$10 RETURNING *`,
    [
      b.name,
      b.label || b.name,
      b.model_type,
      b.type,
      b.placeholder || null,
      b.options ? JSON.stringify(b.options) : null,
      Boolean(b.is_required),
      Number(b.order || 1),
      parseInt(String(req.params.id), 10),
      req.companyId,
    ]
  )
  res.json({ data: row })
})

settingsRouter.delete('/custom-fields/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM custom_fields WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})

settingsRouter.get('/notes', async (req: AuthRequest, res: Response) => {
  const type = req.query.type ? String(req.query.type) : null
  const params: any[] = [req.companyId]
  let where = 'company_id = $1'
  if (type) {
    params.push(type)
    where += ' AND type = $2'
  }
  const rows = await pool.query(`SELECT * FROM notes WHERE ${where} ORDER BY id DESC`, params)
  res.json({ data: rows.rows })
})

settingsRouter.post('/notes', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `INSERT INTO notes (type, name, notes, company_id, created_at, updated_at)
     VALUES ($1,$2,$3,$4,NOW(),NOW()) RETURNING *`,
    [b.type || 'Invoice', b.name, b.notes || '', req.companyId]
  )
  res.status(201).json({ data: row })
})

settingsRouter.put('/notes/:id', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `UPDATE notes SET type=$1, name=$2, notes=$3, updated_at=NOW()
     WHERE id=$4 AND company_id=$5 RETURNING *`,
    [b.type, b.name, b.notes, parseInt(String(req.params.id), 10), req.companyId]
  )
  res.json({ data: row })
})

settingsRouter.delete('/notes/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM notes WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})

settingsRouter.get('/exchange-rate-providers', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    'SELECT id,driver,currencies,active,updated_at,length(key)>0 AS configured FROM exchange_rate_providers WHERE company_id = $1 ORDER BY id DESC',
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

settingsRouter.post('/exchange-rate-providers', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const row = await queryOne(
    `INSERT INTO exchange_rate_providers (driver, key, currencies, active, company_id, created_at, updated_at)
     VALUES ($1,$2,$3::jsonb,$4,$5,NOW(),NOW()) RETURNING id,driver,currencies,active,updated_at`,
    [b.driver, b.key ? 'gcm:'+encryptJson(b.key) : '', JSON.stringify(b.currencies || []), b.active !== false, req.companyId]
  )
  await audit(req,'exchange-key.created',{id:row?.id})
  res.status(201).json({ data: row })
})

settingsRouter.delete('/exchange-rate-providers/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM exchange_rate_providers WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  await audit(req,'exchange-key.removed',{id:req.params.id})
  res.json({ success: true })
})

// ---------------- COMPANIES, USERS & ROLES ----------------

settingsRouter.get('/companies', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT c.id,c.name,c.slug,c.logo,c.unique_hash,c.owner_id FROM companies c
       LEFT JOIN user_company uc ON uc.company_id=c.id AND uc.user_id=$1
       WHERE uc.role IN ('billing','project','company admin') OR EXISTS
        (SELECT 1 FROM users WHERE id=$1 AND role='super admin') ORDER BY c.id ASC`,
    [req.user!.id]
  )
  res.json({ data: rows.rows })
})

settingsRouter.post('/companies', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.name) {
    res.status(422).json({ message: 'Company name is required' })
    return
  }
  const slug =
    b.slug ||
    String(b.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')

  const company = await withTransaction(async (client) => {
    const ins = await client.query<any>(
      `INSERT INTO companies (name, unique_hash, slug, owner_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,NOW(),NOW()) RETURNING *`,
      [b.name, randomHash(20), slug, req.user!.id]
    )
    const c = ins.rows[0]
    await client.query(
      'INSERT INTO user_company (user_id, company_id, created_at, updated_at) VALUES ($1,$2,NOW(),NOW())',
      [req.user!.id, c.id]
    )
    const defaultSettings = [
      ['currency', String(b.currency || 4)],
      ['fiscal_year', '1-12'],
      ['carbon_date_format', 'd M Y'],
      ['time_zone', 'Africa/Johannesburg'],
      ['invoice_number_format', '{{SERIES:INV}}{{DELIMITER:-}}{{SEQUENCE:6}}'],
      ['estimate_number_format', '{{SERIES:EST}}{{DELIMITER:-}}{{SEQUENCE:6}}'],
      ['payment_number_format', '{{SERIES:PAY}}{{DELIMITER:-}}{{SEQUENCE:6}}'],
      ['tax_per_item', 'NO'],
      ['discount_per_item', 'NO'],
    ]
    for (const [opt, val] of defaultSettings) {
      await client.query(
        'INSERT INTO company_settings (option, value, company_id, created_at, updated_at) VALUES ($1,$2,$3,NOW(),NOW())',
        [opt, val, c.id]
      )
    }
    return c
  })
  res.status(201).json({ data: company })
})

settingsRouter.get('/users', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT uc.id AS membership_id,u.id, u.name, u.email, u.phone, CASE WHEN u.role='super admin' THEN u.role ELSE uc.role END AS role, u.created_at
     FROM users u
     JOIN user_company uc ON uc.user_id = u.id
     WHERE uc.company_id = $1 ORDER BY u.id ASC`,
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

const canAssign = (req: AuthRequest, role:string) =>
  ['billing','project'].includes(role) || (role==='company admin' && req.user!.role==='super admin')

settingsRouter.post('/users', async (req: AuthRequest, res) => {
  const {name,email,password,role} = req.body || {}
  if (!canAssign(req,role)) return res.sendStatus(403)
  if (!email) return res.sendStatus(422)
  const user = await withTransaction(async client => {
    let account = (await client.query('SELECT id,role FROM users WHERE lower(email)=lower($1) FOR UPDATE',[email])).rows[0]
    if (!account) {
      if (!name || !password) return null
      account = (await client.query(`INSERT INTO users(name,email,password,creator_id,created_at,updated_at)
        VALUES($1,$2,$3,$4,now(),now()) RETURNING id,role`,[name,email,await hashPassword(password),req.user!.id])).rows[0]
    }
    if (account.id===req.user!.id || account.role==='super admin') return null
    const added = await client.query(`INSERT INTO user_company(user_id,company_id,role,created_at,updated_at)
      VALUES($1,$2,$3,now(),now()) ON CONFLICT DO NOTHING`,[account.id,req.companyId,role])
    if (!added.rowCount) return null
    await audit(req,'membership.granted',{userId:account.id,role},client)
    return {id:account.id,role}
  })
  if (!user) return res.sendStatus(409)
  res.status(201).json({data:user})
})

settingsRouter.route('/users/:id').put(changeRole).delete(changeRole)
async function changeRole(req:AuthRequest,res:Response) {
  const id=Number(req.params.id)
  const role=req.method==='DELETE' ? null : req.body?.role
  if (id===req.user!.id || (req.method==='PUT' && !canAssign(req,role))) return res.sendStatus(403)
  const changed = await withTransaction(async client => {
    const member=(await client.query(`SELECT uc.role FROM user_company uc JOIN users u ON u.id=uc.user_id
      WHERE uc.user_id=$1 AND uc.company_id=$2 AND u.role<>'super admin' FOR UPDATE`,[id,req.companyId])).rows[0]
    if (!member || (member.role==='company admin' && req.user!.role!=='super admin')) return false
    if (role===member.role) return true
    if (role) await client.query('UPDATE user_company SET id=DEFAULT,role=$3,updated_at=now() WHERE user_id=$1 AND company_id=$2',[id,req.companyId,role])
    else await client.query('DELETE FROM user_company WHERE user_id=$1 AND company_id=$2',[id,req.companyId])
    await client.query('UPDATE api_keys SET revoked_at=now() WHERE company_id=$1 AND user_id=$2 AND revoked_at IS NULL',[req.companyId,id])
    await audit(req,role ? 'membership.changed':'membership.revoked',{userId:id,previous:member.role,role},client)
    return true
  })
  if (!changed) return res.sendStatus(403)
  res.json({success:true})
}
settingsRouter.get('/roles',(req:AuthRequest,res)=>res.json({data:['billing','project','company admin'].filter(role=>canAssign(req,role))}))

settingsRouter.get('/company/pdf-theme', async (req: AuthRequest, res: Response) => {
  const { config, defaults, companyName } = await getCompanyPdfTheme(req.companyId!)
  res.json({
    config,
    defaults,
    company_name: companyName,
    presets: PDF_COLOR_PRESETS,
  })
})

settingsRouter.put('/company/pdf-theme', async (req: AuthRequest, res: Response) => {
  const { defaults } = await getCompanyPdfTheme(req.companyId!)
  const sanitized = sanitizePdfThemeConfig(req.body?.config ?? req.body ?? {}, defaults)
  await pool.query(
    `INSERT INTO company_settings (option, value, company_id, created_at, updated_at)
     VALUES ('pdf_theme_config', $1, $2, NOW(), NOW())
     ON CONFLICT (company_id, option) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(sanitized), req.companyId]
  )
  await audit(req, 'pdf_theme.updated', { companyId: req.companyId })
  res.json({ success: true, config: sanitized })
})

settingsRouter.post('/company/pdf-theme/preview', async (req: AuthRequest, res: Response) => {
  const rawType = String(req.body?.doc_type || 'invoice')
  const docType: PdfDocKind =
    rawType === 'estimate' || rawType === 'payment' ? rawType : 'invoice'
  const html = await buildPdfThemePreviewHtml(req.companyId!, docType, req.body?.config)
  res.json({ html })
})

settingsRouter.post('/company/pdf-theme/preview-pdf', async (req: AuthRequest, res: Response) => {
  try {
    const rawType = String(req.body?.doc_type || 'invoice')
    const docType: PdfDocKind =
      rawType === 'estimate' || rawType === 'payment' ? rawType : 'invoice'
    const html = await buildPdfThemePreviewHtml(req.companyId!, docType, req.body?.config)
    const pdf = await renderHtmlToPdf(html)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="sample-${docType}.pdf"`)
    res.send(pdf)
  } catch (err) {
    console.error('[PDF Preview] Error:', err)
    res.status(500).json({ message: 'Failed to generate sample PDF.' })
  }
})

settingsRouter.post('/mail/template-preview', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const html = await renderCompanyEmailHtml({
    companyId: req.companyId!,
    bodyHtml:
      b.body ||
      '<p>You have received a new invoice from <b>Hookitup Solutions</b>.<br>Please download using the button below.</p>',
    buttonText: b.button_text || 'View Invoice',
    buttonUrl: `${env.appUrl}/customer/invoices/view/sample-preview-token`,
    showButton: b.show_button !== false,
    overrides: b.overrides || {},
  })
  res.json({ html })
})
