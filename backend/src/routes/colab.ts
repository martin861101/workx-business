import { isAssistantKey, hasAssistantScope } from '../middleware/assistantScopes'
import multer from 'multer'
import { Router, Request, Response, NextFunction } from 'express'
import { audit } from '../services/credentials'
import { pool } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { sendCompanyEmail } from '../services/mail'
import { escapeHtml } from '../utils/money'
import {
  ColabConfig,
  ColabProxyError,
  colabFetchJson,
  colabFetchRaw,
  decryptStoredColabKey,
  encryptColabKey,
  getCompanyColabConfig,
  getPublicColabStatus,
  getRawColabSettingsRow,
  normalizeColabBaseUrl,
  testColabConnection,
} from '../services/colab'

const uploadScreenshot = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
})

const uploadColabFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
})

const uploadLogo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024 },
})

function maybeMultipartFile(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    uploadColabFile.single('file')(req, res, next)
    return
  }
  next()
}

export const colabRouter = Router()

async function requireColabConfig(req: AuthRequest, res: Response): Promise<ColabConfig | null> {
  const cfg = await getCompanyColabConfig(req.companyId!)
  if (!cfg) {
    res.status(412).json({
      message: 'Hookitup Colab integration is not connected for this company.',
      code: 'COLAB_NOT_CONNECTED',
    })
    return null
  }
  cfg.actorId=req.user!.id
  if (!isAssistantKey(req) || !['GET','HEAD'].includes(req.method)) cfg.actorName = isAssistantKey(req) ? req.apiKey!.name : req.user!.name
  if (req.user!.role==='project') {
    if (!req.membershipId) { res.sendStatus(403); return null }
    cfg.membershipId=req.membershipId
  }
  return cfg
}

function handleColabError(res: Response, err: unknown, fallback = 'Colab request failed.') {
  if (err instanceof ColabProxyError) {
    res.status(err.status).json({ message: err.message, code: err.code })
    return
  }
  const message = fallback
  res.status(502).json({ message, code: 'COLAB_ERROR' })
}

function buildProxiedLogoUrl(logoPath: string | null | undefined): string {
  if (!logoPath) return ''
  if (logoPath.startsWith('/client-assets/')) {
    return `/api/v1/colab/asset?path=${encodeURIComponent(logoPath)}`
  }
  return logoPath
}

function rewriteColabFile(slug: string, file: any) {
  if (!file) return file
  return {
    ...file,
    contentUrl: `/api/v1/colab/projects/${slug}/files/${file.id}/content`,
    downloadUrl: `/api/v1/colab/projects/${slug}/files/${file.id}/content?download=1`,
    previewUrl: `/api/v1/colab/projects/${slug}/files/${file.id}/preview`,
  }
}

function rewriteColabScreenshot(slug: string, shot: any) {
  if (!shot) return shot
  return {
    ...shot,
    contentUrl: `/api/v1/colab/projects/${slug}/screenshots/${shot.id}/content`,
  }
}

function attributionBody(req: AuthRequest, body: any) {
  return {
    ...body,
    author: isAssistantKey(req) ? req.apiKey!.name : req.user?.name || 'workx User',
    role: 'owner',
  }
}

async function getCompanyDefaultCurrencyId(companyId: number): Promise<number> {
  const r = await pool.query<{ value: string }>(
    `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'currency' LIMIT 1`,
    [companyId]
  )
  const parsed = parseInt(r.rows[0]?.value || '4', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 4
}

async function getProjectWorkxTeamContacts(
  companyId: number,
  assignedMembershipIds?: number[]
): Promise<Array<{ externalUserId: number; name: string; email: string; roleLabel: string }>> {
  const hasFilter = Array.isArray(assignedMembershipIds) && assignedMembershipIds.length > 0
  const r = await pool.query<{ id: number; name: string; email: string | null; role_label: string }>(
    `SELECT DISTINCT u.id, u.name, u.email,
            CASE
              WHEN u.role = 'super admin' OR uc.role = 'company admin' THEN 'Admin'
              ELSE 'Team'
            END AS role_label
     FROM users u
     LEFT JOIN user_company uc ON uc.user_id = u.id AND uc.company_id = $1
     WHERE (u.role = 'super admin')
        OR (uc.company_id = $1 AND uc.role IN ('company admin', 'super admin'))
        OR (uc.company_id = $1 AND uc.role = 'project' ${hasFilter ? 'AND uc.id = ANY($2::bigint[])' : ''})
     ORDER BY u.name ASC`,
    hasFilter ? [companyId, assignedMembershipIds] : [companyId]
  )
  return r.rows
    .filter((row) => row.name && row.name.trim())
    .map((row) => ({
      externalUserId: Number(row.id),
      name: row.name.trim(),
      email: (row.email || '').trim(),
      roleLabel: row.role_label || 'Team',
    }))
}

interface CurrencyBucket {
  amount: number
  currency: any
}

function addCurrencyBucket(
  map: Map<number, CurrencyBucket>,
  currency: any,
  amount: number
) {
  if (!currency || !amount) return
  const key = Number(currency.id || 0)
  const existing = map.get(key)
  if (existing) {
    existing.amount += amount
  } else {
    map.set(key, { amount, currency })
  }
}

async function validateWorkxCustomerId(
  companyId: number,
  rawId: unknown
): Promise<{ ok: true; customerId: number | null } | { ok: false }> {
  if (rawId === null || rawId === undefined || rawId === '') {
    return { ok: true, customerId: null }
  }
  const id = Number(rawId)
  if (!Number.isSafeInteger(id) || id < 1) {
    return { ok: false }
  }
  const row = await pool.query(
    'SELECT id FROM customers WHERE id = $1 AND company_id = $2',
    [id, companyId]
  )
  if (row.rowCount === 0) return { ok: false }
  return { ok: true, customerId: id }
}

// ============================================================
// SETTINGS & CONNECTION MANAGEMENT
// ============================================================

colabRouter.get('/colab/settings', async (req: AuthRequest, res: Response) => {
  const status = await getPublicColabStatus(req.companyId!)
  res.json({ data: status })
})

colabRouter.post('/colab/settings/test', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const existing = await getRawColabSettingsRow(companyId)
    const rawBaseUrl = String(req.body?.baseUrl ?? existing?.base_url ?? '').trim()
    const inputKey = String(req.body?.apiKey ?? '').trim()
    if (!process.env.COLAB_INTERNAL_URL && !inputKey && existing?.encrypted_api_key && normalizeColabBaseUrl(rawBaseUrl)!==existing.base_url)
      return res.status(422).json({message:'Re-enter the API key to change the destination.'})
    const apiKey = inputKey || decryptStoredColabKey(existing?.encrypted_api_key)

    const result = await testColabConnection(companyId,rawBaseUrl, apiKey)

    if (existing && !inputKey && (!req.body?.baseUrl || normalizeColabBaseUrl(rawBaseUrl) === existing.base_url)) {
      if (result.ok && result.apiKey) {
        await pool.query(
          `UPDATE company_colab_settings
           SET key_prefix=$1, key_name=$2, scopes=$3::jsonb, project_slug=$4,
               last_tested_at=NOW(), last_status='connected', last_error=NULL, updated_at=NOW()
           WHERE company_id=$5`,
          [
            result.apiKey.keyPrefix || null,
            result.apiKey.name || null,
            JSON.stringify(result.apiKey.scopes || []),
            result.apiKey.projectSlug || null,
            companyId,
          ]
        )
      } else {
        await pool.query(
          `UPDATE company_colab_settings
           SET last_tested_at=NOW(), last_status='error', last_error=$1, updated_at=NOW()
           WHERE company_id=$2`,
          [result.error || 'Connection test failed', companyId]
        )
      }
    }

    if (!result.ok) {
      res.status(result.status || 422).json({
        ok: false,
        message: result.error || 'Failed to verify Colab connection.',
      })
      return
    }

    res.json({
      ok: true,
      baseUrl: result.baseUrl,
      webOrigin: result.webOrigin,
      health: result.health,
      apiKey: result.apiKey,
    })
  } catch (err) {
    handleColabError(res, err, 'Failed to test Colab connection.')
  }
})

