import { createHmac, timingSafeEqual } from 'crypto'
import { Router, type ErrorRequestHandler } from 'express'
import { env } from '../config/env'
import { pool, queryOne, withTransaction } from '../db/pool'
import { credential } from './credentials'
import { collectible, lockInvoice, postReceipt, invalid } from './receipts'
import { randomToken } from '../utils/crypto'
import { paymentNotice, paymentPage } from './paymentPage'
import { dispatchWebhookEvent } from './webhooks'

export const checkoutRouter=Router()

export async function provider(company:number,path:string,body?:object) {
  const key=await credential(company,'paystack')
  if (!key) invalid('Paystack is not configured')
  const result=await fetch('https://api.paystack.co/'+path,{
    method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined
  })
  if (!result.ok) invalid('Paystack request failed')
  const data=await result.json()
  if (data.status!==true) invalid('Provider did not confirm request')
  return data
}

export async function invoiceCheckout(inv: any) {
  const unavailable = {payment_url: null, payment_preview_url: null, payment_paused: false}
  if (!['DRAFT','SENT','VIEWED','OVERDUE'].includes(inv.status) || inv.paid_status === 'PAID' ||
      !inv.unique_hash || !(inv.due_amount > 0)) return unavailable
  const configured = await queryOne(
    `SELECT 1 FROM company_credentials c
     LEFT JOIN company_settings s ON s.company_id=c.company_id AND s.option='paystack_invoice_button'
     WHERE c.company_id=$1 AND c.name='paystack' AND COALESCE(s.value,'YES')='YES'`, [inv.company_id])
  if (!configured) return unavailable
  if (!env.checkoutEnabled) return {...unavailable, payment_paused: true}
  // The PDF keeps the same link through issuance. Only an issued invoice can collect payment.
  const url = env.appUrl + '/pay/' + encodeURIComponent(inv.unique_hash)
  return inv.status === 'DRAFT' ? {...unavailable, payment_preview_url: url} : {...unavailable, payment_url: url}
}

const checkoutError: ErrorRequestHandler = (error, req, res, next) => {
  if (error.status !== 422 || (req.method === 'POST' && req.accepts('json','html') !== 'html')) return next(error)
  res.status(422).type('html').send(paymentNotice('Payment unavailable',
    'Reopen your invoice link to check the latest balance. If you still need help, contact the sender.'))
}

checkoutRouter.all(['/pay/:hash','/invoices/pay/:hash','/payments/pay/:hash'],async(req,res)=>{
  if (!['GET','POST'].includes(req.method)) return res.sendStatus(405)
  res.set('Cache-Control','no-store')
  const invoice=await queryOne(`SELECT i.id,i.company_id,i.status,i.paid_status,i.due_amount,c.name AS company_name
    FROM invoices i JOIN companies c ON c.id=i.company_id WHERE i.unique_hash=$1 OR EXISTS
    (SELECT 1 FROM email_logs e WHERE e.token=$1 AND e.mailable_type LIKE '%Invoice' AND e.mailable_id=i.id::text)`,[req.params.hash])
  if (!invoice) return res.status(404).type('html').send(paymentNotice('Invoice not found',
    'Check the link in your invoice or ask the sender for a new one.'))
  const confirm=req.method==='POST'
  if (!confirm && invoice.status === 'DRAFT') {
    return res.status(409).type('html').send(paymentNotice('Invoice not yet issued',
      'Payment will be available once the sender issues this invoice.'))
  }
  if (!confirm && invoice.paid_status === 'PAID' && invoice.due_amount === 0) {
    return res.status(422).type('html').send(paymentNotice('Invoice paid',
      'This invoice has been paid in full. No further payment is needed.', true))
  }
  const {inv,due,reference}=await withTransaction(async db=>{
    const inv=await lockInvoice(db,invoice.company_id,invoice.id)
    const due=await collectible(db,inv)
    const reference='ct-'+randomToken(20)
    if (confirm) {
      if (!env.checkoutEnabled || !inv.email || !(await invoiceCheckout(inv)).payment_url) invalid('Checkout unavailable')
      if (Number(req.body?.amount)!==due || req.body?.currency!==inv.code) invalid('Balance changed. Reload to confirm.')
      await db.query('INSERT INTO paystack_checkouts(reference,company_id,invoice_id,currency,amount) VALUES($1,$2,$3,$4,$5)',
        [reference,inv.company_id,inv.id,inv.code,due])
    }
    return {inv,due,reference}
  })
  if (!confirm) {
    const enabled = Boolean(inv.email && (await invoiceCheckout(inv)).payment_url)
    return res.type('html').send(await paymentPage(inv, invoice.company_name, due, enabled))
  }
  const {data}=await provider(inv.company_id,'transaction/initialize',{email:inv.email,amount:due,currency:inv.code,
    reference,callback_url:env.paystackCallbackUrl})
  if (data.reference!==reference || new URL(data.authorization_url).origin!=='https://checkout.paystack.com') return res.sendStatus(502)
  res.redirect(303,data.authorization_url)
})
checkoutRouter.use(checkoutError)

