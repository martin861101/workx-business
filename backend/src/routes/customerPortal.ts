import { invoiceCheckout } from '../services/paystack'
import { Router, Request, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest, authCustomer, signCustomerToken } from '../middleware/auth'
import { hashPassword, verifyPassword } from '../utils/crypto'
import { dispatchWebhookEvent } from '../services/webhooks'

export const customerPortalRouter = Router()

customerPortalRouter.post('/:companySlug/customer/login', async (req: Request, res: Response) => {
  const { email, password } = req.body || {}
  const company = await queryOne<any>('SELECT * FROM companies WHERE slug = $1', [
    req.params.companySlug,
  ])
  if (!company) {
    res.status(404).json({ message: 'Company not found' })
    return
  }

  const customer = await queryOne<any>(
    `SELECT * FROM customers WHERE company_id = $1 AND LOWER(email) = LOWER($2) AND enable_portal = TRUE`,
    [company.id, String(email || '').trim()]
  )
  if (!customer || !(await verifyPassword(String(password || ''), customer.password))) {
    res.status(401).json({ message: 'Invalid portal credentials.' })
    return
  }

  const token = signCustomerToken(customer.id, company.id)
  res.cookie('cashtrack_customer_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  })
  res.json({
    token,
    customer: { id: customer.id, name: customer.name, email: customer.email },
    company: { id: company.id, name: company.name, slug: company.slug },
  })
})

customerPortalRouter.post('/:companySlug/customer/logout', (_req: Request, res: Response) => {
  res.clearCookie('cashtrack_customer_token')
  res.json({ success: true })
})

customerPortalRouter.get('/:companySlug/customer/bootstrap', authCustomer, async (req: AuthRequest, res: Response) => {
  const company = await queryOne<any>('SELECT id, name, slug FROM companies WHERE id = $1', [
    req.companyId,
  ])
  const customer = await queryOne<any>(
    'SELECT id, name, email, phone, contact_name, company_name, currency_id FROM customers WHERE id = $1',
    [req.customer!.id]
  )
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    customer?.currency_id || 4,
  ])
  res.json({ company, customer, currency })
})

