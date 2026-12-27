import { isAssistantKey } from '../middleware/assistantScopes'
import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { buildReportHtml, formatMoney } from '../pdf/reports'
import { renderHtmlToPdf } from '../pdf/renderer'
import { colabFetchJson, getCompanyColabConfig } from '../services/colab'

export const reportsRouter = Router()

async function getCompanyAndCurrency(companyId: number) {
  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [companyId])
  const curSet = await queryOne<{ value: string }>(
    `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'currency'`,
    [companyId]
  )
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    parseInt(curSet?.value || '4', 10),
  ])
  return { company, currency }
}

function getDateRange(req: AuthRequest) {
  const now = new Date()
  const yearStart = `${now.getUTCFullYear()}-01-01`
  const today = now.toISOString().slice(0, 10)
  const rawCust = Number(req.query.customer_id)
  const customerId = Number.isSafeInteger(rawCust) && rawCust > 0 ? rawCust : null
  return {
    from: String(req.query.from_date || yearStart),
    to: String(req.query.to_date || today),
    customerId,
  }
}

async function computeReportData(
  type: string,
  companyId: number,
  from: string,
  to: string,
  customerId: number | null
) {
  const { company, currency } = await getCompanyAndCurrency(companyId)

  if (type === 'sales-customers') {
    const params: any[] = [companyId, from, to]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND c.id = $${params.length}`
    }
    const res = await pool.query<any>(
      `SELECT c.id, c.name, COUNT(i.id)::int AS invoice_count,
              COALESCE(SUM(COALESCE(i.base_total, i.total)), 0)::bigint AS total_sales,
              COALESCE(SUM(COALESCE(i.base_due_amount, i.due_amount)), 0)::bigint AS total_due
       FROM customers c
       LEFT JOIN invoices i ON i.customer_id = c.id AND i.invoice_date BETWEEN $2 AND $3
       WHERE c.company_id = $1${custCond}
       GROUP BY c.id, c.name
       HAVING COUNT(i.id) > 0
       ORDER BY total_sales DESC`,
      params
    )
    const grandTotal = res.rows.reduce((s, r) => s + Number(r.total_sales || 0), 0)
    const grandDue = res.rows.reduce((s, r) => s + Number(r.total_due || 0), 0)
    const grandCollected = Math.max(0, grandTotal - grandDue)
    return {
      title: 'Sales by Customer',
      company,
      currency,
      rows: res.rows,
      total: grandTotal,
      columns: ['Customer', 'Invoices', 'Total Sales', 'Collected', 'Balance Due'],
      tableRows: res.rows.map((r) => {
        const sales = Number(r.total_sales || 0)
        const due = Number(r.total_due || 0)
        return [
          r.name,
          r.invoice_count,
          formatMoney(sales, currency),
          formatMoney(Math.max(0, sales - due), currency),
          formatMoney(due, currency),
        ]
      }),
      summaryCards: [
        { label: 'Total Sales', value: formatMoney(grandTotal, currency) },
        { label: 'Collected', value: formatMoney(grandCollected, currency) },
        { label: 'Balance Due', value: formatMoney(grandDue, currency) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'name',
        data: res.rows.slice(0, 10).map((r) => ({
          name: String(r.name || '').slice(0, 18),
          Sales: Math.round(Number(r.total_sales || 0)) / 100,
          Due: Math.round(Number(r.total_due || 0)) / 100,
        })),
        series: [
          { key: 'Sales', label: 'Sales', color: '#6366f1' },
          { key: 'Due', label: 'Due', color: '#f43f5e' },
        ],
      },
    }
  }

  if (type === 'sales-items') {
    const res = await pool.query<any>(
      `SELECT ii.name, SUM(ii.quantity)::numeric(15,2) AS total_quantity,
              COALESCE(SUM(COALESCE(ii.base_total, ii.total)), 0)::bigint AS total_amount
       FROM invoice_items ii
       JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.company_id = $1 AND i.invoice_date BETWEEN $2 AND $3
       GROUP BY ii.name
       ORDER BY total_amount DESC`,
      [companyId, from, to]
    )
    const grandTotal = res.rows.reduce((s, r) => s + Number(r.total_amount || 0), 0)
    return {
      title: 'Sales by Item',
      company,
      currency,
      rows: res.rows,
      total: grandTotal,
      columns: ['Item', 'Quantity Sold', 'Total Amount', 'Share'],
      tableRows: res.rows.map((r) => {
        const amt = Number(r.total_amount || 0)
        const pct = grandTotal > 0 ? Math.round((amt / grandTotal) * 100) : 0
        return [r.name, r.total_quantity, formatMoney(amt, currency), `${pct}%`]
      }),
      summaryCards: [
        { label: 'Total Item Sales', value: formatMoney(grandTotal, currency) },
        { label: 'Distinct Items', value: String(res.rows.length) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'name',
        data: res.rows.slice(0, 10).map((r) => ({
          name: String(r.name || '').slice(0, 18),
          Amount: Math.round(Number(r.total_amount || 0)) / 100,
        })),
        series: [{ key: 'Amount', label: 'Sales', color: '#6366f1' }],
      },
    }
  }

  if (type === 'expenses') {
    const res = await pool.query<any>(
      `SELECT ec.name AS category, COUNT(e.id)::int AS count,
              COALESCE(SUM(COALESCE(e.base_amount, e.amount)), 0)::bigint AS total_amount
       FROM expense_categories ec
       LEFT JOIN expenses e ON e.expense_category_id = ec.id AND e.expense_date BETWEEN $2 AND $3
       WHERE ec.company_id = $1
       GROUP BY ec.id, ec.name
       ORDER BY total_amount DESC`,
      [companyId, from, to]
    )
    const grandTotal = res.rows.reduce((s, r) => s + Number(r.total_amount || 0), 0)
    const totalEntries = res.rows.reduce((s, r) => s + Number(r.count || 0), 0)
    return {
      title: 'Expenses Report',
      company,
      currency,
      rows: res.rows,
      total: grandTotal,
      columns: ['Category', 'Entries', 'Total Expenses', 'Share'],
      tableRows: res.rows.map((r) => {
        const amt = Number(r.total_amount || 0)
        const pct = grandTotal > 0 ? Math.round((amt / grandTotal) * 100) : 0
        return [r.category, r.count, formatMoney(amt, currency), `${pct}%`]
      }),
      summaryCards: [
        { label: 'Total Expenses', value: formatMoney(grandTotal, currency) },
        { label: 'Total Entries', value: String(totalEntries) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'category',
        data: res.rows
          .filter((r) => Number(r.total_amount || 0) > 0)
          .slice(0, 10)
          .map((r) => ({
            category: String(r.category || '').slice(0, 18),
            Expenses: Math.round(Number(r.total_amount || 0)) / 100,
          })),
        series: [{ key: 'Expenses', label: 'Expenses', color: '#f43f5e' }],
      },
    }
  }

  if (type === 'tax-summary') {
    const res = await pool.query<any>(
      `SELECT t.name, t.percent, COALESCE(SUM(COALESCE(t.base_amount, t.amount)), 0)::bigint AS total_tax
       FROM taxes t
       JOIN invoices i ON i.id = t.invoice_id
       WHERE i.company_id = $1 AND i.invoice_date BETWEEN $2 AND $3
       GROUP BY t.name, t.percent
       ORDER BY total_tax DESC`,
      [companyId, from, to]
    )
    const grandTotal = res.rows.reduce((s, r) => s + Number(r.total_tax || 0), 0)
    return {
      title: 'Tax Summary Report',
      company,
      currency,
      rows: res.rows,
      total: grandTotal,
      columns: ['Tax Name', 'Rate (%)', 'Total Tax Collected'],
      tableRows: res.rows.map((r) => [
        r.name,
        `${r.percent}%`,
        formatMoney(r.total_tax, currency),
      ]),
      summaryCards: [{ label: 'Total Tax', value: formatMoney(grandTotal, currency) }],
    }
  }

  if (type === 'ar-aging') {
    const params: any[] = [companyId]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND c.id = $${params.length}`
    }
    const res = await pool.query<any>(
      `SELECT c.id, c.name,
              COUNT(i.id)::int AS open_invoices,
              COALESCE(SUM(CASE WHEN i.due_date IS NULL OR i.due_date >= CURRENT_DATE THEN COALESCE(i.base_due_amount, i.due_amount) ELSE 0 END), 0)::bigint AS current_due,
              COALESCE(SUM(CASE WHEN i.due_date < CURRENT_DATE AND (CURRENT_DATE - i.due_date) BETWEEN 1 AND 30 THEN COALESCE(i.base_due_amount, i.due_amount) ELSE 0 END), 0)::bigint AS d1_30,
              COALESCE(SUM(CASE WHEN (CURRENT_DATE - i.due_date) BETWEEN 31 AND 60 THEN COALESCE(i.base_due_amount, i.due_amount) ELSE 0 END), 0)::bigint AS d31_60,
              COALESCE(SUM(CASE WHEN (CURRENT_DATE - i.due_date) BETWEEN 61 AND 90 THEN COALESCE(i.base_due_amount, i.due_amount) ELSE 0 END), 0)::bigint AS d61_90,
              COALESCE(SUM(CASE WHEN (CURRENT_DATE - i.due_date) > 90 THEN COALESCE(i.base_due_amount, i.due_amount) ELSE 0 END), 0)::bigint AS d90_plus,
              COALESCE(SUM(COALESCE(i.base_due_amount, i.due_amount)), 0)::bigint AS total_due
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.customer_id
       WHERE i.company_id = $1 AND COALESCE(i.base_due_amount, i.due_amount) > 0${custCond}
       GROUP BY c.id, c.name
       ORDER BY total_due DESC`,
      params
    )
    const totals = res.rows.reduce(
      (acc, r) => ({
        current: acc.current + Number(r.current_due || 0),
        d1_30: acc.d1_30 + Number(r.d1_30 || 0),
        d31_60: acc.d31_60 + Number(r.d31_60 || 0),
        d61_90: acc.d61_90 + Number(r.d61_90 || 0),
        d90_plus: acc.d90_plus + Number(r.d90_plus || 0),
        total: acc.total + Number(r.total_due || 0),
      }),
      { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 }
    )
    const overdueTotal = totals.d1_30 + totals.d31_60 + totals.d61_90 + totals.d90_plus
    return {
      title: 'Accounts Receivable Aging',
      company,
      currency,
      rows: res.rows,
      columns: ['Customer', 'Open', 'Current', '1–30d', '31–60d', '61–90d', '90+d', 'Total Due'],
      tableRows: res.rows.map((r) => [
        r.name || 'Unassigned',
        r.open_invoices,
        formatMoney(r.current_due, currency),
        formatMoney(r.d1_30, currency),
        formatMoney(r.d31_60, currency),
        formatMoney(r.d61_90, currency),
        formatMoney(r.d90_plus, currency),
        formatMoney(r.total_due, currency),
      ]),
      summaryCards: [
        { label: 'Total Outstanding', value: formatMoney(totals.total, currency) },
        { label: 'Current (Not Due)', value: formatMoney(totals.current, currency) },
        { label: 'Total Overdue', value: formatMoney(overdueTotal, currency) },
        { label: '90+ Days Overdue', value: formatMoney(totals.d90_plus, currency) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'bucket',
        data: [
          { bucket: 'Current', Amount: totals.current / 100 },
          { bucket: '1–30d', Amount: totals.d1_30 / 100 },
          { bucket: '31–60d', Amount: totals.d31_60 / 100 },
          { bucket: '61–90d', Amount: totals.d61_90 / 100 },
          { bucket: '90+d', Amount: totals.d90_plus / 100 },
        ],
        series: [{ key: 'Amount', label: 'Receivables', color: '#f59e0b' }],
      },
    }
  }

  if (type === 'payments') {
    const params: any[] = [companyId, from, to]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND p.customer_id = $${params.length}`
    }
    const [byMethod, byMonth] = await Promise.all([
      pool.query<any>(
        `SELECT COALESCE(pm.name, 'Unspecified') AS method,
                COUNT(p.id)::int AS count,
                COALESCE(SUM(COALESCE(p.base_amount, p.amount)), 0)::bigint AS total_amount,
                COALESCE(SUM(COALESCE(p.fees, 0)), 0)::bigint AS total_fees
         FROM payments p
         LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
         WHERE p.company_id = $1 AND p.reversed_at IS NULL AND p.payment_date BETWEEN $2 AND $3${custCond}
         GROUP BY pm.name
         ORDER BY total_amount DESC`,
        params
      ),
      pool.query<any>(
        `SELECT to_char(date_trunc('month', p.payment_date), 'YYYY-MM') AS month,
                COALESCE(SUM(COALESCE(p.base_amount, p.amount)), 0)::bigint AS total_amount
         FROM payments p
         WHERE p.company_id = $1 AND p.reversed_at IS NULL AND p.payment_date BETWEEN $2 AND $3${custCond}
         GROUP BY 1
         ORDER BY 1 ASC`,
        params
      ),
    ])
    const grandTotal = byMethod.rows.reduce((s, r) => s + Number(r.total_amount || 0), 0)
    const countTotal = byMethod.rows.reduce((s, r) => s + Number(r.count || 0), 0)
    const avgPayment = countTotal > 0 ? Math.round(grandTotal / countTotal) : 0
    return {
      title: 'Payments & Collections Report',
      company,
      currency,
      rows: byMethod.rows,
      columns: ['Payment Method', 'Transactions', 'Total Collected', 'Share', 'Avg Payment'],
      tableRows: byMethod.rows.map((r) => {
        const amt = Number(r.total_amount || 0)
        const cnt = Number(r.count || 0)
        const pct = grandTotal > 0 ? Math.round((amt / grandTotal) * 100) : 0
        return [
          r.method,
          cnt,
          formatMoney(amt, currency),
          `${pct}%`,
          formatMoney(cnt > 0 ? Math.round(amt / cnt) : 0, currency),
        ]
      }),
      summaryCards: [
        { label: 'Total Collected', value: formatMoney(grandTotal, currency) },
        { label: 'Payments Received', value: String(countTotal) },
        { label: 'Average Payment', value: formatMoney(avgPayment, currency) },
      ],
      chart: {
        kind: 'area',
        xKey: 'month',
        data: byMonth.rows.map((r) => ({
          month: r.month,
          Collected: Math.round(Number(r.total_amount || 0)) / 100,
        })),
        series: [{ key: 'Collected', label: 'Collected', color: '#10b981' }],
      },
    }
  }

  if (type === 'estimates-conversion') {
    const params: any[] = [companyId, from, to]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND e.customer_id = $${params.length}`
    }
    const res = await pool.query<any>(
      `SELECT UPPER(COALESCE(e.status, 'DRAFT')) AS status,
              COUNT(e.id)::int AS count,
              COALESCE(SUM(COALESCE(e.base_total, e.total)), 0)::bigint AS total_value
       FROM estimates e
       WHERE e.company_id = $1 AND e.estimate_date BETWEEN $2 AND $3${custCond}
       GROUP BY 1
       ORDER BY count DESC`,
      params
    )
    const totalCount = res.rows.reduce((s, r) => s + Number(r.count || 0), 0)
    const totalValue = res.rows.reduce((s, r) => s + Number(r.total_value || 0), 0)
    const acceptedRow = res.rows.find((r) => r.status === 'ACCEPTED')
    const acceptedCount = Number(acceptedRow?.count || 0)
    const acceptedValue = Number(acceptedRow?.total_value || 0)
    const winRate = totalCount > 0 ? Math.round((acceptedCount / totalCount) * 100) : 0
    return {
      title: 'Estimates & Conversion Funnel',
      company,
      currency,
      rows: res.rows,
      columns: ['Estimate Status', 'Count', 'Quoted Value', 'Share of Quotes'],
      tableRows: res.rows.map((r) => {
        const cnt = Number(r.count || 0)
        const pct = totalCount > 0 ? Math.round((cnt / totalCount) * 100) : 0
        return [r.status, cnt, formatMoney(r.total_value, currency), `${pct}%`]
      }),
      summaryCards: [
        { label: 'Total Quoted', value: formatMoney(totalValue, currency) },
        { label: 'Accepted Value', value: formatMoney(acceptedValue, currency) },
        { label: 'Win / Conversion Rate', value: `${winRate}% (${acceptedCount}/${totalCount})` },
      ],
      chart: {
        kind: 'bar',
        xKey: 'status',
        data: res.rows.map((r) => ({
          status: r.status,
          Value: Math.round(Number(r.total_value || 0)) / 100,
        })),
        series: [{ key: 'Value', label: 'Quoted Value', color: '#8b5cf6' }],
      },
    }
  }

  if (type === 'customer-360') {
    const params: any[] = [companyId, from, to]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND c.id = $${params.length}`
    }
    const res = await pool.query<any>(
      `SELECT c.id, c.name,
              COALESCE((SELECT SUM(COALESCE(e.base_total, e.total)) FROM estimates e WHERE e.customer_id = c.id AND e.company_id = $1 AND e.estimate_date BETWEEN $2 AND $3), 0)::bigint AS quoted,
              COALESCE((SELECT SUM(COALESCE(i.base_total, i.total)) FROM invoices i WHERE i.customer_id = c.id AND i.company_id = $1 AND i.invoice_date BETWEEN $2 AND $3), 0)::bigint AS invoiced,
              COALESCE((SELECT SUM(COALESCE(p.base_amount, p.amount)) FROM payments p WHERE p.customer_id = c.id AND p.company_id = $1 AND p.reversed_at IS NULL AND p.payment_date BETWEEN $2 AND $3), 0)::bigint AS paid,
              COALESCE((SELECT SUM(COALESCE(i.base_due_amount, i.due_amount)) FROM invoices i WHERE i.customer_id = c.id AND i.company_id = $1), 0)::bigint AS due,
              (SELECT COUNT(DISTINCT i.colab_project_slug)::int FROM invoices i WHERE i.customer_id = c.id AND i.company_id = $1 AND i.colab_project_slug IS NOT NULL) AS linked_projects,
              (SELECT COUNT(*)::int FROM zoom_meetings zm WHERE zm.customer_id = c.id AND zm.company_id = $1 AND COALESCE(zm.start_time::date, zm.created_at::date) BETWEEN $2::date AND $3::date) AS meetings
       FROM customers c
       WHERE c.company_id = $1${custCond}
       ORDER BY invoiced DESC, quoted DESC, c.name ASC`,
      params
    )
    const activeRows = res.rows.filter(
      (r) =>
        Number(r.quoted) > 0 ||
        Number(r.invoiced) > 0 ||
        Number(r.paid) > 0 ||
        Number(r.due) > 0 ||
        Number(r.meetings) > 0
    )
    const sumInvoiced = activeRows.reduce((s, r) => s + Number(r.invoiced || 0), 0)
    const sumPaid = activeRows.reduce((s, r) => s + Number(r.paid || 0), 0)
    const sumMeetings = activeRows.reduce((s, r) => s + Number(r.meetings || 0), 0)
    return {
      title: 'Customer 360 Overview',
      company,
      currency,
      rows: activeRows,
      columns: ['Customer', 'Quoted', 'Invoiced', 'Paid', 'Outstanding', 'Meetings'],
      tableRows: activeRows.map((r) => [
        r.name,
        formatMoney(r.quoted, currency),
        formatMoney(r.invoiced, currency),
        formatMoney(r.paid, currency),
        formatMoney(r.due, currency),
        r.meetings,
      ]),
      summaryCards: [
        { label: 'Active Customers', value: String(activeRows.length) },
        { label: 'Total Invoiced', value: formatMoney(sumInvoiced, currency) },
        { label: 'Total Collected', value: formatMoney(sumPaid, currency) },
        { label: 'Client Meetings', value: String(sumMeetings) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'name',
        data: activeRows.slice(0, 10).map((r) => ({
          name: String(r.name || '').slice(0, 16),
          Invoiced: Number(r.invoiced || 0) / 100,
          Paid: Number(r.paid || 0) / 100,
        })),
        series: [
          { key: 'Invoiced', label: 'Invoiced', color: '#6366f1' },
          { key: 'Paid', label: 'Paid', color: '#10b981' },
        ],
      },
    }
  }

  if (type === 'projects-progress') {
    const cfg = await getCompanyColabConfig(companyId)
    let colabProjects: any[] = []
    if (cfg) {
      try {
        const up = await colabFetchJson<{ projects: any[] }>(cfg, '/projects', { timeoutMs: 5000 })
        colabProjects = up.projects || []
      } catch {}
    }

    const [invRes, estRes, payRes, meetRes] = await Promise.all([
      pool.query<any>(
        `SELECT i.colab_project_slug AS slug,
                COALESCE(SUM(COALESCE(i.base_total, i.total)), 0)::bigint AS invoiced,
                COALESCE(SUM(COALESCE(i.base_due_amount, i.due_amount)), 0)::bigint AS due
         FROM invoices i
         WHERE i.company_id = $1 AND i.colab_project_slug IS NOT NULL
         GROUP BY i.colab_project_slug`,
        [companyId]
      ),
      pool.query<any>(
        `SELECT e.colab_project_slug AS slug,
                COALESCE(SUM(COALESCE(e.base_total, e.total)), 0)::bigint AS quoted
         FROM estimates e
         WHERE e.company_id = $1 AND e.colab_project_slug IS NOT NULL
         GROUP BY e.colab_project_slug`,
        [companyId]
      ),
      pool.query<any>(
        `SELECT i.colab_project_slug AS slug,
                COALESCE(SUM(COALESCE(p.base_amount, p.amount)), 0)::bigint AS paid
         FROM payments p
         JOIN invoices i ON i.id = p.invoice_id
         WHERE p.company_id = $1 AND p.reversed_at IS NULL AND i.colab_project_slug IS NOT NULL
         GROUP BY i.colab_project_slug`,
        [companyId]
      ),
      pool.query<any>(
        `SELECT colab_project_slug AS slug, COUNT(*)::int AS cnt
         FROM zoom_meetings
         WHERE company_id = $1 AND colab_project_slug IS NOT NULL
         GROUP BY colab_project_slug`,
        [companyId]
      ).catch(() => ({ rows: [] })),
    ])

    const invMap = new Map(invRes.rows.map((r) => [r.slug, r]))
    const estMap = new Map(estRes.rows.map((r) => [r.slug, r]))
    const payMap = new Map(payRes.rows.map((r) => [r.slug, r]))
    const meetMap = new Map(meetRes.rows.map((r: any) => [r.slug, Number(r.cnt || 0)]))

    const rows = colabProjects.map((p) => {
      const totalTasks = Number(p.stats?.totalTasks || 0)
      const doneTasks = Number(p.stats?.doneTasks || 0)
      const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0
      const inv = invMap.get(p.slug)
      const est = estMap.get(p.slug)
      const pay = payMap.get(p.slug)
      return {
        slug: p.slug,
        name: p.name,
        client: p.businessName || '—',
        status: p.status || 'active',
        doneTasks,
        totalTasks,
        pct,
        clients: Number(p.stats?.clientCount || 0),
        meetings: meetMap.get(p.slug) || 0,
        quoted: Number(est?.quoted || 0),
        invoiced: Number(inv?.invoiced || 0),
        paid: Number(pay?.paid || 0),
        due: Number(inv?.due || 0),
      }
    })

    const totalTasksAll = rows.reduce((s, r) => s + r.totalTasks, 0)
    const doneTasksAll = rows.reduce((s, r) => s + r.doneTasks, 0)
    const overallPct = totalTasksAll > 0 ? Math.round((doneTasksAll / totalTasksAll) * 100) : 0
    const totalLinkedInvoiced = rows.reduce((s, r) => s + r.invoiced, 0)

    return {
      title: 'Colab Projects & Delivery Report',
      company,
      currency,
      rows,
      columns: ['Project', 'Client', 'Status', 'Milestones', 'Progress', 'Meetings', 'Invoiced', 'Balance Due'],
      tableRows: rows.map((r) => [
        r.name,
        r.client,
        r.status,
        `${r.doneTasks}/${r.totalTasks}`,
        `${r.pct}%`,
        r.meetings,
        formatMoney(r.invoiced, currency),
        formatMoney(r.due, currency),
      ]),
      summaryCards: [
        { label: 'Total Projects', value: String(rows.length) },
        { label: 'Overall Completion', value: `${overallPct}% (${doneTasksAll}/${totalTasksAll})` },
        { label: 'Project Billing (Base)', value: formatMoney(totalLinkedInvoiced, currency) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'name',
        data: rows.slice(0, 10).map((r) => ({
          name: String(r.name || '').slice(0, 16),
          Progress: r.pct,
        })),
        series: [{ key: 'Progress', label: 'Completion %', color: '#10b981' }],
      },
    }
  }

  if (type === 'meetings-activity') {
    const params: any[] = [companyId, from, to]
    let custCond = ''
    if (customerId) {
      params.push(customerId)
      custCond = ` AND zm.customer_id = $${params.length}`
    }
    const [meetingsRes, hubRes] = await Promise.all([
      pool.query<any>(
        `SELECT zm.id, zm.topic, zm.start_time, zm.duration, zm.is_past,
                zm.has_recording, zm.has_transcript, zm.has_ai_summary,
                zm.colab_project_name, c.name AS customer_name
         FROM zoom_meetings zm
         LEFT JOIN customers c ON c.id = zm.customer_id
         WHERE zm.company_id = $1
           AND COALESCE(zm.start_time::date, zm.created_at::date) BETWEEN $2::date AND $3::date${custCond}
         ORDER BY zm.start_time DESC NULLS LAST
         LIMIT 200`,
        params
      ).catch(() => ({ rows: [] })),
      pool.query<any>(
        `SELECT COUNT(*)::int AS cnt FROM zoom_hub_items WHERE company_id = $1`,
        [companyId]
      ).catch(() => ({ rows: [{ cnt: 0 }] })),
    ])

    const rows = meetingsRes.rows
    const totalMinutes = rows.reduce((s: number, r: any) => s + Number(r.duration || 0), 0)
    const recordingsCount = rows.filter((r: any) => r.has_recording).length
    const summariesCount = rows.filter((r: any) => r.has_ai_summary || r.has_transcript).length
    const hubCount = Number(hubRes.rows[0]?.cnt || 0)

    const byMonth = new Map<string, number>()
    for (const r of rows) {
      const m = r.start_time ? new Date(r.start_time).toISOString().slice(0, 7) : 'Unscheduled'
      byMonth.set(m, (byMonth.get(m) || 0) + 1)
    }

    return {
      title: 'Meetings & Zoom Hub Activity',
      company,
      currency,
      rows,
      columns: ['Meeting Topic', 'Date', 'Duration', 'Customer', 'Project', 'Assets'],
      tableRows: rows.map((r: any) => {
        const assets = [
          r.has_recording ? 'Recording' : '',
          r.has_transcript ? 'Transcript' : '',
          r.has_ai_summary ? 'AI Summary' : '',
        ].filter(Boolean)
        return [
          r.topic || 'Zoom Meeting',
          r.start_time ? new Date(r.start_time).toISOString().slice(0, 10) : '—',
          r.duration ? `${r.duration} min` : '—',
          r.customer_name || '—',
          r.colab_project_name || '—',
          assets.length ? assets.join(', ') : 'Scheduled',
        ]
      }),
      summaryCards: [
        { label: 'Total Meetings', value: String(rows.length) },
        { label: 'Total Duration', value: `${Math.round(totalMinutes / 60 * 10) / 10} hrs` },
        { label: 'Recordings / AI Notes', value: `${recordingsCount} / ${summariesCount}` },
        { label: 'Zoom Hub Assets', value: String(hubCount) },
      ],
      chart: {
        kind: 'bar',
        xKey: 'month',
        data: [...byMonth.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, count]) => ({ month, Meetings: count })),
        series: [{ key: 'Meetings', label: 'Meetings', color: '#0ea5e9' }],
      },
    }
  }

  // profit-loss (enhanced with monthly breakdown + margin)
  const [salesR, receiptsR, expensesR, monthlyRes] = await Promise.all([
    queryOne<{ s: number }>(
      `SELECT COALESCE(SUM(COALESCE(base_total, total)), 0)::bigint AS s FROM invoices WHERE company_id = $1 AND invoice_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    ),
    queryOne<{ s: number }>(
      `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS s FROM payments WHERE reversed_at IS NULL AND company_id = $1 AND payment_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    ),
    queryOne<{ s: number }>(
      `SELECT COALESCE(SUM(COALESCE(base_amount, amount)), 0)::bigint AS s FROM expenses WHERE company_id = $1 AND expense_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    ),
    pool.query<any>(
      `WITH months AS (
         SELECT to_char(gs, 'YYYY-MM') AS month
         FROM generate_series(date_trunc('month', $2::date), date_trunc('month', $3::date), interval '1 month') gs
       )
       SELECT m.month,
              COALESCE((SELECT SUM(COALESCE(base_total, total)) FROM invoices WHERE company_id = $1 AND to_char(invoice_date, 'YYYY-MM') = m.month AND invoice_date BETWEEN $2 AND $3), 0)::bigint AS sales,
              COALESCE((SELECT SUM(COALESCE(base_amount, amount)) FROM payments WHERE company_id = $1 AND reversed_at IS NULL AND to_char(payment_date, 'YYYY-MM') = m.month AND payment_date BETWEEN $2 AND $3), 0)::bigint AS receipts,
              COALESCE((SELECT SUM(COALESCE(base_amount, amount)) FROM expenses WHERE company_id = $1 AND to_char(expense_date, 'YYYY-MM') = m.month AND expense_date BETWEEN $2 AND $3), 0)::bigint AS expenses
       FROM months m
       ORDER BY m.month ASC`,
      [companyId, from, to]
    ),
  ])
  const sales = Number(salesR?.s || 0)
  const receipts = Number(receiptsR?.s || 0)
  const expenses = Number(expensesR?.s || 0)
  const netProfit = receipts - expenses
  const marginPct = receipts > 0 ? Math.round((netProfit / receipts) * 100) : 0

  return {
    title: 'Profit & Loss Report',
    company,
    currency,
    sales,
    receipts,
    expenses,
    net_profit: netProfit,
    rows: monthlyRes.rows,
    columns: ['Month', 'Invoiced Sales', 'Collected Receipts', 'Expenses', 'Net Income'],
    tableRows: [
      ...monthlyRes.rows.map((r) => {
        const net = Number(r.receipts || 0) - Number(r.expenses || 0)
        return [
          r.month,
          formatMoney(r.sales, currency),
          formatMoney(r.receipts, currency),
          formatMoney(r.expenses, currency),
          formatMoney(net, currency),
        ]
      }),
      [
        'TOTAL',
        formatMoney(sales, currency),
        formatMoney(receipts, currency),
        formatMoney(expenses, currency),
        formatMoney(netProfit, currency),
      ],
    ],
    summaryCards: [
      { label: 'Invoiced Sales', value: formatMoney(sales, currency) },
      { label: 'Receipts', value: formatMoney(receipts, currency) },
      { label: 'Expenses', value: formatMoney(expenses, currency) },
      { label: 'Net Income', value: `${formatMoney(netProfit, currency)} (${marginPct}%)` },
    ],
    chart: {
      kind: 'area',
      xKey: 'month',
      data: monthlyRes.rows.map((r) => ({
        month: r.month,
        Receipts: Number(r.receipts || 0) / 100,
        Expenses: Number(r.expenses || 0) / 100,
        Net: (Number(r.receipts || 0) - Number(r.expenses || 0)) / 100,
      })),
      series: [
        { key: 'Receipts', label: 'Receipts', color: '#10b981' },
        { key: 'Expenses', label: 'Expenses', color: '#f43f5e' },
        { key: 'Net', label: 'Net Income', color: '#6366f1' },
      ],
    },
  }
}