colabRouter.put('/colab/settings', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const existing = await getRawColabSettingsRow(companyId)
    const enabled = req.body?.enabled !== false
    const rawBaseUrl = String(req.body?.baseUrl ?? existing?.base_url ?? '').trim()
    const inputKey = String(req.body?.apiKey ?? '').trim()
    if (!process.env.COLAB_INTERNAL_URL && !inputKey && existing?.encrypted_api_key && normalizeColabBaseUrl(rawBaseUrl)!==existing.base_url)
      return res.status(422).json({message:'Re-enter the API key to change the destination.'})
    const existingKey = decryptStoredColabKey(existing?.encrypted_api_key)
    const plainKey = inputKey || existingKey

    let normalizedBaseUrl = ''
    if (rawBaseUrl) {
      normalizedBaseUrl = normalizeColabBaseUrl(rawBaseUrl)
    } else if (enabled) {
      res.status(422).json({ message: 'Colab API Base URL is required when enabling integration.' })
      return
    }

    if (enabled && !plainKey) {
      res.status(422).json({ message: 'An API key from Hookitup Colab is required to connect.' })
      return
    }

    let keyPrefix = existing?.key_prefix || null
    let keyName = existing?.key_name || null
    let scopes: string[] = Array.isArray(existing?.scopes) ? existing.scopes : []
    let projectSlug = existing?.project_slug || null
    let lastStatus = enabled ? 'connected' : 'disabled'
    let lastError: string | null = null
    let testedNow = false

    if (enabled && normalizedBaseUrl && plainKey) {
      const check = await testColabConnection(companyId,normalizedBaseUrl, plainKey)
      testedNow = true
      if (!check.ok) {
        res.status(check.status || 422).json({
          message: check.error || 'Unable to verify Colab API key against the specified URL.',
        })
        return
      }
      keyPrefix = null
      keyName = check.apiKey?.name || null
      scopes = Array.isArray(check.apiKey?.scopes) ? check.apiKey.scopes : []
      projectSlug = check.apiKey?.projectSlug || null
      lastStatus = 'connected'
      lastError = null
    }

    const encryptedKey = inputKey
      ? encryptColabKey(inputKey)
      : existing?.encrypted_api_key || null

    await pool.query(
      `INSERT INTO company_colab_settings (
        company_id, enabled, base_url, encrypted_api_key, key_prefix, key_name,
        scopes, project_slug, last_tested_at, last_status, last_error, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, ${testedNow ? 'NOW()' : 'NULL'}, $9, $10, NOW(), NOW())
      ON CONFLICT (company_id) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        base_url = EXCLUDED.base_url,
        encrypted_api_key = COALESCE(EXCLUDED.encrypted_api_key, company_colab_settings.encrypted_api_key),
        key_prefix = EXCLUDED.key_prefix,
        key_name = EXCLUDED.key_name,
        scopes = EXCLUDED.scopes,
        project_slug = EXCLUDED.project_slug,
        last_tested_at = COALESCE(EXCLUDED.last_tested_at, company_colab_settings.last_tested_at),
        last_status = EXCLUDED.last_status,
        last_error = EXCLUDED.last_error,
        updated_at = NOW()`,
      [
        companyId,
        enabled,
        normalizedBaseUrl,
        encryptedKey,
        keyPrefix,
        keyName,
        JSON.stringify(scopes),
        projectSlug,
        lastStatus,
        lastError,
      ]
    )

    await audit(req,'colab.updated',{enabled})
    const status = await getPublicColabStatus(companyId)
    res.json({ data: status })
  } catch (err) {
    handleColabError(res, err, 'Failed to save Colab settings.')
  }
})

colabRouter.delete('/colab/settings', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  await pool.query(
    `UPDATE company_colab_settings
     SET enabled = FALSE, encrypted_api_key = NULL, key_prefix = NULL, key_name = NULL,
         scopes = '[]'::jsonb, project_slug = NULL, last_status = 'disconnected', last_error = NULL,
         updated_at = NOW()
     WHERE company_id = $1`,
    [companyId]
  )
  await audit(req,'colab.removed',{})
  const status = await getPublicColabStatus(companyId)
  res.json({ data: status })
})

// ============================================================
// PUBLIC ASSET PROXY (CLIENT LOGOS)
// ============================================================

