import { isAssistantKey } from '../middleware/assistantScopes'
import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { getNextDocumentNumber } from '../services/serialNumber'
import { listTemplatesWithPreviews, resolveTemplateName } from '../pdf/templates'
import { buildEstimateHtml } from '../pdf/documents'
import { renderHtmlToPdf } from '../pdf/renderer'
import { sendCompanyEmail } from '../services/mail'
import { dispatchWebhookEvent } from '../services/webhooks'
import { computeDocumentTotals } from '../utils/money'
import { randomHash, randomToken } from '../utils/crypto'
import { renderCompanyEmailHtml } from '../services/emailTemplate'
import { getCustomFieldValues, saveCustomFieldValues } from '../utils/customFields'
import { copyDocumentAttachments, deleteDocumentAttachments, getDocumentAttachments } from './attachments'
import { env } from '../config/env'

export const estimatesRouter = Router()

estimatesRouter.get('/estimates/templates', (req: AuthRequest, res: Response) => {
  res.json({ templates: listTemplatesWithPreviews('estimate', req.companyId) })
})

estimatesRouter.get('/estimates', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const status = String(req.query.status || '').trim()
  const search = String(req.query.search || '').trim()
  const colabSlug = String(req.query.colab_project_slug || '').trim()
  const projectId = req.query.project_id ? parseInt(String(req.query.project_id), 10) : null

  const params: any[] = [companyId]
  let where = 'e.company_id = $1'
  if (status && status !== 'ALL') {
    params.push(status)
    where += ` AND e.status = $${params.length}`
  }
  if (colabSlug) {
    params.push(colabSlug)
    where += ` AND e.colab_project_slug = $${params.length}`
  }
  if (projectId) {
    params.push(projectId)
    where += ` AND e.project_id = $${params.length}`
  }
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (e.estimate_number ILIKE $${params.length} OR c.name ILIKE $${params.length})`
  }

  const rows = await pool.query(
    `SELECT e.*,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
            CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'unique_hash', p.unique_hash) ELSE NULL END AS project,
            CASE WHEN e.colab_project_slug IS NOT NULL THEN json_build_object('slug', e.colab_project_slug, 'name', COALESCE(e.colab_project_name, e.colab_project_slug)) ELSE NULL END AS colab_project,
            row_to_json(cur.*) AS currency
     FROM estimates e
     LEFT JOIN customers c ON c.id = e.customer_id
     LEFT JOIN projects p ON p.id = e.project_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, c.currency_id, 4)
     WHERE ${where}
     ORDER BY e.estimate_date DESC, e.id DESC`,
    params
  )
  res.json({ data: rows.rows })
})

estimatesRouter.get('/estimates/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const est = await queryOne<any>(
    `SELECT e.*,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
            CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'unique_hash', p.unique_hash) ELSE NULL END AS project,
            CASE WHEN e.colab_project_slug IS NOT NULL THEN json_build_object('slug', e.colab_project_slug, 'name', COALESCE(e.colab_project_name, e.colab_project_slug)) ELSE NULL END AS colab_project,
            row_to_json(cur.*) AS currency
     FROM estimates e
     LEFT JOIN customers c ON c.id = e.customer_id
     LEFT JOIN projects p ON p.id = e.project_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, c.currency_id, 4)
     WHERE e.id = $1 AND e.company_id = $2`,
    [id, req.companyId]
  )
  if (!est) {
    res.status(404).json({ message: 'Estimate not found' })
    return
  }

  const [itemsRes, taxesRes, logsRes, fields, attachments] = await Promise.all([
    pool.query('SELECT * FROM estimate_items WHERE estimate_id = $1 ORDER BY id ASC', [id]),
    pool.query('SELECT * FROM taxes WHERE estimate_id = $1 ORDER BY id ASC', [id]),
    pool.query(
      `SELECT * FROM email_logs WHERE mailable_type LIKE '%Estimate' AND mailable_id = $1 ORDER BY created_at DESC`,
      [String(id)]
    ),
    getCustomFieldValues('Crater\\Models\\Estimate', id, req.companyId!),
    getDocumentAttachments(req.companyId!, 'estimate', id),
  ])

  const opt1Items = itemsRes.rows.filter(
    (i) => !i.option_type || i.option_type === 'both' || i.option_type === 'option_1'
  )
  const opt2Items = itemsRes.rows.filter(
    (i) => !i.option_type || i.option_type === 'both' || i.option_type === 'option_2'
  )

  res.json({
    data: {
      ...est,
      items: itemsRes.rows.map((it) => ({
        ...it,
        taxes: taxesRes.rows.filter((t) => t.estimate_item_id === it.id),
      })),
      taxes: taxesRes.rows.filter((t) => !t.estimate_item_id),
      email_logs: logsRes.rows,
      fields,
      attachments,
      option1Total: opt1Items.reduce((s, i) => s + Number(i.total || 0), 0),
      option2Total: opt2Items.reduce((s, i) => s + Number(i.total || 0), 0),
      estimatePdfUrl: `/estimates/pdf/${est.unique_hash}`,
    },
  })
})

estimatesRouter.post('/estimates', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const companyId = req.companyId!
    if (!b.customer_id || !Array.isArray(b.items) || b.items.length === 0) {
      res.status(422).json({ message: 'Customer and items are required.' })
      return
    }

    const customer = await queryOne<any>(
      'SELECT * FROM customers WHERE id = $1 AND company_id = $2',
      [b.customer_id, companyId]
    )
    if (!customer) {
      res.status(422).json({ message: 'Invalid customer.' })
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
          message: 'Project must belong to the same company and customer as the estimate.',
        })
        return
      }
    }

    const totals = computeDocumentTotals({
      items: b.items,
      discount_type: b.discount_type,
      discount: b.discount,
      tax_per_item: b.tax_per_item,
      discount_per_item: b.discount_per_item,
      taxes: b.taxes,
    })

    const nextNum = await getNextDocumentNumber({
      model: 'estimate',
      companyId,
      customerId: b.customer_id,
    })
    const templateName = resolveTemplateName('estimate', companyId, b.template_name)
    const exchangeRate = Number(b.exchange_rate || 1)
    const currencyId = b.currency_id || customer.currency_id || 4

    const estId = await withTransaction(async (client) => {
      const ins = await client.query<{ id: number }>(
        `INSERT INTO estimates (
          sequence_number, customer_sequence_number, estimate_date, expiry_date, estimate_number,
          status, reference_number, tax_per_item, discount_per_item, notes,
          discount, discount_type, discount_val, sub_total, total, tax, unique_hash,
          company_id, creator_id, template_name, customer_id, project_id,
          colab_project_slug, colab_project_name,
          has_options, option1_title, option1_description, option2_title, option2_description,
          exchange_rate, base_discount_val, base_sub_total, base_total, base_tax,
          currency_id, sales_tax_type, sales_tax_address_type, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,
          $23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,NOW(),NOW()
        ) RETURNING id`,
        [
          nextNum.sequenceNumber,
          nextNum.customerSequenceNumber,
          b.estimate_date || new Date().toISOString().slice(0, 10),
          b.expiry_date || null,
          b.estimate_number || nextNum.number,
          b.status || 'DRAFT',
          b.reference_number || null,
          b.tax_per_item || 'NO',
          b.discount_per_item || 'NO',
          b.notes || null,
          b.discount || 0,
          b.discount_type || 'fixed',
          totals.discount_val,
          totals.sub_total,
          totals.total,
          totals.tax,
          randomHash(20),
          companyId,
          req.user!.id,
          templateName,
          b.customer_id,
          localProjectId,
          colabSlug,
          colabName,
          Boolean(b.has_options),
          b.option1_title || 'Option 1',
          b.option1_description || null,
          b.option2_title || 'Option 2',
          b.option2_description || null,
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
      const eid = ins.rows[0].id

      for (let i = 0; i < b.items.length; i++) {
        const raw = b.items[i]
        const comp = totals.items[i]
        const itemIns = await client.query<{ id: number }>(
          `INSERT INTO estimate_items (
            name, description, discount_type, quantity, unit_name, discount, discount_val,
            price, tax, total, item_id, estimate_id, option_type, company_id,
            exchange_rate, base_discount_val, base_price, base_tax, base_total, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW(),NOW()) RETURNING id`,
          [
            raw.name,
            raw.description || null,
            raw.discount_type || 'fixed',
            Number(raw.quantity || 1),
            raw.unit_name || null,
            Number(raw.discount || 0),
            comp.discount_val,
            Math.round(Number(raw.price || 0)),
            comp.tax,
            comp.total,
            raw.item_id || null,
            eid,
            raw.option_type || 'both',
            companyId,
            exchangeRate,
            Math.round(comp.discount_val * exchangeRate),
            Math.round(Number(raw.price || 0) * exchangeRate),
            Math.round(comp.tax * exchangeRate),
            Math.round(comp.total * exchangeRate),
          ]
        )
        for (const t of comp.taxes) {
          await client.query(
            `INSERT INTO taxes (tax_type_id, estimate_id, estimate_item_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
            [
              t.tax_type_id,
              eid,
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
          `INSERT INTO taxes (tax_type_id, estimate_id, company_id, name, amount, percent, compound_tax, exchange_rate, base_amount, currency_id, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
          [
            t.tax_type_id,
            eid,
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
      return eid
    })

    await saveCustomFieldValues('Crater\\Models\\Estimate', estId, companyId, b.customFields)
    const created = await queryOne('SELECT * FROM estimates WHERE id = $1', [estId])
    dispatchWebhookEvent(companyId, 'estimate.created', created)
    res.status(201).json({ data: created })
  } catch (err) {
    console.error('[Estimates] Create error:', err)
    res.status(500).json({ message: 'Failed to create estimate.' })
  }
})

estimatesRouter.put('/estimates/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const companyId = req.companyId!
    const existing = await queryOne<any>(
      'SELECT * FROM estimates WHERE id = $1 AND company_id = $2',
      [id, companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Estimate not found' })
      return
    }
    const b = req.body || {}
    if (isAssistantKey(req) && existing.status !== 'DRAFT') return res.sendStatus(403)
    const custId = b.customer_id ?? existing.customer_id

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

    const items = Array.isArray(b.items) ? b.items : []
    const totals = computeDocumentTotals({
      items,
      discount_type: b.discount_type ?? existing.discount_type,
      discount: b.discount ?? existing.discount,
      tax_per_item: b.tax_per_item ?? existing.tax_per_item,
      discount_per_item: b.discount_per_item ?? existing.discount_per_item,
      taxes: b.taxes,
    })
    const templateName = resolveTemplateName('estimate', companyId, b.template_name ?? existing.template_name)

    await withTransaction(async (client) => {
      if (isAssistantKey(req)) {
        const locked = await client.query('SELECT status FROM estimates WHERE id=$1 AND company_id=$2 FOR UPDATE',[id,companyId])
        if (locked.rows[0]?.status !== 'DRAFT') throw Object.assign(new Error('Quotation is no longer a draft'),{status:403})
      }
      await client.query(
        `UPDATE estimates SET
          estimate_date=$1, expiry_date=$2, estimate_number=$3, status=$4, reference_number=$5,
          tax_per_item=$6, discount_per_item=$7, notes=$8, discount=$9, discount_type=$10,
          discount_val=$11, sub_total=$12, total=$13, tax=$14, template_name=$15,
          customer_id=$16, project_id=$17, colab_project_slug=$18, colab_project_name=$19, has_options=$20,
          option1_title=$21, option1_description=$22, option2_title=$23, option2_description=$24,
          updated_at=NOW()
         WHERE id=$25 AND company_id=$26`,
        [
          b.estimate_date ?? existing.estimate_date,
          b.expiry_date ?? existing.expiry_date,
          b.estimate_number ?? existing.estimate_number,
          b.status ?? existing.status,
          b.reference_number ?? existing.reference_number,
          b.tax_per_item ?? existing.tax_per_item,
          b.discount_per_item ?? existing.discount_per_item,
          b.notes ?? existing.notes,
          b.discount ?? existing.discount,
          b.discount_type ?? existing.discount_type,
          totals.discount_val,
          totals.sub_total,
          totals.total,
          totals.tax,
          templateName,
          custId,
          nextProjectId,
          nextColabSlug,
          nextColabName,
          b.has_options !== undefined ? Boolean(b.has_options) : existing.has_options,
          b.option1_title ?? existing.option1_title,
          b.option1_description ?? existing.option1_description,
          b.option2_title ?? existing.option2_title,
          b.option2_description ?? existing.option2_description,
          id,
          companyId,
        ]
      )

      await client.query('DELETE FROM taxes WHERE estimate_id = $1', [id])
      await client.query('DELETE FROM estimate_items WHERE estimate_id = $1', [id])

      for (let i = 0; i < items.length; i++) {
        const raw = items[i]
        const comp = totals.items[i]
        await client.query(
          `INSERT INTO estimate_items (
            name, description, discount_type, quantity, unit_name, discount, discount_val,
            price, tax, total, item_id, estimate_id, option_type, company_id, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),NOW())`,
          [
            raw.name,
            raw.description || null,
            raw.discount_type || 'fixed',
            Number(raw.quantity || 1),
            raw.unit_name || null,
            Number(raw.discount || 0),
            comp.discount_val,
            Math.round(Number(raw.price || 0)),
            comp.tax,
            comp.total,
            raw.item_id || null,
            id,
            raw.option_type || 'both',
            companyId,
          ]
        )
      }

      for (const t of totals.documentTaxes) {
        await client.query(
          `INSERT INTO taxes (tax_type_id, estimate_id, company_id, name, amount, percent, compound_tax, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,
          [t.tax_type_id, id, companyId, t.name, t.amount, t.percent, t.compound_tax]
        )
      }
    })

    await saveCustomFieldValues('Crater\\Models\\Estimate', id, companyId, b.customFields)
    const updated = await queryOne('SELECT * FROM estimates WHERE id = $1', [id])
    res.json({ data: updated })
  } catch (err) {
    if ((err as any)?.status === 403) return res.sendStatus(403)
    console.error('[Estimates] Update error:', err)
    res.status(500).json({ message: 'Failed to update estimate.' })
  }
})

