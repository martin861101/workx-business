import fs from 'fs'
import path from 'path'
import { bankFields } from './company'
import { invoiceCheckout } from '../services/paystack'
import { authAdminOrApiKey, AuthRequest } from '../middleware/auth'
import { Router, Request, Response } from 'express'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import {
  buildEstimateHtml,
  buildInvoiceHtml,
  buildPaymentHtml,
  buildProjectHtml,
} from '../pdf/documents'
import { renderHtmlToPdf } from '../pdf/renderer'
import { sendCompanyEmail } from '../services/mail'
import { dispatchWebhookEvent } from '../services/webhooks'
import { escapeHtml, formatMoney } from '../utils/money'
import { getEmailAndLinkStyleConfig } from '../services/emailTemplate'
import { colabFetchJson,colabFetchRaw, getCompanyColabConfig } from '../services/colab'
import { getDocumentAttachments } from './attachments'

export const publicPdfRouter = Router()

// A document hash only shares an issued document. Draft previews require
// an authenticated staff session and the explicitly selected issuing company.
publicPdfRouter.get(['/:kind/pdf/:hash','/attachments/:hash'],async(req:AuthRequest,res,next)=>{
  let kind=String(req.params.kind || '')
  let id,company
  if (!kind) {
    const att=await queryOne('SELECT document_type,document_id,company_id FROM document_attachments WHERE unique_hash=$1',[req.params.hash])
    if (!att) return res.sendStatus(404)
    kind=att.document_type+'s'
    id=att.document_id
    company=att.company_id
  }
  if (!['invoices','estimates','payments','projects'].includes(kind)) return res.sendStatus(404)
  const doc=await queryOne(`SELECT * FROM ${kind} WHERE ${id?'id':'unique_hash'}=$1`,[id||req.params.hash])
  if (!doc || (company && doc.company_id!==company) || doc.reversed_at) return res.sendStatus(404)
  if (kind==='payments' || (kind!=='projects' && ['SENT','VIEWED','COMPLETED','OVERDUE','ACCEPTED','REJECTED'].includes(doc.status))) return next()
  const original=req.url
  // Authorize the document resource without dropping the selected company from the query.
  req.url = original.replace(/^[^?]+/, '/' + kind)
  await authAdminOrApiKey(req,res,()=>{
    req.url=original
    if (req.companyId!==doc.company_id || (kind==='projects' && req.user?.role==='billing')) return res.sendStatus(403)
    next()
  })
})

publicPdfRouter.get('/invoices/pdf/:hash', async (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'private, no-store')
    const legacy=await queryOne(`SELECT i.id FROM invoices i WHERE unique_hash=$1 AND status<>'DRAFT' AND banking_snapshot IS NULL`,[req.params.hash])
    if (legacy) {
      const media=await queryOne(`SELECT id,file_name FROM media WHERE model_type LIKE '%Invoice' AND model_id=$1
        AND collection_name IN ('invoice','invoice_pdf','pdf') AND mime_type='application/pdf' ORDER BY id DESC LIMIT 1`,[legacy.id])
      if (media && path.basename(media.file_name)===media.file_name) {
        const file=path.resolve(env.storageDir,'uploads',String(media.id),media.file_name)
        if (fs.existsSync(file)) return res.sendFile(file)
      }
      return res.status(409).send('Original invoice requires review before regeneration.')
    }
    const html = await buildInvoiceHtml(String(req.params.hash))
    if (!html) {
      res.status(404).send('Invoice not found')
      return
    }
    const pdf = await renderHtmlToPdf(html)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="invoice-${req.params.hash}.pdf"`)
    res.send(pdf)
  } catch (err) {
    console.error('[PDF] Invoice PDF error:', err)
    res.status(500).send('Failed to generate PDF')
  }
})

publicPdfRouter.get('/estimates/pdf/:hash', async (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'private, no-store')
    const html = await buildEstimateHtml(String(req.params.hash))
    if (!html) {
      res.status(404).send('Estimate not found')
      return
    }
    const pdf = await renderHtmlToPdf(html)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="estimate-${req.params.hash}.pdf"`)
    res.send(pdf)
  } catch (err) {
    console.error('[PDF] Estimate PDF error:', err)
    res.status(500).send('Failed to generate PDF')
  }
})