colabRouter.get('/colab/asset', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return

  const assetPath = String(req.query.path || '').trim()
  if (!assetPath.startsWith('/client-assets/') || assetPath.includes('..')) {
    res.status(400).json({ message: 'Invalid Colab asset path.' })
    return
  }

  try {
    const upstream = await fetch(`${cfg.webOrigin}${assetPath}`, {
      signal: AbortSignal.timeout(15000),
    })
    if (!upstream.ok) {
      res.status(upstream.status).end()
      return
    }
    const buf = Buffer.from(await upstream.arrayBuffer())
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream')
    res.setHeader('Cache-Control', 'private, max-age=300')
    res.send(buf)
  } catch (err) {
    handleColabError(res, err, 'Failed to fetch Colab asset.')
  }
})

// ============================================================
// PROJECTS & FULL WORKSPACE PROXY
// ============================================================

colabRouter.get('/colab/projects', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return

  try {
    const defaultCurId = await getCompanyDefaultCurrencyId(req.companyId!)
    const [upstream, invAgg, estAgg, payAgg] = await Promise.all([
      colabFetchJson<{ projects: any[] }>(cfg, '/projects'),
      pool.query<{
        slug: string
        cnt: number
        total_sum: string
        due_sum: string
        currency: any
      }>(
        `SELECT i.colab_project_slug AS slug,
                COUNT(*)::int AS cnt,
                COALESCE(SUM(i.total), 0)::bigint AS total_sum,
                COALESCE(SUM(i.due_amount), 0)::bigint AS due_sum,
                row_to_json(cur.*) AS currency
         FROM invoices i
         LEFT JOIN customers c ON c.id = i.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, c.currency_id, $2)
         WHERE i.company_id = $1 AND i.colab_project_slug IS NOT NULL
         GROUP BY i.colab_project_slug, cur.id`,
        [req.companyId, defaultCurId]
      ),
      pool.query<{
        slug: string
        cnt: number
        total_sum: string
        currency: any
      }>(
        `SELECT e.colab_project_slug AS slug,
                COUNT(*)::int AS cnt,
                COALESCE(SUM(e.total), 0)::bigint AS total_sum,
                row_to_json(cur.*) AS currency
         FROM estimates e
         LEFT JOIN customers c ON c.id = e.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, c.currency_id, $2)
         WHERE e.company_id = $1 AND e.colab_project_slug IS NOT NULL
         GROUP BY e.colab_project_slug, cur.id`,
        [req.companyId, defaultCurId]
      ),
      pool.query<{
        slug: string
        cnt: number
        paid_sum: string
        currency: any
      }>(
        `SELECT i.colab_project_slug AS slug,
                COUNT(*)::int AS cnt,
                COALESCE(SUM(p.amount), 0)::bigint AS paid_sum,
                row_to_json(cur.*) AS currency
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN customers c ON c.id = COALESCE(p.customer_id, i.customer_id)
         LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, i.currency_id, c.currency_id, $2)
         WHERE p.company_id = $1 AND p.reversed_at IS NULL AND i.colab_project_slug IS NOT NULL
         GROUP BY i.colab_project_slug, cur.id`,
        [req.companyId, defaultCurId]
      ),
    ])

    const billingBySlug = new Map<
      string,
      {
        invoiceCount: number
        estimateCount: number
        paymentCount: number
        totalInvoiced: number
        totalDue: number
        totalQuoted: number
        totalPaid: number
        invoicedMap: Map<number, CurrencyBucket>
        dueMap: Map<number, CurrencyBucket>
        quotedMap: Map<number, CurrencyBucket>
        paidMap: Map<number, CurrencyBucket>
      }
    >()

    const ensureBucket = (slug: string) => {
      let b = billingBySlug.get(slug)
      if (!b) {
        b = {
          invoiceCount: 0,
          estimateCount: 0,
          paymentCount: 0,
          totalInvoiced: 0,
          totalDue: 0,
          totalQuoted: 0,
          totalPaid: 0,
          invoicedMap: new Map(),
          dueMap: new Map(),
          quotedMap: new Map(),
          paidMap: new Map(),
        }
        billingBySlug.set(slug, b)
      }
      return b
    }

    for (const r of invAgg.rows) {
      const b = ensureBucket(r.slug)
      const total = Number(r.total_sum || 0)
      const due = Number(r.due_sum || 0)
      b.invoiceCount += Number(r.cnt || 0)
      b.totalInvoiced += total
      b.totalDue += due
      addCurrencyBucket(b.invoicedMap, r.currency, total)
      addCurrencyBucket(b.dueMap, r.currency, due)
    }
    for (const r of estAgg.rows) {
      const b = ensureBucket(r.slug)
      const total = Number(r.total_sum || 0)
      b.estimateCount += Number(r.cnt || 0)
      b.totalQuoted += total
      addCurrencyBucket(b.quotedMap, r.currency, total)
    }
    for (const r of payAgg.rows) {
      const b = ensureBucket(r.slug)
      const paid = Number(r.paid_sum || 0)
      b.paymentCount += Number(r.cnt || 0)
      b.totalPaid += paid
      addCurrencyBucket(b.paidMap, r.currency, paid)
    }

    const projects = (upstream.projects || []).map((p) => {
      const b = billingBySlug.get(p.slug)
      return {
        ...p,
        proxiedLogoUrl: buildProxiedLogoUrl(p.logoPath),
        portalUrl: cfg.webOrigin ? `${cfg.webOrigin}/p/${p.slug}` : '',
        linkedBilling: {
          invoiceCount: b?.invoiceCount || 0,
          estimateCount: b?.estimateCount || 0,
          paymentCount: b?.paymentCount || 0,
          totalInvoiced: b?.totalInvoiced || 0,
          totalDue: b?.totalDue || 0,
          totalQuoted: b?.totalQuoted || 0,
          totalPaid: b?.totalPaid || 0,
          invoicedByCurrency: b ? [...b.invoicedMap.values()] : [],
          dueByCurrency: b ? [...b.dueMap.values()] : [],
          quotedByCurrency: b ? [...b.quotedMap.values()] : [],
          paidByCurrency: b ? [...b.paidMap.values()] : [],
        },
      }
    })

    if (isAssistantKey(req)) return res.json({data:projects.map(({linkedBilling, ...p})=>({slug:p.slug,id:p.id,name:p.name,businessName:p.businessName,status:p.status,stats:p.stats}))})
    if (req.user!.role==='billing') return res.json({data:projects.map(({slug,name})=>({slug,name}))})
    if (req.user!.role==='project') return res.json({data:projects.map(({linkedBilling,...p})=>p)})
    res.json({ data: projects })
  } catch (err) {
    handleColabError(res, err, 'Failed to load Colab projects.')
  }
})

