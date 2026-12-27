import { isAssistantKey } from '../middleware/assistantScopes'
import { audit } from '../services/credentials'
import { invoiceCheckout } from '../services/paystack'
import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { getNextDocumentNumber } from '../services/serialNumber'
import { listTemplatesWithPreviews, resolveTemplateName } from '../pdf/templates'
import { buildInvoiceHtml } from '../pdf/documents'
import { renderHtmlToPdf } from '../pdf/renderer'
import { sendCompanyEmail } from '../services/mail'
import { dispatchWebhookEvent } from '../services/webhooks'
import { computeDocumentTotals } from '../utils/money'
import { randomHash, randomToken } from '../utils/crypto'
import { renderCompanyEmailHtml } from '../services/emailTemplate'
import { getCustomFieldValues, saveCustomFieldValues } from '../utils/customFields'
import { copyDocumentAttachments, deleteDocumentAttachments, getDocumentAttachments } from './attachments'
import { env } from '../config/env'

export const invoicesRouter = Router()

invoicesRouter.get('/invoices/templates', (req: AuthRequest, res: Response) => {
  res.json({ templates: listTemplatesWithPreviews('invoice', req.companyId) })
})

invoicesRouter.get('/invoices', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const status = String(req.query.status || '').trim()
    const search = String(req.query.search || '').trim()
    const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null
    const fromDate = String(req.query.from_date || '').trim()
    const toDate = String(req.query.to_date || '').trim()
    const colabSlug = String(req.query.colab_project_slug || '').trim()
    const projectId = req.query.project_id ? parseInt(String(req.query.project_id), 10) : null

    const params: any[] = [companyId]
    let where = 'i.company_id = $1'

    if (status && status !== 'ALL') {
      if (['UNPAID', 'PARTIALLY_PAID', 'PAID'].includes(status)) {
        params.push(status)
        where += ` AND i.paid_status = $${params.length}`
      } else {
        params.push(status)
        where += ` AND i.status = $${params.length}`
      }
    }
    if (customerId) {
      params.push(customerId)
      where += ` AND i.customer_id = $${params.length}`
    }
    if (colabSlug) {
      params.push(colabSlug)
      where += ` AND i.colab_project_slug = $${params.length}`
    }
    if (projectId) {
      params.push(projectId)
      where += ` AND i.project_id = $${params.length}`
    }
    if (fromDate) {
      params.push(fromDate)
      where += ` AND i.invoice_date >= $${params.length}`
    }
    if (toDate) {
      params.push(toDate)
      where += ` AND i.invoice_date <= $${params.length}`
    }
    if (search) {
      params.push(`%${search}%`)
      where += ` AND (i.invoice_number ILIKE $${params.length} OR c.name ILIKE $${params.length})`
    }

    const rowsRes = await pool.query(
      `SELECT i.*, invoice_has_payment_history(i) AS has_payment_history,
              json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
              CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'unique_hash', p.unique_hash) ELSE NULL END AS project,
              CASE WHEN i.colab_project_slug IS NOT NULL THEN json_build_object('slug', i.colab_project_slug, 'name', COALESCE(i.colab_project_name, i.colab_project_slug)) ELSE NULL END AS colab_project,
              row_to_json(cur.*) AS currency
       FROM invoices i
       LEFT JOIN customers c ON c.id = i.customer_id
       LEFT JOIN projects p ON p.id = i.project_id
       LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, c.currency_id, 4)
       WHERE ${where}
       ORDER BY i.invoice_date DESC, i.id DESC`,
      params
    )

    res.json({ data: rowsRes.rows })
  } catch (err) {
    console.error('[Invoices] List error:', err)
    res.status(500).json({ message: 'Failed to load invoices.' })
  }
})

