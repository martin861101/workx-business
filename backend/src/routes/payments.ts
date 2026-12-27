import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { postReceipt, recalculate, lockInvoice, invalid } from '../services/receipts'
import { audit } from '../services/credentials'
import { buildPaymentHtml } from '../pdf/documents'
import { renderHtmlToPdf } from '../pdf/renderer'
import { sendCompanyEmail } from '../services/mail'
import { dispatchWebhookEvent } from '../services/webhooks'
import { randomToken } from '../utils/crypto'
import { renderCompanyEmailHtml } from '../services/emailTemplate'
import { getCustomFieldValues, saveCustomFieldValues } from '../utils/customFields'
import { env } from '../config/env'

export const paymentsRouter = Router()

paymentsRouter.get('/payments', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const search = String(req.query.search || '').trim()
  const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null

  const params: any[] = [companyId]
  let where = 'p.company_id = $1 AND p.reversed_at IS NULL'
  if (customerId) {
    params.push(customerId)
    where += ` AND p.customer_id = $${params.length}`
  }
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (p.payment_number ILIKE $${params.length} OR c.name ILIKE $${params.length})`
  }

  const rows = await pool.query(
    `SELECT p.*,
            pm.name AS payment_mode,
            inv.invoice_number,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
            row_to_json(cur.*) AS currency
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
     LEFT JOIN invoices inv ON inv.id = p.invoice_id
     LEFT JOIN customers c ON c.id = p.customer_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, c.currency_id, 4)
     WHERE ${where}
     ORDER BY p.payment_date DESC, p.id DESC`,
    params
  )
  res.json({ data: rows.rows })
})

paymentsRouter.get('/payments/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const payment = await queryOne<any>(
    `SELECT p.*,
            pm.name AS payment_mode,
            inv.invoice_number,
            json_build_object('id', c.id, 'name', c.name, 'email', c.email, 'additional_email_recipients', c.additional_email_recipients, 'currency_id', c.currency_id) AS customer,
            row_to_json(cur.*) AS currency
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
     LEFT JOIN invoices inv ON inv.id = p.invoice_id
     LEFT JOIN customers c ON c.id = p.customer_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(p.currency_id, c.currency_id, 4)
     WHERE p.id = $1 AND p.company_id = $2`,
    [id, req.companyId]
  )
  if (!payment) {
    res.status(404).json({ message: 'Payment not found' })
    return
  }
  const fields = await getCustomFieldValues('Crater\\Models\\Payment', id, req.companyId!)
  const logs = await pool.query(
    `SELECT * FROM email_logs WHERE mailable_type LIKE '%Payment' AND mailable_id = $1 ORDER BY created_at DESC`,
    [String(id)]
  )
  res.json({
    data: {
      ...payment,
      fields,
      email_logs: logs.rows,
      paymentPdfUrl: `/payments/pdf/${payment.unique_hash}`,
    },
  })
})

paymentsRouter.post('/payments', async (req:AuthRequest,res) => {
  const company=req.companyId!
  if (!req.body?.customer_id) invalid('Customer is required')
  const created=await withTransaction(client=>postReceipt(client,company,req.user!.id,req.body))
  await saveCustomFieldValues('Crater\\Models\\Payment', created.id, company, req.body.customFields)
  dispatchWebhookEvent(company,'payment.created',created)
  res.status(201).json({data:created})
})

// Retain posted receipts and their provider references. A correction reverses
// the original and posts its replacement in the same transaction.
async function correct(req:AuthRequest,res:Response) {
  const company=req.companyId!
  const ids=req.params.id ? [Number(req.params.id)] : req.body?.ids
  if (!Array.isArray(ids) || !ids.length) return res.sendStatus(422)
  const data=await withTransaction(async client=>{
    const rows=(await client.query(`SELECT * FROM payments WHERE company_id=$1 AND id=ANY($2::bigint[])
      AND reversed_at IS NULL ORDER BY invoice_id,id FOR UPDATE`,[company,ids])).rows
    if (rows.length!==ids.length) invalid('Unknown or reversed receipt')
    let replacement
    for (const row of rows) {
      if (row.provider_reference && req.method==='PUT') invalid('Verified payments cannot be overwritten')
      const inv=row.invoice_id ? await lockInvoice(client,company,row.invoice_id) : null
      await client.query('UPDATE payments SET reversed_at=now() WHERE id=$1',[row.id])
      if (inv) await recalculate(client,inv)
      if (req.method==='PUT') {
        const updated={...row,...req.body}
        if (Number(updated.currency_id)!==row.currency_id || updated.invoice_id!==row.invoice_id) {
          updated.conversion_rate=req.body.conversion_rate
          updated.exchange_rate=req.body.exchange_rate
        }
        replacement=await postReceipt(client,company,req.user!.id,updated)
      }
      await audit(req,'payment.correction.approved',{receipt:row.id,replacement:replacement?.id,reason:req.body?.reason},client)
    }
    return replacement
  })
  res.json({success:true,data})
}
paymentsRouter.put('/payments/:id',correct)
paymentsRouter.post('/payments/delete',correct)
paymentsRouter.delete('/payments/:id',correct)

paymentsRouter.get('/payments/:id/send/preview', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const pay = await queryOne<any>('SELECT * FROM payments WHERE id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  if (!pay) {
    res.status(404).json({ message: 'Payment not found' })
    return
  }
  const comp = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [req.companyId])
  const cust = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [pay.customer_id])
  const bodySet = await queryOne<{ value: string }>(
    `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'payment_mail_body'`,
    [req.companyId]
  )
  const recipients = [
    cust?.email,
    ...(Array.isArray(cust?.additional_email_recipients) ? cust.additional_email_recipients : []),
  ].filter(Boolean)

  res.json({
    subject: `Payment Receipt ${pay.payment_number} from ${comp?.name || ''}`,
    body: (bodySet?.value || 'Thank you for your payment.').replace(/\{COMPANY_NAME\}/g, comp?.name || ''),
    to: recipients,
  })
})

paymentsRouter.post('/payments/:id/send', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const pay = await queryOne<any>('SELECT * FROM payments WHERE id = $1 AND company_id = $2', [
      id,
      req.companyId,
    ])
    if (!pay) {
      res.status(404).json({ message: 'Payment not found' })
      return
    }
    const b = req.body || {}
    const html = await buildPaymentHtml(id)
    const attachments = html
      ? [{ filename: `${pay.payment_number}.pdf`, content: await renderHtmlToPdf(html), contentType: 'application/pdf' }]
      : undefined
    const token = randomToken(16)
    const publicLink = `${env.appUrl}/customer/payments/view/${token}`
    const htmlBody = await renderCompanyEmailHtml({
      companyId: req.companyId!,
      bodyHtml: b.body || '',
      buttonText: 'View Payment',
      buttonUrl: publicLink,
      showButton: !attachments,
    })
    await sendCompanyEmail({
      token,
      companyId: req.companyId!,
      from: b.from,
      to: b.to,
      subject: b.subject || `Payment Receipt ${pay.payment_number}`,
      html: htmlBody,
      mailableType: 'Crater\\Models\\Payment',
      mailableId: id,
      attachments,
    })
    res.json({ success: true })
  } catch (err: any) {
    res.status(500).json({ message: err?.message || 'Failed to send payment receipt.' })
  }
})

// Payment Methods
paymentsRouter.get('/payment-methods', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    'SELECT * FROM payment_methods WHERE company_id = $1 ORDER BY id ASC',
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

paymentsRouter.post('/payment-methods', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    `INSERT INTO payment_methods (name, company_id, type, active, created_at, updated_at)
     VALUES ($1,$2,'GENERAL',TRUE,NOW(),NOW()) RETURNING *`,
    [req.body?.name, req.companyId]
  )
  res.status(201).json({ data: row })
})

paymentsRouter.put('/payment-methods/:id', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    'UPDATE payment_methods SET name=$1, updated_at=NOW() WHERE id=$2 AND company_id=$3 RETURNING *',
    [req.body?.name, parseInt(String(req.params.id), 10), req.companyId]
  )
  res.json({ data: row })
})

paymentsRouter.delete('/payment-methods/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM payment_methods WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})
