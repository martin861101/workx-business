import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { resolveTemplateName } from '../pdf/templates'
import { computeDocumentTotals } from '../utils/money'
import { generateInvoiceFromRecurring } from '../jobs/recurringInvoices'

export const recurringInvoicesRouter = Router()

recurringInvoicesRouter.get('/recurring-invoice-frequency', (_req, res) => {
  res.json({
    frequencies: [
      { key: '0 0 * * *', label: 'Daily' },
      { key: '0 0 * * 0', label: 'Weekly' },
      { key: '0 0 1,15 * *', label: 'Every 2 Weeks' },
      { key: '0 0 1 * *', label: 'Monthly' },
      { key: '0 0 1 */3 *', label: 'Quarterly' },
      { key: '0 0 1 */6 *', label: 'Every 6 Months' },
      { key: '0 0 1 1 *', label: 'Yearly' },
    ],
  })
})

recurringInvoicesRouter.get('/recurring-invoices', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT r.*,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email) AS customer,
            row_to_json(cur.*) AS currency
     FROM recurring_invoices r
     LEFT JOIN customers c ON c.id = r.customer_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(r.currency_id, c.currency_id, 4)
     WHERE r.company_id = $1
     ORDER BY r.id DESC`,
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

recurringInvoicesRouter.get('/recurring-invoices/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const rec = await queryOne(
    `SELECT r.*,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email) AS customer,
            row_to_json(cur.*) AS currency
     FROM recurring_invoices r
     LEFT JOIN customers c ON c.id = r.customer_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(r.currency_id, c.currency_id, 4)
     WHERE r.id = $1 AND r.company_id = $2`,
    [id, req.companyId]
  )
  if (!rec) {
    res.status(404).json({ message: 'Recurring invoice not found' })
    return
  }
  const [items, taxes, generated] = await Promise.all([
    pool.query('SELECT * FROM invoice_items WHERE recurring_invoice_id = $1 ORDER BY id ASC', [id]),
    pool.query('SELECT * FROM taxes WHERE recurring_invoice_id = $1 ORDER BY id ASC', [id]),
    pool.query('SELECT id, invoice_number, invoice_date, total, status, paid_status FROM invoices WHERE recurring_invoice_id = $1 ORDER BY id DESC', [id]),
  ])
  res.json({
    data: {
      ...rec,
      items: items.rows,
      taxes: taxes.rows,
      invoices: generated.rows,
    },
  })
})

recurringInvoicesRouter.post('/recurring-invoices', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  const companyId = req.companyId!
  const totals = computeDocumentTotals({
    items: b.items || [],
    discount_type: b.discount_type,
    discount: b.discount,
    tax_per_item: b.tax_per_item,
    discount_per_item: b.discount_per_item,
    taxes: b.taxes,
  })
  const templateName = resolveTemplateName('invoice', companyId, b.template_name)

  const recId = await withTransaction(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO recurring_invoices (
        starts_at, send_automatically, customer_id, company_id, status, next_invoice_at,
        creator_id, frequency, limit_by, limit_count, limit_date, currency_id, exchange_rate,
        tax_per_item, discount_per_item, notes, discount_type, discount, discount_val,
        sub_total, total, tax, template_name, due_amount, sales_tax_type, sales_tax_address_type,
        created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$21,$24,$25,NOW(),NOW()
      ) RETURNING id`,
      [
        b.starts_at || new Date().toISOString(),
        Boolean(b.send_automatically),
        b.customer_id,
        companyId,
        b.status || 'ACTIVE',
        b.next_invoice_at || b.starts_at || new Date().toISOString(),
        req.user!.id,
        b.frequency || '0 0 1 * *',
        b.limit_by || 'NONE',
        b.limit_count || null,
        b.limit_date || null,
        b.currency_id || 4,
        b.exchange_rate || 1,
        b.tax_per_item || 'NO',
        b.discount_per_item || 'NO',
        b.notes || null,
        b.discount_type || 'fixed',
        b.discount || 0,
        totals.discount_val,
        totals.sub_total,
        totals.total,
        totals.tax,
        templateName,
        b.sales_tax_type || null,
        b.sales_tax_address_type || null,
      ]
    )
    const id = ins.rows[0].id
    for (let i = 0; i < (b.items || []).length; i++) {
      const raw = b.items[i]
      const comp = totals.items[i]
      await client.query(
        `INSERT INTO invoice_items (
          name, description, discount_type, price, quantity, unit_name,
          discount, discount_val, tax, total, item_id, company_id, recurring_invoice_id,
          created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW())`,
        [
          raw.name,
          raw.description || null,
          raw.discount_type || 'fixed',
          Math.round(Number(raw.price || 0)),
          Number(raw.quantity || 1),
          raw.unit_name || null,
          Number(raw.discount || 0),
          comp.discount_val,
          comp.tax,
          comp.total,
          raw.item_id || null,
          companyId,
          id,
        ]
      )
    }
    return id
  })

  const created = await queryOne('SELECT * FROM recurring_invoices WHERE id = $1', [recId])
  res.status(201).json({ data: created })
})