publicPdfRouter.get('/payments/pdf/:hash', async (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'private, no-store')
    const html = await buildPaymentHtml(String(req.params.hash))
    if (!html) {
      res.status(404).send('Payment not found')
      return
    }
    const pdf = await renderHtmlToPdf(html)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="payment-${req.params.hash}.pdf"`)
    res.send(pdf)
  } catch (err) {
    console.error('[PDF] Payment PDF error:', err)
    res.status(500).send('Failed to generate PDF')
  }
})

publicPdfRouter.get('/projects/pdf/:hash', async (req: Request, res: Response) => {
  try {
    const project = await queryOne<any>('SELECT * FROM projects WHERE unique_hash = $1', [
      req.params.hash,
    ])
    if (!project) {
      res.status(404).send('Project not found')
      return
    }

    // Check if an uploaded PDF exists in media table
    const media = await queryOne<{ id: number; file_name: string }>(
      `SELECT id, file_name FROM media
       WHERE model_type LIKE '%Project' AND model_id = $1 AND collection_name = 'project_details'
       ORDER BY id DESC LIMIT 1`,
      [project.id]
    )
    if (media) {
      const uploadedPath = path.join(env.storageDir, 'uploads', String(media.id), media.file_name)
      if (fs.existsSync(uploadedPath)) {
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Disposition', `inline; filename="${media.file_name}"`)
        fs.createReadStream(uploadedPath).pipe(res)
        return
      }
    }

    const html = await buildProjectHtml(project.id)
    if (!html) {
      res.status(404).send('Project details unavailable')
      return
    }
    const pdf = await renderHtmlToPdf(html)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="project-${project.unique_hash}.pdf"`)
    res.send(pdf)
  } catch (err) {
    console.error('[PDF] Project PDF error:', err)
    res.status(500).send('Failed to generate project PDF')
  }
})

publicPdfRouter.get('/attachments/:hash', async (req: Request, res: Response) => {
  try {
    const att = await queryOne<any>('SELECT * FROM document_attachments WHERE unique_hash = $1', [
      req.params.hash,
    ])
    if (!att) {
      res.status(404).send('Attachment not found')
      return
    }
    const forceDownload = req.query.download === '1'

    if (att.source === 'colab') {
      const cfg = await getCompanyColabConfig(att.company_id)
      if (!cfg) {
        res.status(503).send('Hookitup Colab connection is unavailable for this company.')
        return
      }
      const metadata=await colabFetchJson(cfg,`/projects/${encodeURIComponent(att.colab_project_slug)}/files/${att.colab_file_id}`,
        {headers:{'X-Shared-File':'1'}})
      if (!metadata.file?.shared) return res.sendStatus(403)
      if (metadata.file.sourceType==='external') return res.redirect(302,metadata.file.externalUrl)
      const dl = forceDownload ? '?download=1' : ''
      const upstream = await colabFetchRaw(
        cfg,
        `/projects/${encodeURIComponent(String(att.colab_project_slug))}/files/${att.colab_file_id}/content${dl}`,
        { timeoutMs: 60000,headers:{'X-Shared-File':'1'} }
      )
      const buf = Buffer.from(await upstream.arrayBuffer())
      res.setHeader('Content-Type', upstream.headers.get('content-type') || att.mime_type || 'application/octet-stream')
      const cdisp = upstream.headers.get('content-disposition')
      if (cdisp) res.setHeader('Content-Disposition', cdisp)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.send(buf)
      return
    }

    const root = path.resolve(env.storageDir, 'uploads', 'attachments')
    const abs = path.resolve(root, String(att.storage_path || ''))
    if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs)) {
      res.status(404).send('Attachment file missing on disk')
      return
    }
    const safeInline = new Set([
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
    ])
    const baseMime = String(att.mime_type || 'application/octet-stream').split(';')[0].trim().toLowerCase()
    const canInline = !forceDownload && safeInline.has(baseMime)
    const dispName = String(att.file_name || att.title || 'attachment').replace(/["\r\n\\]/g, '_')
    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream')
    res.setHeader('Content-Disposition', `${canInline ? 'inline' : 'attachment'}; filename="${dispName}"`)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    fs.createReadStream(abs).pipe(res)
  } catch (err) {
    console.error('[Attachments] Serve error:', err)
    res.status(500).send('Failed to serve attachment')
  }
})

