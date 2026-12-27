import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { hashPassword } from '../utils/crypto'
import { getCustomFieldValues, saveCustomFieldValues } from '../utils/customFields'
import { dispatchWebhookEvent } from '../services/webhooks'

export const customersRouter = Router()
function publicCustomer({ password, remember_token, ...customer }: any) { return customer }

customersRouter.get('/customers', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const search = String(req.query.search || '').trim()
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10))
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10)))
    const offset = (page - 1) * limit

    const params: any[] = [companyId]
    let where = 'c.company_id = $1'
    if (search) {
      params.push(`%${search}%`)
      where += ` AND (c.name ILIKE $${params.length} OR c.contact_name ILIKE $${params.length} OR c.email ILIKE $${params.length})`
    }

    const totalR = await queryOne<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM customers c WHERE ${where}`,
      params
    )

    params.push(limit, offset)
    const rowsRes = await pool.query(
      `SELECT c.*,
              cur.symbol AS currency_symbol, cur.code AS currency_code,
              COALESCE((SELECT SUM(due_amount) FROM invoices i WHERE i.customer_id = c.id), 0)::bigint AS due_amount
       FROM customers c
       LEFT JOIN currencies cur ON cur.id = c.currency_id
       WHERE ${where}
       ORDER BY c.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    )

    res.json({
      data: rowsRes.rows.map(publicCustomer),
      meta: { total: totalR?.cnt || 0, current_page: page, per_page: limit },
    })
  } catch (err) {
    console.error('[Customers] List error:', err)
    res.status(500).json({ message: 'Failed to load customers.' })
  }
})

customersRouter.get('/customers/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const customer = await queryOne<any>(
    `SELECT c.*, row_to_json(cur.*) AS currency
     FROM customers c
     LEFT JOIN currencies cur ON cur.id = c.currency_id
     WHERE c.id = $1 AND c.company_id = $2`,
    [id, req.companyId]
  )
  if (!customer) {
    res.status(404).json({ message: 'Customer not found' })
    return
  }

  const addrs = await pool.query('SELECT * FROM addresses WHERE customer_id = $1', [id])
  const billing = addrs.rows.find((a) => a.type === 'billing') || null
  const shipping = addrs.rows.find((a) => a.type === 'shipping') || null
  const fields = await getCustomFieldValues('Crater\\Models\\Customer', id, req.companyId!)

  res.json({
    data: {
      ...publicCustomer(customer),
      billing,
      shipping,
      fields,
    },
  })
})

customersRouter.get('/customers/:id/stats', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const [invStats, payStats, expStats] = await Promise.all([
    queryOne<any>(
      `SELECT COUNT(*)::int AS invoice_count,
              COALESCE(SUM(total), 0)::bigint AS total_invoiced,
              COALESCE(SUM(due_amount), 0)::bigint AS total_due
       FROM invoices WHERE customer_id = $1 AND company_id = $2`,
      [id, req.companyId]
    ),
    queryOne<any>(
      `SELECT COUNT(*)::int AS payment_count,
              COALESCE(SUM(amount), 0)::bigint AS total_paid
       FROM payments WHERE reversed_at IS NULL AND customer_id = $1 AND company_id = $2`,
      [id, req.companyId]
    ),
    queryOne<any>(
      `SELECT COALESCE(SUM(amount), 0)::bigint AS total_expenses
       FROM expenses WHERE customer_id = $1 AND company_id = $2`,
      [id, req.companyId]
    ),
  ])

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const year = new Date().getUTCFullYear()
  const invoiceTotals: number[] = []
  const paymentTotals: number[] = []
  for (let m = 0; m < 12; m++) {
    const s = new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10)
    const e = new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10)
    const [ir, pr] = await Promise.all([
      queryOne<{ s: number }>(
        'SELECT COALESCE(SUM(total),0)::bigint AS s FROM invoices WHERE customer_id=$1 AND company_id=$2 AND invoice_date BETWEEN $3 AND $4',
        [id, req.companyId, s, e]
      ),
      queryOne<{ s: number }>(
        'SELECT COALESCE(SUM(amount),0)::bigint AS s FROM payments WHERE reversed_at IS NULL AND customer_id=$1 AND company_id=$2 AND payment_date BETWEEN $3 AND $4',
        [id, req.companyId, s, e]
      ),
    ])
    invoiceTotals.push(ir?.s || 0)
    paymentTotals.push(pr?.s || 0)
  }

  res.json({
    ...invStats,
    ...payStats,
    ...expStats,
    chartData: { months, invoiceTotals, paymentTotals },
  })
})