colabRouter.post('/colab/projects', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return

  try {
    const body = { ...(req.body || {}) }
    if (isAssistantKey(req)) {
      // Project edits must not grant portal access or send client emails.
      body.autoLinkClients = false
      body.notifyLinkedClients = false
      delete body.clientUserIds
      if (Array.isArray(body.sections) && body.sections.length && (!hasAssistantScope(req,'milestones:create') || !hasAssistantScope(req,'tasks:create'))) return res.sendStatus(403)
    }
    if ('workxCustomerId' in body) {
      const check = await validateWorkxCustomerId(req.companyId!, body.workxCustomerId)
      if (!check.ok) {
        res.status(422).json({ message: 'Selected Workx customer was not found for this company.' })
        return
      }
      body.workxCustomerId = check.customerId
    }
    const created = await colabFetchJson<{ project: any; autoLinkedClients?: any[] }>(cfg, '/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    res.status(201).json(created)
  } catch (err) {
    handleColabError(res, err, 'Failed to create Colab project.')
  }
})

// ============================================================
// AI PROJECT & MILESTONE BUILDER
// ============================================================

colabRouter.get('/colab/ai/status', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const status = await colabFetchJson<{ configured: boolean; model: string }>(cfg, '/ai/status', {
      timeoutMs: 10000,
    })
    res.json(status)
  } catch (err) {
    handleColabError(res, err, 'Failed to check Colab AI status.')
  }
})

colabRouter.post('/colab/ai/generate', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const { mode = 'create', projectSlug = '', promptText = '', document = null } = req.body || {}
    const out = await colabFetchJson(cfg, '/ai/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, projectSlug, promptText, document }),
      timeoutMs: 90000,
    })
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'AI project generation failed.')
  }
})