for (const [endpoint, type] of [
  ['sales/customers', 'sales-customers'],
  ['sales/items', 'sales-items'],
  ['expenses', 'expenses'],
  ['tax-summary', 'tax-summary'],
  ['profit-loss', 'profit-loss'],
  ['ar-aging', 'ar-aging'],
  ['payments', 'payments'],
  ['estimates-conversion', 'estimates-conversion'],
  ['customer-360', 'customer-360'],
  ['projects-progress', 'projects-progress'],
  ['meetings-activity', 'meetings-activity'],
] as const) {
  reportsRouter.get(`/reports/${endpoint}`, async (req: AuthRequest, res: Response) => {
    try {
      const { from, to, customerId } = getDateRange(req)
      const data = await computeReportData(type, req.companyId!, from, to, customerId)
      if (req.query.format === 'pdf') {
        const html = await buildReportHtml({
          companyId: req.companyId!,
          companyName: data.company?.name || 'workx',
          title: data.title,
          dateRangeLabel: `${from} to ${to}`,
          columns: data.columns,
          rows: data.tableRows,
          summaryCards: data.summaryCards,
        })
        const pdf = await renderHtmlToPdf(html)
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Disposition', `inline; filename="${type}-${from}-${to}.pdf"`)
        res.send(pdf)
        return
      }
      if (req.query.format === 'csv') {
        const csv = [data.columns, ...data.tableRows]
          .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
          .join('\n')
        res.setHeader('Content-Type', 'text/csv')
        res.setHeader('Content-Disposition', `attachment; filename="${type}-${from}-${to}.csv"`)
        res.send(csv)
        return
      }
      res.json({ from, to, ...data, ...(isAssistantKey(req) ? {company: data.company ? {id:data.company.id,name:data.company.name,slug:data.company.slug} : null} : {}) })
    } catch (err) {
      console.error(`[Reports] ${type} error:`, err)
      res.status(500).json({ message: 'Failed to generate report.' })
    }
  })
}