invoicesRouter.get('/invoices/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const invoice = await queryOne<any>(
    `SELECT i.*, invoice_has_payment_history(i) AS has_payment_history,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'contact_name', c.contact_name, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
            CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'unique_hash', p.unique_hash) ELSE NULL END AS project,
            CASE WHEN i.colab_project_slug IS NOT NULL THEN json_build_object('slug', i.colab_project_slug, 'name', COALESCE(i.colab_project_name, i.colab_project_slug)) ELSE NULL END AS colab_project,
            row_to_json(cur.*) AS currency
     FROM invoices i
     LEFT JOIN customers c ON c.id = i.customer_id
     LEFT JOIN projects p ON p.id = i.project_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(i.currency_id, c.currency_id, 4)
     WHERE i.id = $1 AND i.company_id = $2`,
    [id, req.companyId]
  )
  if (!invoice) {
    res.status(404).json({ message: 'Invoice not found' })
    return
  }

  const [itemsRes, taxesRes, paymentsRes, logsRes, fields, attachments] = await Promise.all([
    pool.query('SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC', [id]),
    pool.query('SELECT * FROM taxes WHERE invoice_id = $1 ORDER BY id ASC', [id]),
    pool.query('SELECT * FROM payments WHERE reversed_at IS NULL AND invoice_id = $1 ORDER BY payment_date DESC', [id]),
    pool.query(
      `SELECT * FROM email_logs WHERE mailable_type LIKE '%Invoice' AND mailable_id = $1 ORDER BY created_at DESC`,
      [String(id)]
    ),
    getCustomFieldValues('Crater\\Models\\Invoice', id, req.companyId!),
    getDocumentAttachments(req.companyId!, 'invoice', id),
  ])

  const items = itemsRes.rows.map((item) => ({
    ...item,
    taxes: taxesRes.rows.filter((t) => t.invoice_item_id === item.id),
  }))

  res.json({
    data: {
      ...invoice,
      items,
      taxes: taxesRes.rows.filter((t) => !t.invoice_item_id),
      payments: paymentsRes.rows,
      email_logs: logsRes.rows,
      fields,
      attachments,
      ...await invoiceCheckout(invoice),
      invoicePdfUrl: `/invoices/pdf/${invoice.unique_hash}`,
    },
  })
})