colabRouter.post('/colab/projects/:slug/batch-import', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/batch-import`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
        timeoutMs: 30000,
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to import AI-generated milestones.')
  }
})

colabRouter.post(
  '/colab/projects/:slug/logo',
  uploadLogo.single('file'),
  async (req: AuthRequest, res: Response) => {
    const cfg = await requireColabConfig(req, res)
    if (!cfg) return
    const slug = String(req.params.slug)
    try {
      if (!req.file) {
        res.status(400).json({ message: 'Logo file is required.' })
        return
      }
      const out = await colabFetchJson<{ saved: boolean; logoPath: string }>(
        cfg,
        `/projects/${encodeURIComponent(slug)}/logo`,
        {
          method: 'POST',
          headers: { 'Content-Type': req.file.mimetype || 'application/octet-stream' },
          body: new Uint8Array(req.file.buffer),
          timeoutMs: 30000,
        }
      )
      res.json({
        saved: Boolean(out.saved),
        logoPath: out.logoPath,
        proxiedLogoUrl: buildProxiedLogoUrl(out.logoPath),
      })
    } catch (err) {
      handleColabError(res, err, 'Failed to upload project logo.')
    }
  }
)

colabRouter.get('/colab/projects/:slug', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)

  try {
    const defaultCurId = await getCompanyDefaultCurrencyId(req.companyId!)
    const [workspace, linkedInvoices, linkedEstimates, linkedPayments, workxContacts] = await Promise.all([
      colabFetchJson<any>(cfg, `/projects/${encodeURIComponent(slug)}`),
      pool.query(
        `SELECT i.id, i.invoice_number, i.invoice_date, i.due_date, i.status, i.paid_status,
                i.total, i.due_amount, i.unique_hash,
                json_build_object('id', c.id, 'name', c.name) AS customer,
                row_to_json(cur.*) AS currency
         FROM invoices i
         LEFT JOIN customers c ON c.id = i.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, c.currency_id, $3)
         WHERE i.company_id = $1 AND i.colab_project_slug = $2
         ORDER BY i.invoice_date DESC, i.id DESC`,
        [req.companyId, slug, defaultCurId]
      ),
      pool.query(
        `SELECT e.id, e.estimate_number, e.estimate_date, e.expiry_date, e.status,
                e.total, e.has_options, e.selected_option, e.unique_hash,
                json_build_object('id', c.id, 'name', c.name) AS customer,
                row_to_json(cur.*) AS currency
         FROM estimates e
         LEFT JOIN customers c ON c.id = e.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, c.currency_id, $3)
         WHERE e.company_id = $1 AND e.colab_project_slug = $2
         ORDER BY e.estimate_date DESC, e.id DESC`,
        [req.companyId, slug, defaultCurId]
      ),
      pool.query(
        `SELECT p.id, p.payment_number, p.payment_date, p.amount, p.notes, p.invoice_id,
                i.invoice_number,
                pm.name AS payment_method_name,
                json_build_object('id', c.id, 'name', c.name) AS customer,
                row_to_json(cur.*) AS currency
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN customers c ON c.id = COALESCE(p.customer_id, i.customer_id)
         LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, i.currency_id, c.currency_id, $3)
         WHERE p.company_id = $1 AND p.reversed_at IS NULL AND i.colab_project_slug = $2
         ORDER BY p.payment_date DESC, p.id DESC`,
        [req.companyId, slug, defaultCurId]
      ),
      isAssistantKey(req) ? Promise.resolve([]) : getProjectWorkxTeamContacts(req.companyId!).catch(() => []),
    ])

    // Sync Workx team contacts to Colab best-effort so @mentions work in both Workx and standalone Colab
    let participants: any[] = Array.isArray(workspace.participants) ? workspace.participants : []
    if (workxContacts.length > 0) {
      const synced = await colabFetchJson<{ participants?: any[] }>(
        cfg,
        `/projects/${encodeURIComponent(slug)}/team-contacts`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contacts: workxContacts }),
          timeoutMs: 8000,
        }
      ).catch(() => null)
      if (synced?.participants && Array.isArray(synced.participants)) {
        participants = synced.participants
      }
    }

    const quotedMap = new Map<number, CurrencyBucket>()
    const invoicedMap = new Map<number, CurrencyBucket>()
    const dueMap = new Map<number, CurrencyBucket>()
    const paidMap = new Map<number, CurrencyBucket>()

    if (req.user!.role !== 'project') {
      for (const e of linkedEstimates.rows) {
        addCurrencyBucket(quotedMap, e.currency, Number(e.total || 0))
      }
      for (const i of linkedInvoices.rows) {
        addCurrencyBucket(invoicedMap, i.currency, Number(i.total || 0))
        addCurrencyBucket(dueMap, i.currency, Number(i.due_amount || 0))
      }
      for (const p of linkedPayments.rows) {
        addCurrencyBucket(paidMap, p.currency, Number(p.amount || 0))
      }
    }

    const rewritten = {
      ...workspace,
      project: workspace.project
        ? {
            ...workspace.project,
            proxiedLogoUrl: buildProxiedLogoUrl(workspace.project.logoPath),
            portalUrl: cfg.webOrigin ? `${cfg.webOrigin}/p/${slug}` : '',
          }
        : workspace.project,
      folders: Array.isArray(workspace.folders) ? workspace.folders : [],
      participants,
      files: (workspace.files || []).map((f: any) => rewriteColabFile(slug, f)),
      collab: workspace.collab
        ? {
            ...workspace.collab,
            screenshots: (workspace.collab.screenshots || []).map((s: any) =>
              rewriteColabScreenshot(slug, s)
            ),
          }
        : { messages: [], links: [], screenshots: [] },
      linkedBilling: {
        invoices: req.user!.role==='project'?[]:linkedInvoices.rows,
        estimates: req.user!.role==='project'?[]:linkedEstimates.rows,
        payments: req.user!.role==='project'?[]:linkedPayments.rows,
        summary: {
          quotedByCurrency: [...quotedMap.values()],
          invoicedByCurrency: [...invoicedMap.values()],
          paidByCurrency: [...paidMap.values()],
          dueByCurrency: [...dueMap.values()],
        },
      },
    }

    if (isAssistantKey(req)) {
      const {project, progress, sections, files, folders} = rewritten
      const readTasks = hasAssistantScope(req,'tasks:read')
      const readMilestones = hasAssistantScope(req,'milestones:read')
      const readDocuments = hasAssistantScope(req,'documents:read')
      return res.json({
        project: project ? {id:project.id,slug:project.slug,name:project.name,businessName:project.businessName,status:project.status} : null,
        ...(hasAssistantScope(req,'colab:read') ? {progress} : {}),
        ...((readMilestones || readTasks) ? {sections:(sections || []).map((section:any)=>({id:section.id,name:section.name,group:section.group, ...(readMilestones ? {intro:section.intro,sortOrder:section.sortOrder} : {}), ...(readTasks ? {tasks:section.tasks || []} : {})}))} : {}),
        ...(readDocuments ? {files,folders} : {}),
      })
    }
    res.json(rewritten)
  } catch (err) {
    handleColabError(res, err, 'Failed to load Colab workspace.')
  }
})

colabRouter.patch('/colab/projects/:slug', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)

  try {
    const body = { ...(req.body || {}) }
    if (isAssistantKey(req)) {
      // Project edits must not grant portal access or send client emails.
      body.autoLinkClients = false
      body.notifyLinkedClients = false
      delete body.clientUserIds
      if (Array.isArray(body.sections) && body.sections.length && (!hasAssistantScope(req,'milestones:create') || !hasAssistantScope(req,'tasks:create'))) return res.sendStatus(403)
    }
    if ('workxCustomerId' in body) {
      const check = await validateWorkxCustomerId(req.companyId!, body.workxCustomerId)
      if (!check.ok) {
        res.status(422).json({ message: 'Selected Workx customer was not found for this company.' })
        return
      }
      body.workxCustomerId = check.customerId
    }
    const updated = await colabFetchJson<{ project: any; autoLinkedClients?: any[] }>(
      cfg,
      `/projects/${encodeURIComponent(slug)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    )

    if (updated?.project?.name) {
      await Promise.all([
        pool.query(
          `UPDATE invoices SET colab_project_name = $1 WHERE company_id = $2 AND colab_project_slug = $3`,
          [updated.project.name, req.companyId, slug]
        ),
        pool.query(
          `UPDATE estimates SET colab_project_name = $1 WHERE company_id = $2 AND colab_project_slug = $3`,
          [updated.project.name, req.companyId, slug]
        ),
        pool
          .query(
            `UPDATE zoom_meetings SET colab_project_name = $1 WHERE company_id = $2 AND colab_project_slug = $3`,
            [updated.project.name, req.companyId, slug]
          )
          .catch(() => {}),
        pool
          .query(
            `UPDATE zoom_hub_items SET colab_project_name = $1 WHERE company_id = $2 AND colab_project_slug = $3`,
            [updated.project.name, req.companyId, slug]
          )
          .catch(() => {}),
      ])
    }

    res.json(updated)
  } catch (err) {
    handleColabError(res, err, 'Failed to update Colab project.')
  }
})