customerPortalRouter.get('/:companySlug/customer/dashboard', authCustomer, async (req: AuthRequest, res: Response) => {
  const cid = req.customer!.id
  const totals=await pool.query(`SELECT row_to_json(cur.*) AS currency,sum(i.due_amount) AS due
    FROM invoices i JOIN currencies cur ON cur.id=i.currency_id
    WHERE i.customer_id=$1 AND i.company_id=$2 AND i.status IN ('SENT','VIEWED','OVERDUE','COMPLETED')
    GROUP BY cur.id ORDER BY cur.code`,[cid,req.companyId])
  const [invStats, payCount, estCount, recentInvoices] = await Promise.all([
    queryOne<any>(
      `SELECT COUNT(*)::int AS invoice_count, COALESCE(SUM(due_amount), 0)::bigint AS total_due
       FROM invoices WHERE customer_id = $1 AND company_id=$2 AND status IN ('SENT','VIEWED','OVERDUE','COMPLETED')`,
      [cid,req.companyId]
    ),
    queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM payments WHERE customer_id = $1 AND company_id=$2 AND reversed_at IS NULL', [cid,req.companyId]),
    queryOne<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM estimates WHERE customer_id=$1 AND company_id=$2 AND status IN ('SENT','VIEWED','ACCEPTED','REJECTED')`, [cid,req.companyId]),
    pool.query(`SELECT i.*,row_to_json(cur.*) AS currency FROM invoices i LEFT JOIN currencies cur ON cur.id=i.currency_id WHERE customer_id = $1 AND company_id=$2 AND status IN ('SENT','VIEWED','OVERDUE','COMPLETED') ORDER BY invoice_date DESC LIMIT 5`, [cid,req.companyId]),
  ])
  res.json({
    balances:totals.rows,total_due:totals.rows.length>1 ? null : invStats?.total_due || 0,
    invoice_count: invStats?.invoice_count || 0,
    payment_count: payCount?.cnt || 0,
    estimate_count: estCount?.cnt || 0,
    recent_invoices: recentInvoices.rows,
  })
})

customerPortalRouter.get('/:companySlug/customer/invoices', authCustomer, async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT i.*, row_to_json(cur.*) AS currency
     FROM invoices i LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, 4)
     WHERE i.customer_id=$1 AND i.company_id=$2 AND i.status IN ('SENT','VIEWED','OVERDUE','COMPLETED') ORDER BY i.invoice_date DESC`,
    [req.customer!.id,req.companyId]
  )
  res.json({data:await Promise.all(rows.rows.map(async inv=>({...inv,...await invoiceCheckout(inv)})))})
})

customerPortalRouter.get('/:companySlug/customer/estimates', authCustomer, async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT e.*, row_to_json(cur.*) AS currency
     FROM estimates e LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, 4)
     WHERE e.customer_id=$1 AND e.company_id=$2 AND e.status IN ('SENT','VIEWED','ACCEPTED','REJECTED') ORDER BY e.estimate_date DESC`,
    [req.customer!.id,req.companyId]
  )
  res.json({ data: rows.rows })
})

customerPortalRouter.post(
  '/:companySlug/customer/estimate/:estimate/status',
  authCustomer,
  async (req: AuthRequest, res: Response) => {
    const id = parseInt(String(req.params.estimate), 10)
    const status = String(req.body?.status || '').toUpperCase()
    if (!['ACCEPTED', 'REJECTED'].includes(status)) {
      res.status(422).json({ message: 'Status must be ACCEPTED or REJECTED.' })
      return
    }
    const updated = await queryOne(
      `UPDATE estimates SET status=$1,updated_at=NOW() WHERE id=$2 AND customer_id=$3 AND company_id=$4
        AND status IN ('SENT','VIEWED') AND (expiry_date IS NULL OR expiry_date>=current_date) RETURNING *`,
      [status,id,req.customer!.id,req.companyId]
    )
    if (!updated) return res.sendStatus(404)
    if (status === 'ACCEPTED' && updated) {
      dispatchWebhookEvent(req.companyId!, 'estimate.accepted', updated)
    }
    res.json({ data: updated })
  }
)

customerPortalRouter.get('/:companySlug/customer/payments', authCustomer, async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT p.*, pm.name AS payment_mode, row_to_json(cur.*) AS currency
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, 4)
     WHERE p.customer_id=$1 AND p.company_id=$2 AND p.reversed_at IS NULL ORDER BY p.payment_date DESC`,
    [req.customer!.id,req.companyId]
  )
  res.json({ data: rows.rows })
})

customerPortalRouter.get('/:companySlug/customer/me', authCustomer, async (req: AuthRequest, res: Response) => {
  const customer = await queryOne(
    'SELECT id, name, email, phone, contact_name, company_name, website FROM customers WHERE id = $1',
    [req.customer!.id]
  )
  const addrs = await pool.query('SELECT * FROM addresses WHERE customer_id = $1', [req.customer!.id])
  res.json({
    customer: {
      ...customer,
      billing: addrs.rows.find((a) => a.type === 'billing') || null,
      shipping: addrs.rows.find((a) => a.type === 'shipping') || null,
    },
  })
})

customerPortalRouter.post('/:companySlug/customer/profile', authCustomer, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const existing = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [req.customer!.id])
  const pw = b.password ? await hashPassword(b.password) : existing.password
  const updated = await queryOne(
    `UPDATE customers SET name=$1, phone=$2, contact_name=$3, password=$4, updated_at=NOW()
     WHERE id=$5 RETURNING id, name, email, phone, contact_name`,
    [b.name ?? existing.name, b.phone ?? existing.phone, b.contact_name ?? existing.contact_name, pw, req.customer!.id]
  )
  res.json({ customer: updated })
})