invoicesRouter.post('/invoices', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const companyId = req.companyId!
    if (!b.customer_id || !Array.isArray(b.items) || b.items.length === 0) {
      res.status(422).json({ message: 'Customer and at least one item are required.' })
      return
    }

    const customer = await queryOne<any>(
      'SELECT * FROM customers WHERE id = $1 AND company_id = $2',
      [b.customer_id, companyId]
    )
    if (!customer) {
      res.status(422).json({ message: 'Invalid customer for this company.' })
      return
    }

    const colabSlug = b.colab_project_slug ? String(b.colab_project_slug).trim().slice(0, 160) : null
    const colabName = colabSlug ? String(b.colab_project_name || colabSlug).trim().slice(0, 255) : null
    const localProjectId = colabSlug ? null : (b.project_id ? Number(b.project_id) : null)

    if (localProjectId) {
      const proj = await queryOne<any>(
        'SELECT * FROM projects WHERE id = $1 AND company_id = $2',
        [localProjectId, companyId]
      )
      if (!proj || (proj.customer_id && Number(proj.customer_id) !== Number(b.customer_id))) {
        res.status(422).json({
          message: 'Project must belong to the same company and customer as the invoice.',
        })
        return
      }
    }

    const templateName = resolveTemplateName('invoice', companyId, b.template_name)
    const totals = computeDocumentTotals({
      items: b.items,
      discount_type: b.discount_type,
      discount: b.discount,
      tax_per_item: b.tax_per_item,
      discount_per_item: b.discount_per_item,
      taxes: b.taxes,
    })

    const nextNum = await getNextDocumentNumber({
      model: 'invoice',
      companyId,
      customerId: b.customer_id,
    })
    const invoiceNumber = b.invoice_number || nextNum.number
    const uniqueHash = randomHash(20)
    const exchangeRate = Number(b.exchange_rate ?? 1)
    if (!(exchangeRate>0) || !Number.isFinite(exchangeRate)) return res.sendStatus(422)
    if (b.status !== undefined && b.status !== 'DRAFT') {
      return res.status(422).json({ message: 'Save a draft first, then issue or send it from the invoice page.' })
    }
    const currencyId = b.currency_id || customer.currency_id || 4

    const invoiceId = await withTransaction(async (client) => {
      const ins = await client.query<{ id: number }>(
        `INSERT INTO invoices (
          sequence_number, customer_sequence_number, invoice_date, due_date, invoice_number,
          reference_number, status, paid_status, tax_per_item, discount_per_item, notes,
          discount_type, discount, discount_val, sub_total, total, tax, due_amount,
          sent, viewed, unique_hash, company_id, creator_id, template_name, customer_id,
          project_id, colab_project_slug, colab_project_name,
          exchange_rate, base_discount_val, base_sub_total, base_total, base_tax, base_due_amount,
          currency_id, sales_tax_type, sales_tax_address_type, overdue, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$16,
          FALSE,FALSE,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$29,$31,$32,$33,FALSE,NOW(),NOW()
        ) RETURNING id`,
        [
          nextNum.sequenceNumber,
          nextNum.customerSequenceNumber,
          b.invoice_date || new Date().toISOString().slice(0, 10),
          b.due_date || null,
          invoiceNumber,
          b.reference_number || null,
          'DRAFT',
          'UNPAID',
          b.tax_per_item || 'NO',
          b.discount_per_item || 'NO',
          b.notes || null,
          b.discount_type || 'fixed',
          b.discount || 0,
          totals.discount_val,
          totals.sub_total,
          totals.total,
          totals.tax,
          uniqueHash,
          companyId,
          req.user!.id,
          templateName,
          b.customer_id,
          localProjectId,
          colabSlug,
          colabName,
          exchangeRate,
          Math.round(totals.discount_val * exchangeRate),
          Math.round(totals.sub_total * exchangeRate),
          Math.round(totals.total * exchangeRate),
          Math.round(totals.tax * exchangeRate),
          currencyId,
          b.sales_tax_type || null,
          b.sales_tax_address_type || null,
        ]
      )
      const invId = ins.rows[0].id

      for (let i = 0; i < b.items.length; i++) {
        const raw = b.items[i]
        const comp = totals.items[i]
        const itemIns = await client.query<{ id: number }>(
          `INSERT INTO invoice_items (
            name, description, discount_type, price, quantity, unit_name,
            discount, discount_val, tax, total, invoice_id, item_id, company_id,
            base_price, exchange_rate, base_discount_val, base_tax, base_total, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW(),NOW()) RETURNING id`,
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
            invId,
            raw.item_id || null,
            companyId,
            Math.round(Number(raw.price || 0) * exchangeRate),
            exchangeRate,
            Math.round(comp.discount_val * exchangeRate),
            Math.round(comp.tax * exchangeRate),
            Math.round(comp.total * exchangeRate),
          ]
        )
        for (const t of comp.taxes) {
          await client.query(
            `INSERT INTO taxes (tax_type_id, invoice_id, invoice_item_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
            [
              t.tax_type_id,
              invId,
              itemIns.rows[0].id,
              companyId,
              t.name,
              t.amount,
              t.percent,
              t.compound_tax,
              exchangeRate,
              Math.round(t.amount * exchangeRate),
              currencyId,
            ]
          )
        }
      }

      for (const t of totals.documentTaxes) {
        await client.query(
          `INSERT INTO taxes (tax_type_id, invoice_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
          [
            t.tax_type_id,
            invId,
            companyId,
            t.name,
            t.amount,
            t.percent,
            t.compound_tax,
            exchangeRate,
            Math.round(t.amount * exchangeRate),
            currencyId,
          ]
        )
      }

      return invId
    })

    await saveCustomFieldValues('Crater\\Models\\Invoice', invoiceId, companyId, b.customFields)
    const created = await queryOne('SELECT * FROM invoices WHERE id = $1', [invoiceId])
    dispatchWebhookEvent(companyId, 'invoice.created', created)
    res.status(201).json({ data: created })
  } catch (err) {
    console.error('[Invoices] Create error:', err)
    res.status(500).json({ message: 'Failed to create invoice.' })
  }
})

