import { sensitive } from '../services/credentials'
import { deploymentUrls, env } from '../config/env'
import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { getNextDocumentNumber, DocumentModelType } from '../services/serialNumber'
import { getCompanyColabConfig, colabFetchJson, getPublicColabStatus, searchColabProjectsQuick } from '../services/colab'
import { getPublicZoomStatus } from '../services/zoomClient'
import { isAssistantKey, hasAssistantScope, assistantModules } from '../middleware/assistantScopes'

export const bootstrapRouter = Router()

async function assistantContext(req: AuthRequest, res: Response) {
  const company = hasAssistantScope(req, 'business:read') ? await queryOne('SELECT id,name,slug FROM companies WHERE id=$1',[req.companyId]) : {id:req.companyId}
  return res.json({company, api_key:{id:req.apiKey!.id,name:req.apiKey!.name,scopes:req.apiKey!.scopes}, profile:'assistant', openapi:'/api/openapi.json', modules:assistantModules})
}
bootstrapRouter.get('/capabilities', async (req: AuthRequest, res: Response) => {
  if (!isAssistantKey(req)) return res.sendStatus(403)
  return assistantContext(req,res)
})
bootstrapRouter.get('/bootstrap', async (req: AuthRequest, res: Response) => {
  if (isAssistantKey(req)) return assistantContext(req,res)
  try {
    const userId = req.user!.id
    const companyId = req.companyId!

    const user = await queryOne<any>(
      'SELECT id, name, email, phone, role, contact_name, company_name, website FROM users WHERE id = $1',
      [userId]
    )
    const userSettingsRes = await pool.query<{ key: string; value: string }>(
      'SELECT key, value FROM user_settings WHERE user_id = $1',
      [userId]
    )
    const userSettings: Record<string, string> = {}
    for (const r of userSettingsRes.rows) userSettings[r.key] = r.value

    const avatar = await queryOne<{ id: number; file_name: string }>(
      `SELECT id, file_name FROM media WHERE model_type LIKE '%User' AND model_id = $1 AND collection_name = 'admin_avatar' ORDER BY id DESC LIMIT 1`,
      [userId]
    )

    const companiesRes = await pool.query<any>(
      `SELECT c.id,c.name,c.slug,c.logo,c.unique_hash,c.owner_id FROM companies c
       LEFT JOIN user_company uc ON uc.company_id=c.id AND uc.user_id=$1
       WHERE uc.role IN ('billing','project','company admin') OR EXISTS
        (SELECT 1 FROM users WHERE id=$1 AND role='super admin') ORDER BY c.id ASC`,
      [userId]
    )

    const currentCompany =
      companiesRes.rows.find((c) => c.id === companyId) || null

    let companyLogoUrl: string | null = null
    if (currentCompany) {
      const compLogo = await queryOne<{ id: number; file_name: string }>(
        `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
        [currentCompany.id]
      )
      if (compLogo) companyLogoUrl = `/storage/uploads/${compLogo.id}/${compLogo.file_name}`
    }

    const compSettingsRes = await pool.query<{ option: string; value: string }>(
      'SELECT option, value FROM company_settings WHERE company_id = $1',
      [currentCompany?.id || companyId]
    )
    const companySettings: Record<string, string> = {}
    for (const r of compSettingsRes.rows) if (!sensitive.test(r.option)) companySettings[r.option] = r.value

    const globalSettingsRes = await pool.query<{ option: string; value: string }>(
      'SELECT option, value FROM settings'
    )
    const globalSettings: Record<string, string> = {}
    for (const r of globalSettingsRes.rows) if (!sensitive.test(r.option)) globalSettings[r.option] = r.value

    const currenciesRes = await pool.query('SELECT * FROM currencies ORDER BY id ASC')
    const defaultCurrencyId = parseInt(companySettings.currency || '4', 10)
    const defaultCurrency =
      currenciesRes.rows.find((c) => c.id === defaultCurrencyId) || currenciesRes.rows[0]

    const banking = await queryOne(`SELECT banking,
      EXISTS(SELECT 1 FROM company_credentials WHERE company_id=$1 AND name='paystack') AS has_paystack
      FROM companies WHERE id=$1`, [companyId])
    companySettings.paystack_ready = env.checkoutEnabled && banking?.has_paystack &&
      (companySettings.paystack_invoice_button ?? 'YES') === 'YES' ? 'YES' : 'NO'
    const colab = await getPublicColabStatus(currentCompany?.id || companyId)
    const isManager = req.user!.role === 'super admin' || req.user!.role === 'company admin'
    const zoom = isManager
      ? await getPublicZoomStatus(currentCompany?.id || companyId).catch((err) => {
          console.error('[Bootstrap] Zoom status error:', err?.message || err)
          return { connected: false, enabled: false, configured: false, pendingApprovalsCount: 0 }
        })
      : { connected: false, enabled: false, configured: false, pendingApprovalsCount: 0 }

    res.json({
      user: {
        ...user,
        role: req.user!.role,
        avatar: avatar ? `/storage/uploads/${avatar.id}/${avatar.file_name}` : null,
        settings: userSettings,
      },
      companies: companiesRes.rows,
      current_company: currentCompany
        ? { ...currentCompany, logo_url: companyLogoUrl, settings: companySettings }
        : null,
      company_settings: companySettings,
      global_settings: { ...(req.user!.role === 'super admin' ? globalSettings : {}), ...deploymentUrls },
      default_currency: defaultCurrency,
      currencies: currenciesRes.rows,
      banking_configured: Object.keys(banking?.banking || {}).length>0,
      colab: ['billing','project'].includes(req.user!.role) ? {connected:colab.connected,webOrigin:colab.webOrigin,scopes:colab.scopes.filter(s=>s==='read'||s==='write')} : colab,
      zoom,
    })
  } catch (err) {
    console.error('[Bootstrap] Error:', err)
    res.status(500).json({ message: 'Failed to load bootstrap data.' })
  }
})

bootstrapRouter.get('/dashboard', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const [fySetting, curSetting] = await Promise.all([
      queryOne<{ value: string }>(
        `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'fiscal_year'`,
        [companyId]
      ),
      queryOne<{ value: string }>(
        `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'currency'`,
        [companyId]
      ),
    ])
    const fiscalYear = fySetting?.value || '1-12'
    const defaultCurrencyId = parseInt(curSetting?.value || '4', 10) || 4
    const startMonth = parseInt(fiscalYear.split('-')[0] || '1', 10) // 1..12

    const now = new Date()
    let startYear = now.getUTCFullYear()
    if (startMonth > now.getUTCMonth() + 1) {
      startYear -= 1
    }
    if (req.query.previous_year === 'true' || req.query.previous_year === '1') {
      startYear -= 1
    }

    const months: string[] = []
    const invoice_totals: number[] = []
    const expense_totals: number[] = []
    const receipt_totals: number[] = []
    const net_income_totals: number[] = []

    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const fyStart = new Date(Date.UTC(startYear, startMonth - 1, 1))
    const fyEnd = new Date(Date.UTC(startYear, startMonth - 1 + 12, 0))

    for (let i = 0; i < 12; i++) {
      const mStart = new Date(Date.UTC(startYear, startMonth - 1 + i, 1))
      const mEnd = new Date(Date.UTC(startYear, startMonth + i, 0))
      const sStr = mStart.toISOString().slice(0, 10)
      const eStr = mEnd.toISOString().slice(0, 10)

      const [invR, expR, payR] = await Promise.all([
        queryOne<{ sum: number }>(
          `SELECT COALESCE(SUM(COALESCE(base_total, total)), 0)::bigint AS sum
           FROM invoices WHERE company_id = $1 AND invoice_date BETWEEN $2 AND $3`,
          [companyId, sStr, eStr]
        ),
        queryOne<{ sum: number }>(
          `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS sum
           FROM expenses WHERE company_id = $1 AND expense_date BETWEEN $2 AND $3`,
          [companyId, sStr, eStr]
        ),
        queryOne<{ sum: number }>(
          `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS sum
           FROM payments WHERE reversed_at IS NULL AND company_id = $1 AND payment_date BETWEEN $2 AND $3`,
          [companyId, sStr, eStr]
        ),
      ])

      const invTotal = invR?.sum || 0
      const expTotal = expR?.sum || 0
      const payTotal = payR?.sum || 0

      months.push(monthLabels[mStart.getUTCMonth()])
      invoice_totals.push(invTotal)
      expense_totals.push(expTotal)
      receipt_totals.push(payTotal)
      net_income_totals.push(payTotal - expTotal)
    }

    const sFy = fyStart.toISOString().slice(0, 10)
    const eFy = fyEnd.toISOString().slice(0, 10)

    const [
      totalSalesR,
      totalReceiptsR,
      totalExpensesR,
      custCountR,
      invCountR,
      estCountR,
      dueR,
      overdueCountR,
      recentDueRes,
      recentEstRes,
      recentPaymentsRes,
      localProjectsRes,
      zoomStatusR,
      upcomingMeetingsRes,
      pastMeetingsRes,
      hubCountR,
    ] = await Promise.all([
      queryOne<{ sum: number }>(
        `SELECT COALESCE(SUM(COALESCE(base_total, total)), 0)::bigint AS sum FROM invoices WHERE company_id = $1 AND invoice_date BETWEEN $2 AND $3`,
        [companyId, sFy, eFy]
      ),
      queryOne<{ sum: number }>(
        `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS sum FROM payments WHERE reversed_at IS NULL AND company_id = $1 AND payment_date BETWEEN $2 AND $3`,
        [companyId, sFy, eFy]
      ),
      queryOne<{ sum: number }>(
        `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS sum FROM expenses WHERE company_id = $1 AND expense_date BETWEEN $2 AND $3`,
        [companyId, sFy, eFy]
      ),
      queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM customers WHERE company_id = $1', [companyId]),
      queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM invoices WHERE company_id = $1', [companyId]),
      queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM estimates WHERE company_id = $1', [companyId]),
      queryOne<{ sum: number }>(
        `SELECT COALESCE(SUM(COALESCE(base_due_amount, due_amount)), 0)::bigint AS sum FROM invoices WHERE company_id = $1`,
        [companyId]
      ),
      queryOne<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM invoices
         WHERE company_id = $1 AND COALESCE(base_due_amount, due_amount) > 0 AND due_date < CURRENT_DATE`,
        [companyId]
      ),
      pool.query(
        `SELECT i.*,
                json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'currency_id', c.currency_id) AS customer,
                row_to_json(cur.*) AS currency
         FROM invoices i
         LEFT JOIN customers c ON c.id = i.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, c.currency_id, $2)
         WHERE i.company_id = $1 AND COALESCE(i.base_due_amount, i.due_amount) > 0
         ORDER BY i.created_at DESC LIMIT 5`,
        [companyId, defaultCurrencyId]
      ),
      pool.query(
        `SELECT e.*,
                json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'currency_id', c.currency_id) AS customer,
                row_to_json(cur.*) AS currency
         FROM estimates e
         LEFT JOIN customers c ON c.id = e.customer_id
         LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, c.currency_id, $2)
         WHERE e.company_id = $1
         ORDER BY e.created_at DESC LIMIT 5`,
        [companyId, defaultCurrencyId]
      ),
      pool.query(
        `SELECT p.id, p.payment_number, p.payment_date, p.amount, p.invoice_id,
                i.invoice_number,
                json_build_object('id', c.id, 'name', c.name) AS customer,
                row_to_json(cur.*) AS currency
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN customers c ON c.id = COALESCE(p.customer_id, i.customer_id)
         LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, i.currency_id, c.currency_id, $2)
         WHERE p.company_id = $1 AND p.reversed_at IS NULL
         ORDER BY p.payment_date DESC, p.id DESC LIMIT 5`,
        [companyId, defaultCurrencyId]
      ),
      pool
        .query(
          `SELECT p.id, p.name, p.status, p.start_date, p.end_date, c.name AS customer_name
           FROM projects p
           LEFT JOIN customers c ON c.id = p.customer_id
           WHERE p.company_id = $1
           ORDER BY p.created_at DESC LIMIT 6`,
          [companyId]
        )
        .catch(() => ({ rows: [] as any[] })),
      queryOne<{ enabled: boolean; last_status: string | null }>(
        `SELECT enabled, last_status FROM company_zoom_settings WHERE company_id = $1`,
        [companyId]
      ).catch(() => null),
      pool
        .query(
          `SELECT id, topic, start_time, duration_minutes, join_url, start_url,
                  colab_project_slug, colab_project_name, has_transcript, has_ai_summary
           FROM zoom_meetings
           WHERE company_id = $1 AND (is_past = FALSE OR start_time >= NOW() - INTERVAL '1 hour')
           ORDER BY start_time ASC NULLS LAST
           LIMIT 5`,
          [companyId]
        )
        .catch(() => ({ rows: [] as any[] })),
      pool
        .query(
          `SELECT id, topic, start_time, duration_minutes, colab_project_slug, colab_project_name,
                  has_transcript, has_ai_summary, has_recording
           FROM zoom_meetings
           WHERE company_id = $1 AND is_past = TRUE
           ORDER BY COALESCE(start_time, created_at) DESC
           LIMIT 3`,
          [companyId]
        )
        .catch(() => ({ rows: [] as any[] })),
      queryOne<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM zoom_hub_items WHERE company_id = $1`,
        [companyId]
      ).catch(() => ({ cnt: 0 })),
    ])

    // Platform projects overview: prefer Colab projects (4s timeout), fallback to local projects
    let projects_overview: any = {
      connected: false,
      active_count: localProjectsRes.rows.filter((p) => (p.status || 'active').toLowerCase() !== 'completed').length,
      total_count: localProjectsRes.rows.length,
      local_count: localProjectsRes.rows.length,
      total_tasks: 0,
      done_tasks: 0,
      active_tasks: 0,
      completion_pct: 0,
      total_clients: 0,
      projects: localProjectsRes.rows.slice(0, 5).map((p) => ({
        slug: null,
        id: p.id,
        name: p.name,
        businessName: p.customer_name || '',
        status: p.status || 'active',
        accentColor: '#3b82f6',
        totalTasks: 0,
        doneTasks: 0,
        activeTasks: 0,
        completionPct: 0,
        clientCount: 0,
      })),
    }

    try {
      const colabCfg = isAssistantKey(req) && !hasAssistantScope(req,'colab:read') ? null : await getCompanyColabConfig(companyId)
      if (colabCfg) {
        const up = await colabFetchJson<{ projects: any[] }>(colabCfg, '/projects', { timeoutMs: 4000 })
        const list = Array.isArray(up?.projects) ? up.projects : []
        const activeList = list.filter((p) => (p.status || 'active') === 'active')
        const totalTasks = list.reduce((s, p) => s + Number(p.stats?.totalTasks || 0), 0)
        const doneTasks = list.reduce((s, p) => s + Number(p.stats?.doneTasks || 0), 0)
        const activeTasks = list.reduce((s, p) => s + Number(p.stats?.activeTasks || 0), 0)
        const totalClients = list.reduce((s, p) => s + Number(p.stats?.clientCount || 0), 0)
        projects_overview = {
          connected: true,
          active_count: activeList.length,
          total_count: list.length,
          local_count: localProjectsRes.rows.length,
          total_tasks: totalTasks,
          done_tasks: doneTasks,
          active_tasks: activeTasks,
          completion_pct: totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0,
          total_clients: totalClients,
          projects: (activeList.length ? activeList : list).slice(0, 5).map((p) => {
            const tt = Number(p.stats?.totalTasks || 0)
            const dt = Number(p.stats?.doneTasks || 0)
            return {
              slug: p.slug,
              name: p.name,
              businessName: p.businessName || '',
              status: p.status || 'active',
              accentColor: p.accentColor || '#3b82f6',
              totalTasks: tt,
              doneTasks: dt,
              activeTasks: Number(p.stats?.activeTasks || 0),
              completionPct: tt > 0 ? Math.round((dt / tt) * 100) : 0,
              clientCount: Number(p.stats?.clientCount || 0),
              unreadMessages: Number(p.stats?.messageCount || 0),
            }
          }),
        }
      }
    } catch {
      // Non-blocking fallback to local projects
    }

    const meetings_overview = {
      zoom_connected: Boolean(zoomStatusR?.enabled && zoomStatusR?.last_status === 'connected'),
      upcoming_count: upcomingMeetingsRes.rows.length,
      upcoming_meetings: upcomingMeetingsRes.rows,
      recent_past_meetings: pastMeetingsRes.rows,
      hub_items_count: hubCountR?.cnt || 0,
    }

    const total_sales = totalSalesR?.sum || 0
    const total_receipts = totalReceiptsR?.sum || 0
    const total_expenses = totalExpensesR?.sum || 0

    res.json({
      total_amount_due: dueR?.sum || 0,
      overdue_invoice_count: overdueCountR?.cnt || 0,
      total_customer_count: custCountR?.cnt || 0,
      total_invoice_count: invCountR?.cnt || 0,
      total_estimate_count: estCountR?.cnt || 0,
      recent_due_invoices: isAssistantKey(req) ? (hasAssistantScope(req,'invoices:read') ? recentDueRes.rows.map(({id,invoice_number,due_date,due_amount,status}:any)=>({id,invoice_number,due_date,due_amount,status})) : []) : recentDueRes.rows,
      recent_estimates: isAssistantKey(req) ? (hasAssistantScope(req,'estimates:read') ? recentEstRes.rows.map(({id,estimate_number,expiry_date,total,status}:any)=>({id,estimate_number,expiry_date,total,status})) : []) : recentEstRes.rows,
      recent_payments: isAssistantKey(req) && !hasAssistantScope(req,'payments:read') ? [] : recentPaymentsRes.rows,
      projects_overview: isAssistantKey(req) && !hasAssistantScope(req,'projects:read') && !hasAssistantScope(req,'colab:read') ? null : projects_overview,
      meetings_overview: isAssistantKey(req) ? (hasAssistantScope(req,'meets:read') || hasAssistantScope(req,'calendar:read') ? {...meetings_overview, upcoming_meetings: meetings_overview.upcoming_meetings.map(({id,topic,start_time,duration_minutes}:any)=>({id,topic,start_time,duration_minutes}))} : null) : meetings_overview,
      chart_data: {
        months,
        invoice_totals,
        expense_totals,
        receipt_totals,
        net_income_totals,
      },
      total_sales,
      total_receipts,
      total_expenses,
      total_net_income: total_receipts - total_expenses,
    })
  } catch (err) {
    console.error('[Dashboard] Error:', err)
    res.status(500).json({ message: 'Failed to load dashboard.' })
  }
})

bootstrapRouter.get('/search', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const rawSearch = String(req.query.search || '').trim()
  const q = `%${rawSearch}%`

  const [customers, invoices, estimates, payments, projects, items, colabProjects, zoomMeetings, zoomHubItems] = await Promise.all([
    pool.query(
      `SELECT id, name, email, contact_name FROM customers WHERE company_id = $1 AND (name ILIKE $2 OR email ILIKE $2) LIMIT 6`,
      [companyId, q]
    ),
    pool.query(
      `SELECT id, invoice_number, total, paid_status FROM invoices WHERE company_id = $1 AND invoice_number ILIKE $2 LIMIT 6`,
      [companyId, q]
    ),
    pool.query(
      `SELECT id, estimate_number, total, status FROM estimates WHERE company_id = $1 AND estimate_number ILIKE $2 LIMIT 6`,
      [companyId, q]
    ),
    pool.query(
      `SELECT id, payment_number, amount FROM payments WHERE reversed_at IS NULL AND company_id = $1 AND payment_number ILIKE $2 LIMIT 6`,
      [companyId, q]
    ),
    pool.query(
      `SELECT id, name, status FROM projects WHERE company_id = $1 AND name ILIKE $2 LIMIT 6`,
      [companyId, q]
    ),
    pool.query(
      `SELECT id, name, price FROM items WHERE company_id = $1 AND name ILIKE $2 LIMIT 6`,
      [companyId, q]
    ),
    searchColabProjectsQuick(companyId, rawSearch),
    pool
      .query(
        `SELECT id, topic, start_time, is_past, has_transcript, has_ai_summary
         FROM zoom_meetings
         WHERE company_id = $1
           AND (topic ILIKE $2 OR ai_summary_overview ILIKE $2 OR transcript_text ILIKE $2)
         ORDER BY COALESCE(start_time, created_at) DESC
         LIMIT 6`,
        [companyId, q]
      )
      .catch(() => ({ rows: [] })),
    pool
      .query(
        `SELECT id, item_kind, sub_type, title, folder_path, zoom_modified_at
         FROM zoom_hub_items
         WHERE company_id = $1
           AND (title ILIKE $2 OR description ILIKE $2 OR folder_path ILIKE $2 OR user_notes ILIKE $2 OR content_text ILIKE $2)
         ORDER BY COALESCE(zoom_modified_at, created_at) DESC
         LIMIT 6`,
        [companyId, q]
      )
      .catch(() => ({ rows: [] })),
  ])

  res.json({
    customers: customers.rows,
    invoices: invoices.rows,
    estimates: estimates.rows,
    payments: payments.rows,
    projects: projects.rows,
    colab_projects: colabProjects,
    zoom_meetings: zoomMeetings.rows,
    zoom_hub_items: zoomHubItems.rows,
    items: items.rows,
  })
})

bootstrapRouter.get('/next-number', async (req: AuthRequest, res: Response) => {
  const key = String(req.query.key || 'invoice') as DocumentModelType
  const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null
  const format = req.query.format ? String(req.query.format) : undefined
  const existingId = req.query.model_id ? parseInt(String(req.query.model_id), 10) : null

  const result = await getNextDocumentNumber({
    model: ['invoice', 'estimate', 'payment'].includes(key) ? key : 'invoice',
    companyId: req.companyId!,
    customerId,
    formatOverride: format,
    existingId,
  })

  res.json({
    nextNumber: result.number,
    sequenceNumber: result.sequenceNumber,
    customerSequenceNumber: result.customerSequenceNumber,
  })
})

bootstrapRouter.get('/number-placeholders', (_req, res) => {
  res.json([
    { name: 'SERIES', description: 'Static series prefix e.g. {{SERIES:INV}}' },
    { name: 'DELIMITER', description: 'Separator character e.g. {{DELIMITER:-}}' },
    { name: 'SEQUENCE', description: 'Zero-padded counter e.g. {{SEQUENCE:6}}' },
    { name: 'CUSTOMER_SERIES', description: 'Customer prefix e.g. {{CUSTOMER_SERIES}}' },
    { name: 'CUSTOMER_SEQUENCE', description: 'Per-customer counter e.g. {{CUSTOMER_SEQUENCE:4}}' },
    { name: 'DATE_FORMAT', description: 'Date token e.g. {{DATE_FORMAT:Ym}}' },
    { name: 'RANDOM_SEQUENCE', description: 'Random hex e.g. {{RANDOM_SEQUENCE:6}}' },
  ])
})

bootstrapRouter.get('/countries', async (_req, res) => {
  const rows = await pool.query('SELECT * FROM countries ORDER BY name ASC')
  res.json({ countries: rows.rows })
})

bootstrapRouter.get('/currencies', async (_req, res) => {
  const rows = await pool.query('SELECT * FROM currencies ORDER BY id ASC')
  res.json({ currencies: rows.rows })
})

bootstrapRouter.get('/timezones', (_req, res) => {
  res.json({
    time_zones: [
      { key: 'Africa/Johannesburg', value: '(UTC+02:00) Africa/Johannesburg' },
      { key: 'UTC', value: '(UTC+00:00) UTC' },
      { key: 'Europe/London', value: '(UTC+00:00) Europe/London' },
      { key: 'America/New_York', value: '(UTC-05:00) America/New_York' },
      { key: 'America/Los_Angeles', value: '(UTC-08:00) America/Los_Angeles' },
      { key: 'Asia/Kolkata', value: '(UTC+05:30) Asia/Kolkata' },
      { key: 'Australia/Sydney', value: '(UTC+10:00) Australia/Sydney' },
    ],
  })
})

bootstrapRouter.get('/date/formats', (_req, res) => {
  res.json({
    date_formats: [
      { carbon_format_value: 'd M Y', display_date: '12 Dec 2026', moment_format_value: 'DD MMM YYYY' },
      { carbon_format_value: 'Y/m/d', display_date: '2026/12/12', moment_format_value: 'YYYY/MM/DD' },
      { carbon_format_value: 'Y-m-d', display_date: '2026-12-12', moment_format_value: 'YYYY-MM-DD' },
      { carbon_format_value: 'd/m/Y', display_date: '12/12/2026', moment_format_value: 'DD/MM/YYYY' },
      { carbon_format_value: 'm/d/Y', display_date: '12/12/2026', moment_format_value: 'MM/DD/YYYY' },
      { carbon_format_value: 'M d, Y', display_date: 'Dec 12, 2026', moment_format_value: 'MMM DD, YYYY' },
    ],
  })
})

bootstrapRouter.get('/current-company', async (req: AuthRequest, res: Response) => {
  const company = await queryOne(isAssistantKey(req) ? 'SELECT id,name,slug FROM companies WHERE id = $1' : 'SELECT * FROM companies WHERE id = $1', [req.companyId])
  res.json({ company })
})