colabRouter.delete('/colab/projects/:slug', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)

  try {
    const deleted = await colabFetchJson(cfg, `/projects/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
    })
    await Promise.all([
      pool.query(
        `UPDATE invoices SET colab_project_slug = NULL, colab_project_name = NULL WHERE company_id = $1 AND colab_project_slug = $2`,
        [req.companyId, slug]
      ),
      pool.query(
        `UPDATE estimates SET colab_project_slug = NULL, colab_project_name = NULL WHERE company_id = $1 AND colab_project_slug = $2`,
        [req.companyId, slug]
      ),
      pool
        .query(
          `UPDATE zoom_meetings SET colab_project_slug = NULL, colab_project_name = NULL WHERE company_id = $1 AND colab_project_slug = $2`,
          [req.companyId, slug]
        )
        .catch(() => {}),
      pool
        .query(
          `UPDATE zoom_hub_items SET colab_project_slug = NULL, colab_project_name = NULL WHERE company_id = $1 AND colab_project_slug = $2`,
          [req.companyId, slug]
        )
        .catch(() => {}),
    ])
    res.json(deleted)
  } catch (err) {
    handleColabError(res, err, 'Failed to delete Colab project.')
  }
})

// ============================================================
// SECTIONS, TASKS, SUBTASKS, COMMENTS
// ============================================================

colabRouter.post('/colab/projects/:slug/sections', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(cfg, `/projects/${encodeURIComponent(String(req.params.slug))}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    })
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.patch('/colab/projects/:slug/sections/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/sections/${req.params.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/sections/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/sections/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post('/colab/projects/:slug/tasks', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(cfg, `/projects/${encodeURIComponent(String(req.params.slug))}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    })
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.patch('/colab/projects/:slug/tasks/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)
  try {
    const out = await colabFetchJson<any>(
      cfg,
      `/projects/${encodeURIComponent(slug)}/tasks/${req.params.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, isAssistantKey(req) ? {...req.body,notifyMilestone:false} : req.body || {})),
      }
    )

    // Fallback to Workx Company SMTP if Colab SMTP isn't configured
    const mn = out?.milestoneNotification
    if (!isAssistantKey(req) && mn?.triggered && !mn.emailSent && Array.isArray(mn.recipients) && mn.recipients.length > 0) {
      const portalUrl = cfg.webOrigin ? `${cfg.webOrigin}/p/${slug}` : mn.portalUrl || ''
      const subject = mn.sectionCompleted
        ? `Milestone completed: ${mn.sectionName || mn.taskTitle}`
        : `Task completed: ${mn.taskTitle}`
      const html = `
        <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a">
          <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#ecfdf5;color:#047857;font-size:12px;font-weight:700;margin-bottom:12px">
            ${mn.sectionCompleted ? 'Milestone 100% Complete' : 'Progress Update'}
          </div>
          <h2 style="margin:0 0 8px 0;font-size:20px">${escapeHtml(mn.taskTitle || 'Milestone completed')}</h2>
          ${mn.sectionName ? `<p style="margin:0 0 12px 0;color:#475569">Section: <strong>${escapeHtml(mn.sectionName)}</strong> (${mn.sectionDone}/${mn.sectionTotal} done)</p>` : ''}
          <p style="margin:0 0 16px 0;color:#334155">
            Marked complete by <strong>${escapeHtml(mn.completedBy || req.user?.name || 'Team')}</strong>.
            Overall project progress is now <strong>${mn.percentComplete ?? 0}%</strong> (${mn.projectDone ?? 0}/${mn.projectTotal ?? 0} tasks).
          </p>
          ${portalUrl ? `<p style="margin:20px 0"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:600">View Project Portal</a></p>` : ''}
        </div>
      `
      try {
        await sendCompanyEmail({
          companyId: req.companyId!,
          to: mn.recipients,
          subject,
          html,
          mailableType: 'ColabMilestone',
          mailableId: `${slug}:${req.params.id}`,
        })
        mn.emailSent = true
      } catch {
        // Non-blocking fallback
      }
    }

    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/tasks/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/tasks/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post('/colab/projects/:slug/tasks/:taskId/subtasks', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/tasks/${req.params.taskId}/subtasks`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.patch('/colab/projects/:slug/subtasks/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/subtasks/${req.params.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/subtasks/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/subtasks/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post('/colab/projects/:slug/tasks/:taskId/comments', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/tasks/${req.params.taskId}/comments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/comments/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/comments/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

// ============================================================
// MESSAGES, LINKS, SCREENSHOTS
// ============================================================

colabRouter.post('/colab/projects/:slug/messages', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)
  try {
    const out = await colabFetchJson<any>(
      cfg,
      `/projects/${encodeURIComponent(slug)}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )

    // Fallback to Workx Company SMTP if Colab SMTP isn't configured
    const mn = out?.mentionNotification
    if (mn && !mn.emailSent && Array.isArray(mn.recipients) && mn.recipients.length > 0) {
      const emails = mn.recipients.map((r: any) => (typeof r === 'string' ? r : r?.email)).filter(Boolean)
      if (emails.length > 0) {
        const sender = req.user?.name || 'Team'
        const portalUrl = cfg.webOrigin ? `${cfg.webOrigin}/p/${slug}` : mn.portalUrl || ''
        const bodyText = String(out?.message?.body || req.body?.body || '')
        const refs: any[] = Array.isArray(out?.message?.references) ? out.message.references : []
        const refList = refs.length
          ? `<p style="margin:12px 0 4px 0;font-size:13px;color:#475569"><strong>Referenced items:</strong></p><ul style="margin:0 0 12px 18px;padding:0;color:#334155;font-size:13px">${refs
              .map((r) => `<li>${escapeHtml(r.title || r.originalName || 'Item')} (${escapeHtml(r.kind || 'file')})</li>`)
              .join('')}</ul>`
          : ''
        const html = `
          <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a">
            <h2 style="margin:0 0 10px 0;font-size:18px">${escapeHtml(sender)} mentioned you in Team Chat</h2>
            <div style="background:#f8fafc;border-left:3px solid #2563eb;padding:12px 14px;border-radius:6px;margin:12px 0;white-space:pre-wrap;color:#1e293b">${escapeHtml(bodyText || '(Tagged with attachment)')}</div>
            ${refList}
            ${portalUrl ? `<p style="margin:18px 0"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600">Open Project Chat</a></p>` : ''}
          </div>
        `
        try {
          await sendCompanyEmail({
            companyId: req.companyId!,
            to: emails,
            subject: `${sender} tagged you in project chat (${slug})`,
            html,
            mailableType: 'ColabMention',
            mailableId: `${slug}:${out?.message?.id || 'msg'}`,
          })
          mn.emailSent = true
        } catch {
          // Non-blocking fallback
        }
      }
    }

    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/messages/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/messages/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post('/colab/projects/:slug/links', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/links`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/links/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/links/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post(
  '/colab/projects/:slug/screenshots',
  uploadScreenshot.single('file'),
  async (req: AuthRequest, res: Response) => {
    const cfg = await requireColabConfig(req, res)
    if (!cfg) return
    const slug = String(req.params.slug)

    try {
      if (!req.file) {
        res.status(400).json({ message: 'Screenshot file is required.' })
        return
      }
      const form = new FormData()
      const blob = new Blob([new Uint8Array(req.file.buffer)], {
        type: req.file.mimetype || 'image/png',
      })
      form.append('file', blob, req.file.originalname || 'screenshot.png')
      if (req.body?.caption) form.append('caption', String(req.body.caption))
      form.append('author', String(isAssistantKey(req) ? req.apiKey!.name : req.user?.name || 'workx User'))
      form.append('role', 'owner')

      const isSilent = req.body?.silent === 'true' || req.body?.silent === '1'
      const headers: Record<string, string> = {}
      if (isSilent) headers['X-Silent'] = '1'

      const out = await colabFetchJson<{ screenshot: any }>(
        cfg,
        `/projects/${encodeURIComponent(slug)}/screenshots`,
        {
          method: 'POST',
          headers,
          body: form,
          timeoutMs: 45000,
        }
      )
      res.status(201).json({
        screenshot: rewriteColabScreenshot(slug, out.screenshot),
      })
    } catch (err) {
      handleColabError(res, err, 'Failed to upload screenshot.')
    }
  }
)

colabRouter.get('/colab/projects/:slug/screenshots/:id/content', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const upstream = await colabFetchRaw(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/screenshots/${req.params.id}/content`,
      { timeoutMs: 30000 }
    )
    const buf = Buffer.from(await upstream.arrayBuffer())
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/png')
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(buf)
  } catch (err) {
    handleColabError(res, err, 'Failed to fetch screenshot.')
  }
})

colabRouter.delete('/colab/projects/:slug/screenshots/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/screenshots/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

// ============================================================
// PROJECT FOLDERS
// ============================================================

colabRouter.get('/colab/projects/:slug/folders', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/folders`
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to load Colab folders.')
  }
})

colabRouter.post('/colab/projects/:slug/folders', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/folders`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(attributionBody(req, req.body || {})),
      }
    )
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to create Colab folder.')
  }
})

colabRouter.patch('/colab/projects/:slug/folders/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/folders/${req.params.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to update Colab folder.')
  }
})

colabRouter.delete('/colab/projects/:slug/folders/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/folders/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to delete Colab folder.')
  }
})

// ============================================================
// PROJECT FILES & INTEGRATED DOCUMENT PREVIEW
// ============================================================

colabRouter.post(
  '/colab/projects/:slug/files',
  maybeMultipartFile,
  async (req: AuthRequest, res: Response) => {
    const cfg = await requireColabConfig(req, res)
    if (!cfg) return
    const slug = String(req.params.slug)

    try {
      let out: { file: any }
      if (req.file) {
        const form = new FormData()
        const blob = new Blob([new Uint8Array(req.file.buffer)], {
          type: req.file.mimetype || 'application/octet-stream',
        })
        form.append('file', blob, req.file.originalname || 'file')
        if (req.body?.title) form.append('title', String(req.body.title))
        if (req.body?.category) form.append('category', String(req.body.category))
        if (req.body?.description) form.append('description', String(req.body.description))
        if (req.body?.folderId !== undefined && req.body?.folderId !== '' && req.body?.folderId !== 'null') {
          form.append('folderId', String(req.body.folderId))
        }
        if (req.body?.shared !== undefined && req.body?.shared !== '') {
          form.append('shared', String(req.body.shared))
        }
        form.append('author', String(req.user?.name || 'workx User'))
        form.append('role', 'owner')

        out = await colabFetchJson<{ file: any }>(
          cfg,
          `/projects/${encodeURIComponent(slug)}/files`,
          {
            method: 'POST',
            body: form,
            timeoutMs: 60000,
          }
        )
      } else {
        out = await colabFetchJson<{ file: any }>(
          cfg,
          `/projects/${encodeURIComponent(slug)}/files`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(attributionBody(req, req.body || {})),
            timeoutMs: 45000,
          }
        )
      }

      res.status(201).json({ file: rewriteColabFile(slug, out.file) })
    } catch (err) {
      handleColabError(res, err, 'Failed to save Colab file.')
    }
  }
)

colabRouter.patch('/colab/projects/:slug/files/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)
  try {
    const out = await colabFetchJson<{ file: any }>(
      cfg,
      `/projects/${encodeURIComponent(slug)}/files/${req.params.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
      }
    )
    res.json({ file: rewriteColabFile(slug, out.file) })
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.delete('/colab/projects/:slug/files/:id', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/files/${req.params.id}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.get('/colab/projects/:slug/files/:id/preview', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const slug = String(req.params.slug)
  try {
    const out = await colabFetchJson<{ file: any; preview: any }>(
      cfg,
      `/projects/${encodeURIComponent(slug)}/files/${req.params.id}/preview`,
      { timeoutMs: 30000 }
    )
    const preview = { ...(out.preview || {}) }
    if (preview.contentUrl) {
      preview.contentUrl = `/api/v1/colab/projects/${slug}/files/${req.params.id}/content`
    }
    res.json({
      file: rewriteColabFile(slug, out.file),
      preview,
    })
  } catch (err) {
    handleColabError(res, err, 'Failed to load file preview.')
  }
})

colabRouter.get('/colab/projects/:slug/files/:id/content', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  const dl = req.query.download === '1' ? '?download=1' : ''
  try {
    const upstream = await colabFetchRaw(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/files/${req.params.id}/content${dl}`,
      { timeoutMs: 60000 }
    )
    const buf = Buffer.from(await upstream.arrayBuffer())
    const ctype = upstream.headers.get('content-type') || 'application/octet-stream'
    const cdisp = upstream.headers.get('content-disposition')
    res.setHeader('Content-Type', ctype)
    if (cdisp) res.setHeader('Content-Disposition', cdisp)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.send(buf)
  } catch (err) {
    handleColabError(res, err, 'Failed to stream file content.')
  }
})

// ============================================================
// CLIENT ACCOUNTS & ONE-TIME INVITES
// ============================================================

colabRouter.get('/colab/clients', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const [out, custRes] = await Promise.all([
      colabFetchJson<{ clients: any[]; smtpConfigured?: boolean }>(cfg, '/clients'),
      pool.query<{ id: number; name: string; email: string | null }>(
        'SELECT id, name, email FROM customers WHERE company_id = $1',
        [req.companyId]
      ),
    ])
    const byId = new Map(custRes.rows.map((c) => [c.id, c]))
    const byEmail = new Map(
      custRes.rows
        .filter((c) => c.email && c.email.trim())
        .map((c) => [c.email!.trim().toLowerCase(), c])
    )
    const clients = (out.clients || []).map((u) => {
      const matched =
        (u.workxCustomerId != null ? byId.get(Number(u.workxCustomerId)) : undefined) ||
        (u.email ? byEmail.get(String(u.email).trim().toLowerCase()) : undefined) ||
        (u.username ? byEmail.get(String(u.username).trim().toLowerCase()) : undefined) ||
        null
      return {
        ...u,
        workxCustomer: matched ? { id: matched.id, name: matched.name, email: matched.email } : null,
      }
    })
    res.json({
      clients,
      smtpConfigured: Boolean(out.smtpConfigured),
      portalUrl: cfg.webOrigin ? `${cfg.webOrigin}/` : '',
    })
  } catch (err) {
    handleColabError(res, err, 'Failed to load Colab client accounts.')
  }
})

colabRouter.post('/colab/clients/auto-link', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson<{ linksCreated: number; links: any[]; notifiedEmails?: string[] }>(
      cfg,
      '/clients/auto-link',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body || {}),
        timeoutMs: 30000,
      }
    )
    await audit(req, 'colab.clients.autolink', { linksCreated: out.linksCreated || 0 })
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to auto-link clients to projects.')
  }
})

colabRouter.patch('/colab/clients/:userId', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const body = { ...(req.body || {}) }
    if ('workxCustomerId' in body) {
      const check = await validateWorkxCustomerId(req.companyId!, body.workxCustomerId)
      if (!check.ok) {
        res.status(422).json({ message: 'Selected Workx customer was not found for this company.' })
        return
      }
      body.workxCustomerId = check.customerId
    }
    const out = await colabFetchJson(
      cfg,
      `/clients/${encodeURIComponent(String(req.params.userId))}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to update client account.')
  }
})

colabRouter.delete('/colab/clients/:userId', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/clients/${encodeURIComponent(String(req.params.userId))}`,
      { method: 'DELETE' }
    )
    await audit(req, 'colab.client.deleted', { userId: Number(req.params.userId) })
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to delete client account.')
  }
})

colabRouter.get('/colab/projects/:slug/clients', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/clients`
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err)
  }
})

colabRouter.post('/colab/projects/:slug/clients/link', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const body = { ...(req.body || {}) }
    if ('workxCustomerId' in body) {
      const check = await validateWorkxCustomerId(req.companyId!, body.workxCustomerId)
      if (!check.ok) {
        res.status(422).json({ message: 'Selected Workx customer was not found for this company.' })
        return
      }
      body.workxCustomerId = check.customerId
    }
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/clients/link`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: 30000,
      }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to link client account(s) to project.')
  }
})

colabRouter.delete('/colab/projects/:slug/clients/:userId', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/clients/${encodeURIComponent(String(req.params.userId))}`,
      { method: 'DELETE' }
    )
    res.json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to unlink client from project.')
  }
})