invoicesRouter.put('/invoices/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const companyId = req.companyId!
    const existing = await queryOne<any>(
      'SELECT * FROM invoices WHERE id = $1 AND company_id = $2',
      [id, companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Invoice not found' })
      return
    }
    const b = req.body || {}
    const issued = existing.status !== 'DRAFT'
    if (isAssistantKey(req) && issued) return res.sendStatus(403)
    const custId = Number(b.customer_id ?? existing.customer_id)
    if (b.status !== undefined && b.status !== existing.status) {
      return res.status(409).json({ message: 'Saving changes cannot change the invoice status.' })
    }
    if (issued && (custId !== existing.customer_id ||
        (b.currency_id !== undefined && Number(b.currency_id) !== existing.currency_id) ||
        (b.exchange_rate !== undefined && Number(b.exchange_rate) !== existing.exchange_rate))) {
      return res.status(409).json({message: 'The issued customer, status, currency and exchange rate are fixed.'})
    }

    let nextProjectId = existing.project_id
    let nextColabSlug = existing.colab_project_slug
    let nextColabName = existing.colab_project_name

    if (b.colab_project_slug !== undefined || b.project_id !== undefined) {
      if (b.colab_project_slug) {
        nextColabSlug = String(b.colab_project_slug).trim().slice(0, 160)
        nextColabName = String(b.colab_project_name || nextColabSlug).trim().slice(0, 255)
        nextProjectId = null
      } else if (b.project_id) {
        nextProjectId = Number(b.project_id)
        nextColabSlug = null
        nextColabName = null
      } else {
        nextProjectId = null
        nextColabSlug = null
        nextColabName = null
      }
    }

    if (nextProjectId) {
      const proj = await queryOne<any>(
        'SELECT * FROM projects WHERE id = $1 AND company_id = $2',
        [nextProjectId, companyId]
      )
      if (!proj || (proj.customer_id && Number(proj.customer_id) !== Number(custId))) {
        res.status(422).json({
          message: 'Project must belong to the same company and customer.',
        })
        return
      }
    }

    // A notes or project edit must not recalculate historical totals or replace item rows.
    if (b.items === undefined) {
      const fields = ['invoice_date','due_date','invoice_number','reference_number','notes','template_name',
        'project_id','colab_project_slug','colab_project_name']
      if (Object.keys(b).some(key => !fields.includes(key))) {
        return res.status(409).json({message: 'Only invoice details can be updated without line items.'})
      }
      const updated = await withTransaction(async client => {
        const result = await client.query(
          `UPDATE invoices SET invoice_date=$1, due_date=$2, invoice_number=$3, reference_number=$4,
             notes=$5, template_name=$6, project_id=$7, colab_project_slug=$8, colab_project_name=$9,
             updated_at=now() WHERE id=$10 AND company_id=$11 AND status=$12 RETURNING *`,
          [b.invoice_date ?? existing.invoice_date, b.due_date === undefined ? existing.due_date : b.due_date,
           b.invoice_number ?? existing.invoice_number, b.reference_number === undefined ? existing.reference_number : b.reference_number,
           b.notes ?? existing.notes, b.template_name ?? existing.template_name, nextProjectId, nextColabSlug,
           nextColabName, id, companyId, existing.status])
        if (result.rowCount) await audit(req, 'invoice.details-updated', {id, fields: Object.keys(b)}, client)
        return result.rows[0]
      })
      if (!updated) return res.status(409).json({message:'Invoice changed. Reload and try again.'})
      dispatchWebhookEvent(companyId, 'invoice.updated', updated)
      return res.json({data: updated})
    }

    const itemsInput = b.items
    if (!Array.isArray(itemsInput) || !itemsInput.length) return res.status(422).json({message:'Add a line item.'})
    const totals = computeDocumentTotals({
      items: itemsInput,
      discount_type: b.discount_type ?? existing.discount_type,
      discount: b.discount ?? existing.discount,
      tax_per_item: b.tax_per_item ?? existing.tax_per_item,
      discount_per_item: b.discount_per_item ?? existing.discount_per_item,
      taxes: b.taxes,
    })

    const dueAmount = totals.total
    const exchangeRate = Number(b.exchange_rate ?? existing.exchange_rate ?? 1)
    if (!(exchangeRate > 0) || !Number.isFinite(exchangeRate)) return res.sendStatus(422)
    const currencyId = b.currency_id ?? existing.currency_id ?? 4
    const templateName = resolveTemplateName('invoice', companyId, b.template_name ?? existing.template_name)

    await withTransaction(async (client) => {
      // Take the same lock as checkout and receipt posting before rechecking eligibility.
      await client.query('SELECT id FROM invoices WHERE id=$1 AND company_id=$2 FOR UPDATE', [id, companyId])
      const result=await client.query(
        `UPDATE invoices SET
          invoice_date=$1, due_date=$2, invoice_number=$3, reference_number=$4,
          status=$5, paid_status=$6, tax_per_item=$7, discount_per_item=$8, notes=$9,
          discount_type=$10, discount=$11, discount_val=$12, sub_total=$13, total=$14, tax=$15, due_amount=$16,
          template_name=$17, customer_id=$18, project_id=$19, colab_project_slug=$20, colab_project_name=$21, exchange_rate=$22,
          base_discount_val=$23, base_sub_total=$24, base_total=$25, base_tax=$26, base_due_amount=$27,
          currency_id=$28, updated_at=NOW()
         WHERE id=$29 AND company_id=$30 AND status=$31 AND NOT invoice_has_payment_history(invoices)`,
        [
          b.invoice_date ?? existing.invoice_date,
          b.due_date ?? existing.due_date,
          b.invoice_number ?? existing.invoice_number,
          b.reference_number ?? existing.reference_number,
          existing.status,
          'UNPAID',
          b.tax_per_item ?? existing.tax_per_item,
          b.discount_per_item ?? existing.discount_per_item,
          b.notes ?? existing.notes,
          b.discount_type ?? existing.discount_type,
          b.discount ?? existing.discount,
          totals.discount_val,
          totals.sub_total,
          totals.total,
          totals.tax,
          dueAmount,
          templateName,
          custId,
          nextProjectId,
          nextColabSlug,
          nextColabName,
          exchangeRate,
          Math.round(totals.discount_val * exchangeRate),
          Math.round(totals.sub_total * exchangeRate),
          Math.round(totals.total * exchangeRate),
          Math.round(totals.tax * exchangeRate),
          Math.round(dueAmount * exchangeRate),
          currencyId,
          id,
          companyId,
          existing.status,
        ]
      )

      if (!result.rowCount) throw Object.assign(new Error('Invoice changed or has payment history. Reload before editing amounts.'), {status:409})
      if (issued) await audit(req, 'invoice.updated', {id, previousTotal:existing.total, total:totals.total}, client)
      await client.query('DELETE FROM taxes WHERE invoice_id = $1', [id])
      await client.query('DELETE FROM invoice_items WHERE invoice_id = $1', [id])

      for (let i = 0; i < itemsInput.length; i++) {
        const raw = itemsInput[i]
        const comp = totals.items[i]
        const itemIns = await client.query<{ id: number }>(
          `INSERT INTO invoice_items (
            name, description, discount_type, price, quantity, unit_name,
            discount, discount_val, tax, total, invoice_id, item_id, company_id,
            base_price, exchange_rate, base_discount_val, base_tax, base_total, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW(),NOW()) RETURNING id`,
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
            id,
            raw.item_id || null,
            companyId,
            Math.round(Number(raw.price || 0) * exchangeRate),
            exchangeRate,
            Math.round(comp.discount_val * exchangeRate),
            Math.round(comp.tax * exchangeRate),
            Math.round(comp.total * exchangeRate),
          ]
        )
        for (const t of comp.taxes) {
          await client.query(
            `INSERT INTO taxes (tax_type_id, invoice_id, invoice_item_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
            [
              t.tax_type_id,
              id,
              itemIns.rows[0].id,
              companyId,
              t.name,
              t.amount,
              t.percent,
              t.compound_tax,
              exchangeRate,
              Math.round(t.amount * exchangeRate),
              currencyId,
            ]
          )
        }
      }

      for (const t of totals.documentTaxes) {
        await client.query(
          `INSERT INTO taxes (tax_type_id, invoice_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
          [
            t.tax_type_id,
            id,
            companyId,
            t.name,
            t.amount,
            t.percent,
            t.compound_tax,
            exchangeRate,
            Math.round(t.amount * exchangeRate),
            currencyId,
          ]
        )
      }
    })

    await saveCustomFieldValues('Crater\\Models\\Invoice', id, companyId, b.customFields)
    const updated = await queryOne('SELECT * FROM invoices WHERE id = $1', [id])
    dispatchWebhookEvent(companyId, 'invoice.updated', updated)
    res.json({ data: updated })
  } catch (err: any) {
    if (err.status === 409) return res.status(409).json({message:err.message})
    console.error('[Invoices] Update error:', err)
    res.status(500).json({ message: 'Failed to update invoice.' })
  }
})