estimatesRouter.post('/estimates/:id/status', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const status = String(req.body?.status || 'SENT')
  const updated = await queryOne(
    'UPDATE estimates SET status = $1, updated_at = NOW() WHERE id = $2 AND company_id = $3 RETURNING *',
    [status, id, req.companyId]
  )
  if (status === 'ACCEPTED') {
    dispatchWebhookEvent(req.companyId!, 'estimate.accepted', updated)
  }
  res.json({ data: updated })
})

// Convert Estimate to Invoice (honors has_options + selected_option!)
estimatesRouter.post('/estimates/:id/convert-to-invoice', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const companyId = req.companyId!
    const est = await queryOne<any>(
      'SELECT * FROM estimates WHERE id = $1 AND company_id = $2',
      [id, companyId]
    )
    if (!est) {
      res.status(404).json({ message: 'Estimate not found' })
      return
    }

    let itemsRes = await pool.query<any>(
      'SELECT * FROM estimate_items WHERE estimate_id = $1 ORDER BY id ASC',
      [id]
    )
    let items = itemsRes.rows
    if (est.has_options && est.selected_option) {
      items = items.filter(
        (it) => !it.option_type || it.option_type === 'both' || it.option_type === est.selected_option
      )
    }

    const totals = computeDocumentTotals({
      items,
      discount_type: est.discount_type,
      discount: est.discount,
      tax_per_item: est.tax_per_item,
      discount_per_item: est.discount_per_item,
    })

    const nextNum = await getNextDocumentNumber({
      model: 'invoice',
      companyId,
      customerId: est.customer_id,
    })
    const dueDaysSet = await queryOne<{ value: string }>(
      `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'invoice_due_date_days'`,
      [companyId]
    )
    const dueDays = parseInt(dueDaysSet?.value || '7', 10)
    const dueDate = new Date()
    dueDate.setUTCDate(dueDate.getUTCDate() + dueDays)
    const invTemplate = resolveTemplateName('invoice', companyId, null)

    const invoiceId = await withTransaction(async (client) => {
      const ins = await client.query<{ id: number }>(
        `INSERT INTO invoices (
          sequence_number, customer_sequence_number, invoice_date, due_date, invoice_number,
          reference_number, status, paid_status, tax_per_item, discount_per_item, notes,
          discount_type, discount, discount_val, sub_total, total, tax, due_amount,
          sent, viewed, unique_hash, company_id, creator_id, template_name, customer_id,
          project_id, colab_project_slug, colab_project_name,
          exchange_rate, base_discount_val, base_sub_total, base_total, base_tax, base_due_amount,
          currency_id, overdue, created_at, updated_at
        ) VALUES (
          $1,$2,CURRENT_DATE,$3,$4,$5,'DRAFT','UNPAID',$6,$7,$8,$9,$10,$11,$12,$13,$14,$13,
          FALSE,FALSE,$15,$16,$17,$18,$19,$20,$21,$22,$23,$11,$12,$13,$14,$13,$24,FALSE,NOW(),NOW()
        ) RETURNING id`,
        [
          nextNum.sequenceNumber,
          nextNum.customerSequenceNumber,
          dueDate.toISOString().slice(0, 10),
          nextNum.number,
          est.reference_number,
          est.tax_per_item,
          est.discount_per_item,
          est.notes,
          est.discount_type,
          est.discount,
          totals.discount_val,
          totals.sub_total,
          totals.total,
          totals.tax,
          randomHash(20),
          companyId,
          req.user!.id,
          invTemplate,
          est.customer_id,
          est.project_id || null,
          est.colab_project_slug || null,
          est.colab_project_name || null,
          est.exchange_rate || 1,
          est.currency_id || 4,
        ]
      )
      const invId = ins.rows[0].id
      for (const it of items) {
        await client.query(
          `INSERT INTO invoice_items (
            name, description, discount_type, price, quantity, unit_name,
            discount, discount_val, tax, total, invoice_id, item_id, company_id,
            base_price, exchange_rate, base_discount_val, base_tax, base_total, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$4,$14,$8,$9,$10,NOW(),NOW())`,
          [
            it.name,
            it.description,
            it.discount_type || 'fixed',
            it.price,
            it.quantity,
            it.unit_name,
            it.discount,
            it.discount_val || 0,
            it.tax || 0,
            it.total,
            invId,
            it.item_id,
            companyId,
            est.exchange_rate || 1,
          ]
        )
      }

      const convertAct = await client.query<{ value: string }>(
        `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'estimate_convert_action'`,
        [companyId]
      )
      if (convertAct.rows[0]?.value === 'mark_estimate_as_accepted') {
        await client.query(`UPDATE estimates SET status = 'ACCEPTED', updated_at = NOW() WHERE id = $1`, [id])
      }
      return invId
    })

    await copyDocumentAttachments(companyId, 'estimate', id, 'invoice', invoiceId, req.user!.id)
    const invoice = await queryOne('SELECT * FROM invoices WHERE id = $1', [invoiceId])
    res.status(201).json({ data: invoice })
  } catch (err) {
    console.error('[Estimates] Convert error:', err)
    res.status(500).json({ message: 'Failed to convert estimate to invoice.' })
  }
})