// Estimate dual-option selection callback
publicPdfRouter.route('/estimates/:hash/choose-option/:option').get((_req,res)=>{res.type('html').send('<form method="post"><button>Confirm this estimate option</button></form>')}).post(async (req: Request, res: Response) => {
  try {
    const rawOpt = String(req.params.option)
    let selectedOption: 'option_1' | 'option_2' | null = null
    if (['1', 'option_1', 'option1'].includes(rawOpt)) selectedOption = 'option_1'
    else if (['2', 'option_2', 'option2'].includes(rawOpt)) selectedOption = 'option_2'

    if (!selectedOption) {
      res.status(404).send('Invalid option selection.')
      return
    }

    const estimate = await queryOne<any>('SELECT * FROM estimates WHERE unique_hash = $1', [
      req.params.hash,
    ])
    if (!estimate?.has_options || !['SENT','VIEWED'].includes(estimate.status)) {
      res.status(404).send('Estimate not found.')
      return
    }

    // Expiry check
    if (estimate.expiry_date) {
      const exp = new Date(estimate.expiry_date)
      exp.setUTCHours(23, 59, 59, 999)
      if (exp < new Date()) {
        res.status(200).send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Quote Expired</title>
<style>body{font-family:system-ui,sans-serif;background:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:36px;max-width:460px;text-align:center;box-shadow:0 10px 25px rgba(0,0,0,.05);}
h1{color:#0f172a;font-size:22px;margin:0 0 8px;}p{color:#64748b;font-size:14px;}</style></head>
<body><div class="card"><h1>Estimate Expired</h1><p>Quote <strong>${escapeHtml(estimate.estimate_number)}</strong> has expired. Please contact us for an updated quote.</p></div></body></html>`)
        return
      }
    }

    const isFirstSelection =
      estimate.selected_option !== selectedOption || estimate.status !== 'ACCEPTED'

    await pool.query(
      `UPDATE estimates SET selected_option = $1, selected_option_at = NOW(), status = 'ACCEPTED', updated_at = NOW()
       WHERE id = $2`,
      [selectedOption, estimate.id]
    )

    const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [estimate.company_id])
    const customer = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [estimate.customer_id])
    const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
      estimate.currency_id || customer?.currency_id || 4,
    ])
    const itemsRes = await pool.query<any>(
      `SELECT * FROM estimate_items WHERE estimate_id = $1 AND (option_type IS NULL OR option_type = 'both' OR option_type = $2) ORDER BY id ASC`,
      [estimate.id, selectedOption]
    )

    const optionTitle =
      selectedOption === 'option_1'
        ? estimate.option1_title || 'Option 1'
        : estimate.option2_title || 'Option 2'
    const optionDescription =
      selectedOption === 'option_1' ? estimate.option1_description : estimate.option2_description
    const optionTotal = itemsRes.rows.reduce((s, i) => s + Number(i.total || 0), 0)

    if (isFirstSelection) {
      const notifSetting = await queryOne<{ value: string }>(
        `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'notification_email'`,
        [estimate.company_id]
      )
      const notifyEmail = notifSetting?.value || customer?.email
      if (notifyEmail) {
        sendCompanyEmail({
          companyId: estimate.company_id,
          to: notifyEmail,
          subject: `Estimate ${estimate.estimate_number}: ${optionTitle} Selected`,
          html: `<p><strong>${escapeHtml(customer?.name || 'Client')}</strong> selected <strong>${escapeHtml(optionTitle)}</strong> on estimate <strong>${escapeHtml(estimate.estimate_number)}</strong> (${formatMoney(optionTotal, currency)}).</p>`,
        }).catch((err) => console.error('[OptionSelect] Email failed:', err))
      }

      dispatchWebhookEvent(estimate.company_id, 'estimate.option_selected', {
        estimate_id: estimate.id,
        estimate_number: estimate.estimate_number,
        selected_option: selectedOption,
        option_title: optionTitle,
        option_total: optionTotal,
      })
    }

    res.send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Option Confirmed</title>
<style>
  body{font-family:Inter,system-ui,sans-serif;background:linear-gradient(135deg,#f8fafc,#eef2ff);margin:0;padding:24px;min-height:100vh;display:flex;align-items:center;justify-content:center;}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;max-width:560px;width:100%;padding:32px;box-shadow:0 20px 45px rgba(15,23,42,.08);}
  .badge{display:inline-block;padding:5px 12px;border-radius:999px;background:#dcfce7;color:#15803d;font-weight:700;font-size:12px;margin-bottom:12px;}
  h1{margin:0 0 6px;font-size:24px;color:#0f172a;}
  .sub{color:#64748b;font-size:14px;margin-bottom:20px;}
  .box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin-bottom:20px;}
  .total{font-size:20px;font-weight:800;color:#4c13db;margin-top:8px;}
  .btn{display:inline-block;padding:10px 18px;background:#4c13db;color:#fff;text-decoration:none;border-radius:10px;font-weight:600;font-size:14px;}
</style></head>
<body>
  <div class="card">
    <div class="badge">✓ Selection Confirmed</div>
    <h1>Thank You, ${escapeHtml(customer?.name || 'Valued Client')}!</h1>
    <p class="sub">Your selection for quote <strong>${escapeHtml(estimate.estimate_number)}</strong> from <strong>${escapeHtml(company?.name || 'us')}</strong> has been recorded.</p>
    <div class="box">
      <div style="font-size:12px;text-transform:uppercase;color:#64748b;font-weight:700;">Selected Option</div>
      <div style="font-size:17px;font-weight:700;color:#0f172a;margin-top:4px;">${escapeHtml(optionTitle)}</div>
      ${optionDescription ? `<p style="color:#475569;font-size:13px;margin:6px 0 0;">${escapeHtml(optionDescription)}</p>` : ''}
      <div class="total">${formatMoney(optionTotal, currency)}</div>
    </div>
    <a class="btn" href="${env.appUrl}/estimates/pdf/${estimate.unique_hash}">View Updated Quote PDF</a>
  </div>
</body></html>`)
  } catch (err) {
    console.error('[OptionSelect] Error:', err)
    res.status(500).send('Failed to confirm option.')
  }
})

// Email-log token public document lookup (used by InvoicePublicPage)
publicPdfRouter.get('/customer/invoices/:token', async (req: Request, res: Response) => {
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Invoice'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).json({ error: 'Invalid link' })
    return
  }
  const invoice = await queryOne<any>('SELECT * FROM invoices WHERE id = $1', [
    parseInt(log.mailable_id, 10),
  ])
  if (!invoice || ['DRAFT','VOID'].includes(invoice.status)) {
    res.status(404).json({ error: 'Invoice not found' })
    return
  }

  // Mark viewed on first view
  if (!invoice.viewed) {
    await pool.query(
      `UPDATE invoices SET viewed = TRUE, status = CASE WHEN status = 'SENT' THEN 'VIEWED' ELSE status END, updated_at = NOW() WHERE id = $1`,
      [invoice.id]
    )
    dispatchWebhookEvent(invoice.company_id, 'invoice.viewed', {
      invoice_id: invoice.id,
      invoice_number: invoice.invoice_number,
    })
  }

  const company = await queryOne<any>('SELECT id, name, slug, logo FROM companies WHERE id = $1', [
    invoice.company_id,
  ])
  const logoMedia = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
    [invoice.company_id]
  )
  const customer = await queryOne<any>('SELECT id, name, email, currency_id FROM customers WHERE id = $1', [
    invoice.customer_id,
  ])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    invoice.currency_id || customer?.currency_id || 4,
  ])
  const itemsRes = await pool.query('SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC', [
    invoice.id,
  ])
  const styling = await getEmailAndLinkStyleConfig(invoice.company_id)
  const attachments = await getDocumentAttachments(invoice.company_id, 'invoice', invoice.id)

  res.json({
    data: {
      ...invoice,
      formatted_notes: invoice.notes || '',
      company: company
        ? {
            ...company,
            logo_url: logoMedia ? `/storage/uploads/${logoMedia.id}/${logoMedia.file_name}` : null,
          }
        : null,
      customer,
      currency,
      items: itemsRes.rows,
      attachments: attachments.map((a) => ({
        id: a.id,
        title: a.title,
        source: a.source,
        file_name: a.file_name,
        size_bytes: a.size_bytes,
        url: a.downloadUrl,
      })),
      styling,
      invoicePdfUrl: `/invoices/pdf/${invoice.unique_hash}`,
      bank_labels:bankFields,
      ...await invoiceCheckout(invoice),
    },
  })
})