recurringInvoicesRouter.put('/recurring-invoices/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const companyId = req.companyId!
  const existing = await queryOne<any>(
    'SELECT * FROM recurring_invoices WHERE id = $1 AND company_id = $2',
    [id, companyId]
  )
  if (!existing) {
    res.status(404).json({ message: 'Recurring invoice not found' })
    return
  }
  const b = req.body || {}
  const items = Array.isArray(b.items) ? b.items : []
  const totals = computeDocumentTotals({
    items,
    discount_type: b.discount_type ?? existing.discount_type,
    discount: b.discount ?? existing.discount,
    tax_per_item: b.tax_per_item ?? existing.tax_per_item,
    discount_per_item: b.discount_per_item ?? existing.discount_per_item,
    taxes: b.taxes,
  })
  const templateName = resolveTemplateName('invoice', companyId, b.template_name ?? existing.template_name)

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE recurring_invoices SET
        starts_at=$1, send_automatically=$2, customer_id=$3, status=$4, next_invoice_at=$5,
        frequency=$6, limit_by=$7, limit_count=$8, limit_date=$9, currency_id=$10,
        notes=$11, discount_type=$12, discount=$13, discount_val=$14, sub_total=$15, total=$16, tax=$17,
        template_name=$18, due_amount=$16, updated_at=NOW()
       WHERE id=$19 AND company_id=$20`,
      [
        b.starts_at ?? existing.starts_at,
        b.send_automatically !== undefined ? Boolean(b.send_automatically) : existing.send_automatically,
        b.customer_id ?? existing.customer_id,
        b.status ?? existing.status,
        b.next_invoice_at ?? existing.next_invoice_at,
        b.frequency ?? existing.frequency,
        b.limit_by ?? existing.limit_by,
        b.limit_count ?? existing.limit_count,
        b.limit_date ?? existing.limit_date,
        b.currency_id ?? existing.currency_id,
        b.notes ?? existing.notes,
        b.discount_type ?? existing.discount_type,
        b.discount ?? existing.discount,
        totals.discount_val,
        totals.sub_total,
        totals.total,
        totals.tax,
        templateName,
        id,
        companyId,
      ]
    )
    if (Array.isArray(b.items)) {
      await client.query('DELETE FROM invoice_items WHERE recurring_invoice_id = $1', [id])
      for (let i = 0; i < items.length; i++) {
        const raw = items[i]
        const comp = totals.items[i]
        await client.query(
          `INSERT INTO invoice_items (
            name, description, discount_type, price, quantity, unit_name,
            discount, discount_val, tax, total, item_id, company_id, recurring_invoice_id,
            created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW())`,
          [
            raw.name,
            raw.description || null,
            raw.discount_type || 'fixed',
            Math.round(Number(raw.price || 0)),
            Number(raw.quantity || 1),
            raw.unit_name || null,
            Number(raw.discount || 0),
            comp.discount_val,
            comp.tax,
            comp.total,
            raw.item_id || null,
            companyId,
            id,
          ]
        )
      }
    }
  })

  const updated = await queryOne('SELECT * FROM recurring_invoices WHERE id = $1', [id])
  res.json({ data: updated })
})

recurringInvoicesRouter.post('/recurring-invoices/:id/generate', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const invoiceId = await generateInvoiceFromRecurring(id)
  if (!invoiceId) {
    res.status(422).json({ message: 'Recurring invoice is not active or not found.' })
    return
  }
  const invoice = await queryOne('SELECT * FROM invoices WHERE id = $1', [invoiceId])
  res.json({ data: invoice })
})

recurringInvoicesRouter.post('/recurring-invoices/delete', async (req: AuthRequest, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids : []
  if (ids.length > 0) {
    await pool.query('DELETE FROM recurring_invoices WHERE id = ANY($1::bigint[]) AND company_id = $2', [
      ids,
      req.companyId,
    ])
  }
  res.json({ success: true })
})

recurringInvoicesRouter.delete('/recurring-invoices/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM recurring_invoices WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})