checkoutRouter.post('/paystack-bridge',async(req,res)=>{
  if (req.body?.event!=='charge.success') return res.sendStatus(200)
  const notice=req.body.data
  const ref=notice?.reference
  if (typeof ref!=='string' || !/^[a-zA-Z0-9._-]{1,255}$/.test(ref)) return res.sendStatus(400)
  const tx=await queryOne('SELECT * FROM paystack_checkouts WHERE reference=$1',[ref])
  const signature=Buffer.from(req.get('x-paystack-signature') || '','hex')
  if (signature.length!==64) return res.sendStatus(401)
  const companies=tx ? [tx] : (await pool.query("SELECT company_id FROM company_credentials WHERE name='paystack'")).rows
  let company
  for (const candidate of companies) {
    const key=await credential(candidate.company_id,'paystack')
    if (key && timingSafeEqual(signature,createHmac('sha512',key).update((req as any).rawBody).digest())) {
      company=candidate.company_id
      break
    }
  }
  if (!company) return res.sendStatus(401)
  if (!tx) {
    await pool.query("INSERT INTO payment_reviews VALUES($1,$2,'Unbound provider payment',now()) ON CONFLICT DO NOTHING",[company,ref])
    return res.sendStatus(200)
  }
  if (tx.status!=='pending') return res.sendStatus(200)
  const verified=(await provider(company,'transaction/verify/'+encodeURIComponent(ref))).data
  const receipt=await withTransaction(async db=>{
    const current=(await db.query('SELECT * FROM paystack_checkouts WHERE reference=$1 FOR UPDATE',[ref])).rows[0]
    if (current.status!=='pending') return
    const inv=await lockInvoice(db,company,tx.invoice_id)
    let reason=''
    if (![notice,verified].every(p=>p?.reference===ref && p.status==='success' && p.amount===tx.amount && p.currency===tx.currency)
        || inv.code!==tx.currency) reason='Provider amount, reference, status or currency mismatch'
    else {
      try { if (await collectible(db,inv)!==tx.amount) reason='Balance changed' }
      catch (err:any) { if (!err.publicMessage) throw err; reason=err.publicMessage }
    }
    await db.query('UPDATE paystack_checkouts SET status=$1,review_reason=$2,updated_at=now() WHERE reference=$3',
      [reason?'review':'paid',reason||null,ref])
    if (reason) return
    return postReceipt(db,company,null,{amount:tx.amount,invoice_id:inv.id,customer_id:inv.customer_id,fees:verified.fees,
      settlement_currency:verified.settlement_currency,settlement_amount:verified.settlement_amount,notes:'Paystack'},ref)
  })
  if (receipt) dispatchWebhookEvent(company,'invoice.paid',{invoice_id:receipt.invoice_id,amount:receipt.amount})
  res.sendStatus(200)
})