publicPdfRouter.get('/customer/estimates/:token', async (req: Request, res: Response) => {
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Estimate'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).json({ error: 'Invalid link' })
    return
  }
  const estimate = await queryOne<any>('SELECT * FROM estimates WHERE id = $1', [
    parseInt(log.mailable_id, 10),
  ])
  if (!estimate || estimate.status==='DRAFT') {
    res.status(404).json({ error: 'Estimate not found' })
    return
  }
  const company = await queryOne<any>('SELECT id, name, slug, logo FROM companies WHERE id = $1', [
    estimate.company_id,
  ])
  const logoMedia = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
    [estimate.company_id]
  )
  const customer = await queryOne<any>('SELECT id, name, email, currency_id FROM customers WHERE id = $1', [
    estimate.customer_id,
  ])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    estimate.currency_id || customer?.currency_id || 4,
  ])
  const itemsRes = await pool.query('SELECT * FROM estimate_items WHERE estimate_id = $1 ORDER BY id ASC', [
    estimate.id,
  ])
  const styling = await getEmailAndLinkStyleConfig(estimate.company_id)
  const attachments = await getDocumentAttachments(estimate.company_id, 'estimate', estimate.id)

  res.json({
    data: {
      ...estimate,
      formatted_notes: estimate.notes || '',
      company: company
        ? {
            ...company,
            logo_url: logoMedia ? `/storage/uploads/${logoMedia.id}/${logoMedia.file_name}` : null,
          }
        : null,
      customer,
      currency,
      items: itemsRes.rows,
      attachments: attachments.map((a) => ({
        id: a.id,
        title: a.title,
        source: a.source,
        file_name: a.file_name,
        size_bytes: a.size_bytes,
        url: a.downloadUrl,
      })),
      styling,
      estimatePdfUrl: `/estimates/pdf/${estimate.unique_hash}`,
    },
  })
})