estimatesRouter.get('/estimates/:id/send/preview', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const est = await queryOne<any>('SELECT * FROM estimates WHERE id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  if (!est) {
    res.status(404).json({ message: 'Estimate not found' })
    return
  }
  const comp = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [req.companyId])
  const cust = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [est.customer_id])
  const bodySet = await queryOne<{ value: string }>(
    `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'estimate_mail_body'`,
    [req.companyId]
  )
  const body = (bodySet?.value || 'You have received a new estimate from <b>{COMPANY_NAME}</b>.')
    .replace(/\{COMPANY_NAME\}/g, comp?.name || '')
    .replace(/\{ESTIMATE_NUMBER\}/g, est.estimate_number)

  const recipients = [
    cust?.email,
    ...(Array.isArray(cust?.additional_email_recipients) ? cust.additional_email_recipients : []),
  ].filter(Boolean)

  res.json({
    subject: `New Estimate ${est.estimate_number} from ${comp?.name || ''}`,
    body,
    to: recipients,
  })
})

estimatesRouter.post('/estimates/:id/send', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const est = await queryOne<any>('SELECT * FROM estimates WHERE id = $1 AND company_id = $2', [
      id,
      req.companyId,
    ])
    if (!est) {
      res.status(404).json({ message: 'Estimate not found' })
      return
    }
    const b = req.body || {}
    const attachSet = await queryOne<{ value: string }>(
      `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'estimate_email_attachment'`,
      [req.companyId]
    )
    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> | undefined
    if (attachSet?.value === 'YES' || b.attach_pdf) {
      const html = await buildEstimateHtml(id)
      if (html) {
        const pdf = await renderHtmlToPdf(html)
        attachments = [
          { filename: `${est.estimate_number}.pdf`, content: pdf, contentType: 'application/pdf' },
        ]
      }
    }

    const token = randomToken(16)
    const publicLink = `${env.appUrl}/customer/estimates/view/${token}`
    const htmlBody = await renderCompanyEmailHtml({
      companyId: req.companyId!,
      bodyHtml: b.body || '',
      buttonText: 'View Estimate',
      buttonUrl: publicLink,
      showButton: !attachments,
    })

    await sendCompanyEmail({
      token,
      companyId: req.companyId!,
      from: b.from,
      to: b.to,
      subject: b.subject || `Estimate ${est.estimate_number}`,
      html: htmlBody,
      mailableType: 'Crater\\Models\\Estimate',
      mailableId: id,
      attachments,
    })

    await pool.query(
      `UPDATE estimates SET status = CASE WHEN status = 'DRAFT' THEN 'SENT' ELSE status END, updated_at = NOW() WHERE id = $1`,
      [id]
    )
    dispatchWebhookEvent(req.companyId!, 'estimate.sent', { id, estimate_number: est.estimate_number })
    res.json({ success: true })
  } catch (err: any) {
    console.error('[Estimates] Send error:', err)
    res.status(500).json({ message: err?.message || 'Failed to send estimate.' })
  }
})

estimatesRouter.post('/estimates/delete', async (req: AuthRequest, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids : []
  if (ids.length > 0) {
    await deleteDocumentAttachments(req.companyId!, 'estimate', ids)
    await pool.query('DELETE FROM estimates WHERE id = ANY($1::int[]) AND company_id = $2', [
      ids,
      req.companyId,
    ])
  }
  res.json({ success: true })
})

estimatesRouter.delete('/estimates/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  await deleteDocumentAttachments(req.companyId!, 'estimate', [id])
  await pool.query('DELETE FROM estimates WHERE id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  res.json({ success: true })
})