colabRouter.post('/colab/projects/:slug/invites', async (req: AuthRequest, res: Response) => {
  const cfg = await requireColabConfig(req, res)
  if (!cfg) return
  try {
    const body = { ...(req.body || {}) }
    if ('workxCustomerId' in body) {
      const check = await validateWorkxCustomerId(req.companyId!, body.workxCustomerId)
      if (!check.ok) {
        res.status(422).json({ message: 'Selected Workx customer was not found for this company.' })
        return
      }
      body.workxCustomerId = check.customerId
    }
    const out = await colabFetchJson(
      cfg,
      `/projects/${encodeURIComponent(String(req.params.slug))}/invites`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: 30000,
      }
    )
    res.status(201).json(out)
  } catch (err) {
    handleColabError(res, err, 'Failed to generate client invite.')
  }
})

colabRouter.all(['/colab/integrations','/colab/storage','/colab/storage/test','/colab/storage/migrate','/colab/projects/:slug/access'],
  async(req:AuthRequest,res)=>{
    const cfg=await requireColabConfig(req,res)
    if (!cfg) return
    const endpoint=req.path.slice('/colab'.length)
    if (!['GET','POST','PUT'].includes(req.method)) return res.sendStatus(405)
    const body=req.body || {}
    if (req.params.slug && req.method==='PUT') {
      if (!Array.isArray(body.members)) return res.sendStatus(422)
      const valid=await pool.query("SELECT id FROM user_company WHERE company_id=$1 AND role='project' AND id=ANY($2::bigint[])",
        [req.companyId,body.members])
      if (valid.rowCount!==body.members.length) return res.sendStatus(403)
    }
    try {
      const out=await colabFetchJson(cfg,endpoint,{method:req.method,headers:{'Content-Type':'application/json'},
        body:req.method==='GET'?undefined:JSON.stringify(body), timeoutMs:90000})
      if (req.method==='PUT') await audit(req,'colab.permissions-or-storage.updated',{endpoint,members:req.params.slug?body.members:undefined})
      res.json(out)
    } catch (err) { handleColabError(res,err) }
  })

// Scope and team management is deliberately not available to project staff,
// customer tokens or third-party API keys.
colabRouter.all('/colab/projects/:slug/collaboration', async (req: AuthRequest, res: Response) => {
  if (req.apiKey || !['company admin','super admin'].includes(req.user!.role)) return res.sendStatus(403)
  if (!['GET','PUT'].includes(req.method)) return res.sendStatus(405)
  const cfg=await requireColabConfig(req,res)
  if (!cfg) return
  try {
    const out=await colabFetchJson(cfg,`/projects/${encodeURIComponent(String(req.params.slug))}/collaboration`,{
      method:req.method,headers:{'Content-Type':'application/json'},
      body:req.method==='GET'?undefined:JSON.stringify(req.body || {})
    })
    res.json(out)
  } catch(err) { handleColabError(res,err,'Failed to manage collaboration access.') }
})