publicPdfRouter.get('/customer/payments/:token', async (req: Request, res: Response) => {
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Payment'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).json({ error: 'Invalid link' })
    return
  }
  const payment = await queryOne<any>(
    `SELECT p.*, pm.name AS payment_mode, inv.invoice_number
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
     LEFT JOIN invoices inv ON inv.id = p.invoice_id
     WHERE p.id = $1`,
    [parseInt(log.mailable_id, 10)]
  )
  if (!payment || payment.reversed_at) {
    res.status(404).json({ error: 'Payment not found' })
    return
  }
  const company = await queryOne<any>('SELECT id, name, slug, logo FROM companies WHERE id = $1', [
    payment.company_id,
  ])
  const logoMedia = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
    [payment.company_id]
  )
  const customer = await queryOne<any>('SELECT id, name, email, currency_id FROM customers WHERE id = $1', [
    payment.customer_id,
  ])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    payment.currency_id || customer?.currency_id || 4,
  ])
  const styling = await getEmailAndLinkStyleConfig(payment.company_id)

  res.json({
    data: {
      ...payment,
      formatted_notes: payment.notes || '',
      company: company
        ? {
            ...company,
            logo_url: logoMedia ? `/storage/uploads/${logoMedia.id}/${logoMedia.file_name}` : null,
          }
        : null,
      customer,
      currency,
      styling,
      paymentPdfUrl: `/payments/pdf/${payment.unique_hash}`,
    },
  })
})

publicPdfRouter.get('/customer/invoices/view/:token', async (req: Request, res: Response) => {
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Invoice'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).send('Link expired or invalid')
    return
  }
  const inv = await queryOne<any>('SELECT id, unique_hash FROM invoices WHERE id = $1', [
    parseInt(log.mailable_id, 10),
  ])
  if (!inv) {
    res.status(404).send('Invoice not found')
    return
  }
  res.redirect('/invoices/pdf/'+encodeURIComponent(inv.unique_hash))
})

publicPdfRouter.get('/customer/estimates/view/:token', async (req: Request, res: Response) => {
  res.set('Cache-Control', 'private, no-store')
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Estimate'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).send('Link expired or invalid')
    return
  }
  if (!await queryOne("SELECT 1 FROM estimates WHERE id=$1 AND status IN ('SENT','VIEWED','ACCEPTED','REJECTED')",[log.mailable_id])) return res.sendStatus(404)
  const html = await buildEstimateHtml(parseInt(log.mailable_id, 10))
  if (!html) {
    res.status(404).send('Estimate not found')
    return
  }
  const pdf = await renderHtmlToPdf(html)
  res.setHeader('Content-Type', 'application/pdf')
  res.send(pdf)
})

publicPdfRouter.get('/customer/payments/view/:token', async (req: Request, res: Response) => {
  res.set('Cache-Control', 'private, no-store')
  const log = await queryOne<any>(
    `SELECT * FROM email_logs WHERE token = $1 AND mailable_type LIKE '%Payment'`,
    [req.params.token]
  )
  if (!log) {
    res.status(404).send('Link expired or invalid')
    return
  }
  if (!await queryOne('SELECT 1 FROM payments WHERE id=$1 AND reversed_at IS NULL',[log.mailable_id])) return res.sendStatus(404)
  const html = await buildPaymentHtml(parseInt(log.mailable_id, 10))
  if (!html) {
    res.status(404).send('Payment not found')
    return
  }
  const pdf = await renderHtmlToPdf(html)
  res.setHeader('Content-Type', 'application/pdf')
  res.send(pdf)
})