customersRouter.post('/customers', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    if (!b.name) {
      res.status(422).json({ message: 'Customer name is required.' })
      return
    }
    const companyId = req.companyId!
    const passwordHash = b.password ? await hashPassword(b.password) : null
    const additionalRecipients = Array.isArray(b.additional_email_recipients)
      ? b.additional_email_recipients.filter(Boolean)
      : []

    const customerId = await withTransaction(async (client) => {
      const insert = await client.query<{ id: number }>(
        `INSERT INTO customers (
          prefix, name, email, phone, password, contact_name, company_name, website,
          enable_portal, currency_id, company_id, creator_id, additional_email_recipients, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,NOW(),NOW()) RETURNING id`,
        [
          b.prefix || null,
          b.name,
          b.email || null,
          b.phone || null,
          passwordHash,
          b.contact_name || null,
          b.company_name || null,
          b.website || null,
          Boolean(b.enable_portal),
          b.currency_id || 4,
          companyId,
          req.user!.id,
          JSON.stringify(additionalRecipients),
        ]
      )
      const cid = insert.rows[0].id

      for (const addrType of ['billing', 'shipping'] as const) {
        const addr = b[addrType]
        if (addr && Object.values(addr).some(Boolean)) {
          await client.query(
            `INSERT INTO addresses (name, address_street_1, address_street_2, city, state, country_id, zip, phone, fax, type, company_id, customer_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())`,
            [
              addr.name || b.name,
              addr.address_street_1 || null,
              addr.address_street_2 || null,
              addr.city || null,
              addr.state || null,
              addr.country_id || null,
              addr.zip || null,
              addr.phone || null,
              addr.fax || null,
              addrType,
              companyId,
              cid,
            ]
          )
        }
      }
      return cid
    })

    await saveCustomFieldValues('Crater\\Models\\Customer', customerId, companyId, b.customFields)
    const created = await queryOne('SELECT * FROM customers WHERE id = $1', [customerId])
    dispatchWebhookEvent(companyId, 'customer.created', publicCustomer(created))
    res.status(201).json({ data: publicCustomer(created) })
  } catch (err) {
    console.error('[Customers] Create error:', err)
    res.status(500).json({ message: 'Failed to create customer.' })
  }
})

customersRouter.put('/customers/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const companyId = req.companyId!
    const existing = await queryOne<any>(
      'SELECT * FROM customers WHERE id = $1 AND company_id = $2',
      [id, companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Customer not found' })
      return
    }
    const b = req.body || {}
    const passwordHash = b.password ? await hashPassword(b.password) : existing.password
    const additionalRecipients = Array.isArray(b.additional_email_recipients)
      ? b.additional_email_recipients.filter(Boolean)
      : existing.additional_email_recipients || []

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE customers SET
          prefix=$1, name=$2, email=$3, phone=$4, password=$5, contact_name=$6,
          company_name=$7, website=$8, enable_portal=$9, currency_id=$10,
          additional_email_recipients=$11::jsonb, updated_at=NOW()
         WHERE id=$12 AND company_id=$13`,
        [
          b.prefix ?? existing.prefix,
          b.name ?? existing.name,
          b.email ?? existing.email,
          b.phone ?? existing.phone,
          passwordHash,
          b.contact_name ?? existing.contact_name,
          b.company_name ?? existing.company_name,
          b.website ?? existing.website,
          b.enable_portal !== undefined ? Boolean(b.enable_portal) : existing.enable_portal,
          b.currency_id ?? existing.currency_id,
          JSON.stringify(additionalRecipients),
          id,
          companyId,
        ]
      )

      for (const addrType of ['billing', 'shipping'] as const) {
        if (b[addrType] !== undefined) {
          const addr = b[addrType] || {}
          await client.query('DELETE FROM addresses WHERE customer_id = $1 AND type = $2', [
            id,
            addrType,
          ])
          if (Object.values(addr).some(Boolean)) {
            await client.query(
              `INSERT INTO addresses (name, address_street_1, address_street_2, city, state, country_id, zip, phone, fax, type, company_id, customer_id, created_at, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())`,
              [
                addr.name || b.name || existing.name,
                addr.address_street_1 || null,
                addr.address_street_2 || null,
                addr.city || null,
                addr.state || null,
                addr.country_id || null,
                addr.zip || null,
                addr.phone || null,
                addr.fax || null,
                addrType,
                companyId,
                id,
              ]
            )
          }
        }
      }
    })

    await saveCustomFieldValues('Crater\\Models\\Customer', id, companyId, b.customFields)
    const updated = await queryOne('SELECT * FROM customers WHERE id = $1', [id])
    res.json({ data: publicCustomer(updated) })
  } catch (err) {
    console.error('[Customers] Update error:', err)
    res.status(500).json({ message: 'Failed to update customer.' })
  }
})

customersRouter.post('/customers/delete', async (req: AuthRequest, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids : []
  if (ids.length === 0) {
    res.json({ success: true })
    return
  }
  await pool.query('DELETE FROM customers WHERE id = ANY($1::bigint[]) AND company_id = $2', [
    ids,
    req.companyId,
  ])
  res.json({ success: true })
})

customersRouter.delete('/customers/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM customers WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})