invoicesRouter.post('/invoices/:id/status', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const status = String(req.body?.status || 'SENT')
  if (!['SENT','VOID'].includes(status)) return res.sendStatus(422)
  const updated = await queryOne(
    `UPDATE invoices SET status = $1::varchar, sent = CASE WHEN $1::varchar = 'SENT' THEN TRUE ELSE sent END, updated_at = NOW()
     WHERE id = $2 AND company_id = $3 AND paid_status='UNPAID' AND status IN ('DRAFT','SENT','VIEWED') RETURNING *`,
    [status, id, req.companyId]
  )
  if (!updated) return res.sendStatus(409)
  res.json({ data: updated })
})

invoicesRouter.post('/invoices/:id/clone', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const companyId = req.companyId!
  const orig = await queryOne<any>('SELECT * FROM invoices WHERE id = $1 AND company_id = $2', [
    id,
    companyId,
  ])
  if (!orig) {
    res.status(404).json({ message: 'Invoice not found' })
    return
  }

  const nextNum = await getNextDocumentNumber({
    model: 'invoice',
    companyId,
    customerId: orig.customer_id,
  })
  const clonedId = await withTransaction(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO invoices (
        sequence_number, customer_sequence_number, invoice_date, due_date, invoice_number,
        reference_number, status, paid_status, tax_per_item, discount_per_item, notes,
        discount_type, discount, discount_val, sub_total, total, tax, due_amount,
        sent, viewed, unique_hash, company_id, creator_id, template_name, customer_id,
        project_id, colab_project_slug, colab_project_name,
        exchange_rate, base_discount_val, base_sub_total, base_total, base_tax, base_due_amount,
        currency_id, sales_tax_type, sales_tax_address_type, overdue, created_at, updated_at
      ) VALUES (
        $1,$2,CURRENT_DATE,$3,$4,$5,'DRAFT','UNPAID',$6,$7,$8,$9,$10,$11,$12,$13,$14,$13,
        FALSE,FALSE,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$26,$28,$29,$30,FALSE,NOW(),NOW()
      ) RETURNING id`,
      [
        nextNum.sequenceNumber,
        nextNum.customerSequenceNumber,
        orig.due_date,
        nextNum.number,
        orig.reference_number,
        orig.tax_per_item,
        orig.discount_per_item,
        orig.notes,
        orig.discount_type,
        orig.discount,
        orig.discount_val,
        orig.sub_total,
        orig.total,
        orig.tax,
        randomHash(20),
        companyId,
        req.user!.id,
        orig.template_name,
        orig.customer_id,
        orig.project_id || null,
        orig.colab_project_slug || null,
        orig.colab_project_name || null,
        orig.exchange_rate,
        orig.base_discount_val,
        orig.base_sub_total,
        orig.base_total,
        orig.base_tax,
        orig.currency_id,
        orig.sales_tax_type,
        orig.sales_tax_address_type,
      ]
    )
    const cid = ins.rows[0].id
    const itemsRes = await client.query('SELECT * FROM invoice_items WHERE invoice_id = $1', [id])
    for (const it of itemsRes.rows) {
      await client.query(
        `INSERT INTO invoice_items (name, description, discount_type, price, quantity, unit_name, discount, discount_val, tax, total, invoice_id, item_id, company_id, base_price, exchange_rate, base_discount_val, base_tax, base_total, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW(),NOW())`,
        [
          it.name, it.description, it.discount_type, it.price, it.quantity, it.unit_name,
          it.discount, it.discount_val, it.tax, it.total, cid, it.item_id, companyId,
          it.base_price, it.exchange_rate, it.base_discount_val, it.base_tax, it.base_total,
        ]
      )
    }
    return cid
  })

  await copyDocumentAttachments(companyId, 'invoice', id, 'invoice', clonedId, req.user!.id)
  const cloned = await queryOne('SELECT * FROM invoices WHERE id = $1', [clonedId])
  res.status(201).json({ data: cloned })
})

invoicesRouter.get('/invoices/:id/send/preview', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const inv = await queryOne<any>('SELECT * FROM invoices WHERE id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  if (!inv) {
    res.status(404).json({ message: 'Invoice not found' })
    return
  }
  const comp = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [req.companyId])
  const cust = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [inv.customer_id])
  const bodySet = await queryOne<{ value: string }>(
    `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'invoice_mail_body'`,
    [req.companyId]
  )
  const body = (bodySet?.value || 'You have received a new invoice from <b>{COMPANY_NAME}</b>.')
    .replace(/\{COMPANY_NAME\}/g, comp?.name || '')
    .replace(/\{INVOICE_NUMBER\}/g, inv.invoice_number)
    .replace(/\{CUSTOMER_NAME\}/g, cust?.name || '')

  const recipients = [
    cust?.email,
    ...(Array.isArray(cust?.additional_email_recipients) ? cust.additional_email_recipients : []),
  ].filter(Boolean)

  res.json({
    subject: `New Invoice ${inv.invoice_number} from ${comp?.name || ''}`,
    body,
    to: recipients,
  })
})

invoicesRouter.post('/invoices/:id/send', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const inv = await queryOne<any>('SELECT * FROM invoices WHERE id = $1 AND company_id = $2', [
      id,
      req.companyId,
    ])
    if (!inv) {
      res.status(404).json({ message: 'Invoice not found' })
      return
    }
    const b = req.body || {}
    const to = b.to
    if (!to || (Array.isArray(to) && to.length === 0)) {
      res.status(422).json({ message: 'Recipient email is required.' })
      return
    }

    const attachSet = await queryOne<{ value: string }>(
      `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'invoice_email_attachment'`,
      [req.companyId]
    )
    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> | undefined
    if (inv.status==='VOID') return res.sendStatus(409)
    await withTransaction(async client=>{
      // Prevent a concurrent edit or bank change between rendering and issuance.
      const locked=await client.query('SELECT updated_at,status FROM invoices WHERE id=$1 AND company_id=$2 FOR UPDATE',[id,req.companyId])
      if (locked.rows[0]?.status!==inv.status || String(locked.rows[0].updated_at)!==String(inv.updated_at)) throw new Error('Invoice changed')
      await client.query('SELECT id FROM companies WHERE id=$1 FOR SHARE',[req.companyId])
      if (attachSet?.value === 'YES' || b.attach_pdf) {
        const html = await buildInvoiceHtml(id)
        if (html) {
          const pdf = await renderHtmlToPdf(html)
          attachments = [
            { filename: `${inv.invoice_number}.pdf`, content: pdf, contentType: 'application/pdf' },
          ]
        }
      }

      const token = randomToken(16)
      const publicLink = `${env.appUrl}/customer/invoices/view/${token}`
      const htmlBody = await renderCompanyEmailHtml({
        companyId: req.companyId!,
        bodyHtml: b.body || '',
        buttonText: 'View Invoice',
        buttonUrl: publicLink,
        showButton: !attachments,
      })

      await sendCompanyEmail({
        companyId: req.companyId!,
        from: b.from,
        to,
        subject: b.subject || `Invoice ${inv.invoice_number}`,
        html: htmlBody,
        token,
        mailableType: 'Crater\\Models\\Invoice',
        mailableId: id,
        attachments,
      })

      await client.query(
        `UPDATE invoices SET sent = TRUE, status = CASE WHEN status = 'DRAFT' THEN 'SENT' ELSE status END, updated_at = NOW() WHERE id = $1`,
        [id]
      )

    })

    dispatchWebhookEvent(req.companyId!, 'invoice.sent', { id, invoice_number: inv.invoice_number, to })
    res.json({ success: true })
  } catch (err: any) {
    res.status(err.status||500).json({ message: err.publicMessage || 'Failed to send invoice.' })
  }
})

invoicesRouter.post('/invoices/delete',removeInvoices)
async function removeInvoices(req:AuthRequest,res:Response) {
  const rawIds=req.params.id ? [Number(req.params.id)] : req.body?.ids
  if (!Array.isArray(rawIds) || !rawIds.length) return res.sendStatus(422)
  const ids = [...new Set(rawIds.map((v: any) => Number(v)))]
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) return res.sendStatus(422)
  const isSuperAdmin = req.user!.role === 'super admin' && !req.apiKey

  const ok=await withTransaction(async client=>{
    const locked = await client.query(
      'SELECT id FROM invoices WHERE id=ANY($1::int[]) AND company_id=$2 ORDER BY id FOR UPDATE',
      [ids, req.companyId])
    if (locked.rowCount !== ids.length) return false
    const protectedRows = await client.query(
      `SELECT id FROM invoices i WHERE i.id=ANY($1::int[]) AND i.company_id=$2
       AND invoice_has_payment_history(i)`, [ids, req.companyId])
    if (protectedRows.rowCount && !isSuperAdmin) return false
    if (isSuperAdmin) {
      await client.query(
        'DELETE FROM paystack_checkouts WHERE invoice_id=ANY($1::int[]) AND company_id=$2',
        [ids, req.companyId]
      )
    }
    const removed = await client.query(
      'DELETE FROM invoices WHERE id=ANY($1::int[]) AND company_id=$2 RETURNING id, invoice_number, status, total, currency_id',
      [ids,req.companyId])
    await audit(req, 'invoice.deleted', {
      invoices:removed.rows,
      ...(isSuperAdmin && protectedRows.rowCount ? { super_admin_override: true } : {}),
    }, client)
    return true
  })
  if (!ok) return res.status(409).json({message:'Selection changed or includes payment history. No invoices were deleted.'})
  await deleteDocumentAttachments(req.companyId!,'invoice',ids)
  res.json({ success: true })
}
invoicesRouter.delete('/invoices/:id',removeInvoices)
