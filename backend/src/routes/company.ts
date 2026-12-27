import { Router } from 'express'
import { AuthRequest } from '../middleware/auth'
import { pool, queryOne, withTransaction } from '../db/pool'
import { audit } from '../services/credentials'
import { provider } from '../services/paystack'
import { encryptJson } from '../utils/crypto'
import { env } from '../config/env'

export const companyRouter=Router()
export const bankFields={
  holder:'Account holder',bank:'Bank name',account:'Account number',type:'Account type',
  branch:'Branch code',swift:'SWIFT/BIC',iban:'IBAN',instructions:'Payment instructions'
}

companyRouter.get('/banking',async(req:AuthRequest,res)=>{
  const company=await queryOne('SELECT banking FROM companies WHERE id=$1',[req.companyId])
  const legacy=await pool.query(`SELECT id,invoice_number FROM invoices WHERE company_id=$1
    AND status<>'DRAFT' AND banking_snapshot IS NULL ORDER BY id DESC`,[req.companyId])
  res.json({details:company?.banking,fields:bankFields,legacy:legacy.rows})
})

companyRouter.put(['/banking','/banking/:invoice'],async(req:AuthRequest,res)=>{
  const fields=Object.keys(bankFields).map(k=>[k,String(req.body?.[k]??'').trim()]).filter(([,v])=>v)
  const details=Object.fromEntries(fields)
  const id=req.params.invoice
  if (id && req.body?.confirmed!==true) return res.sendStatus(422)
  const updated=await withTransaction(async db=>{
    const result=id ? await db.query(`UPDATE invoices SET banking_snapshot=$1 WHERE id=$2 AND company_id=$3
      AND banking_snapshot IS NULL AND status<>'DRAFT'`,[details,id,req.companyId])
      : await db.query('UPDATE companies SET banking=$1,updated_at=now() WHERE id=$2',[details,req.companyId])
    if (result.rowCount) await audit(req,id?'banking.legacy-confirmed':'banking.updated',{invoice:id,fields:Object.keys(details)},db)
    return result.rowCount
  })
  res.sendStatus(updated?200:404)
})

companyRouter.get('/credentials',async(req:AuthRequest,res)=>{
  const rows=await pool.query('SELECT name,updated_at FROM company_credentials WHERE company_id=$1',[req.companyId])
  res.json({data:rows.rows,checkoutEnabled:env.checkoutEnabled})
})
companyRouter.put('/credentials/paystack',async(req:AuthRequest,res)=>{
  const value=String(req.body?.value||'').trim()
  if (!value) return res.sendStatus(422)
  await withTransaction(async db=>{
    await db.query(`INSERT INTO company_credentials(company_id,name,ciphertext) VALUES($1,'paystack',$2)
      ON CONFLICT(company_id,name) DO UPDATE SET ciphertext=excluded.ciphertext,updated_at=now()`,[req.companyId,encryptJson(value)])
    await audit(req,'paystack.updated',{},db)
  })
  res.sendStatus(204)
})
companyRouter.delete('/credentials/paystack',async(req:AuthRequest,res)=>{
  await withTransaction(async db=>{
    await db.query("DELETE FROM company_credentials WHERE company_id=$1 AND name='paystack'",[req.companyId])
    await audit(req,'paystack.removed',{},db)
  })
  res.sendStatus(204)
})
companyRouter.post('/credentials/paystack/test',async(req:AuthRequest,res)=>{
  await provider(req.companyId!,'transaction?perPage=1')
  res.json({ok:true})
})

// Historical imports may have no provider reference. Never infer a match from a document number.
companyRouter.post('/payment-reviews',async(req:AuthRequest,res)=>{
  const company=req.companyId!
  const page=Math.max(1,Number(req.body?.page)||1)
  const {data,meta}=await provider(company,'transaction?perPage=100&page='+page)
  for (const tx of data) {
    const local=await pool.query(`SELECT p.*,cur.code,i.currency_id AS invoice_currency,i.exchange_rate AS invoice_rate,
      i.id AS linked,coalesce(co.invoice_id,t.invoice_id) AS bound FROM payments p
      LEFT JOIN transactions t ON t.id=p.transaction_id AND t.company_id=p.company_id
      LEFT JOIN paystack_checkouts co ON co.reference=p.provider_reference AND co.company_id=p.company_id
      LEFT JOIN currencies cur ON cur.id=p.currency_id LEFT JOIN invoices i ON i.id=p.invoice_id AND i.company_id=p.company_id
      WHERE p.company_id=$1 AND (p.provider_reference=$2 OR t.transaction_id=$2) AND p.reversed_at IS NULL`,[company,tx.reference])
    const p=local.rows[0]
    const reason=tx.status!=='success' ? 'Review outstanding or failed checkout' :
      !p ? 'Missing or unbound receipt' : local.rowCount!==1 ? 'Duplicate receipt' :
      !p.linked || p.linked!==p.bound ? 'Invoice mismatch' :
      p.amount!==tx.amount || p.code!==tx.currency ? 'Payment amount or currency mismatch' :
      !p.invoice_rate || !p.exchange_rate || !p.conversion_rate || !p.applied_amount ? 'Missing historical rate or allocation' : null
    if (reason) await pool.query('INSERT INTO payment_reviews(company_id,reference,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [company,tx.reference,reason])
  }
  res.json({page,pages:meta?.pageCount||1})
})
// A dismissal applies only to the reviewed amounts, rates and allocations.
const invoiceReviews = `
  SELECT * FROM (
    SELECT 'Invoice '||i.invoice_number AS reference, 'Check rates, allocations, balance or overpayment' AS reason,
      jsonb_build_object('invoice_id',i.id,'customer',i.customer_id,'currency',i.currency_id,
        'rate',i.exchange_rate,'total',i.total,'due',i.due_amount,
        'receipts',jsonb_agg(jsonb_build_array(p.id,p.company_id,p.customer_id,p.currency_id,p.amount,
          p.conversion_rate,p.exchange_rate,p.applied_amount) ORDER BY p.id)) AS state
      FROM invoices i LEFT JOIN payments p ON p.invoice_id=i.id AND p.reversed_at IS NULL
      WHERE i.company_id=$1 AND i.status<>'DRAFT' GROUP BY i.id
      HAVING i.exchange_rate IS NULL OR i.exchange_rate<=0 OR i.total-coalesce(sum(p.applied_amount),0)<>i.due_amount
      OR sum(p.applied_amount)>i.total OR bool_or(p.id IS NOT NULL AND (p.company_id<>i.company_id
        OR p.customer_id<>i.customer_id OR p.conversion_rate IS NULL OR p.exchange_rate IS NULL
        OR p.applied_amount IS NULL OR abs(p.exchange_rate-i.exchange_rate*p.conversion_rate)>0.000001
        OR p.applied_amount<>round(p.amount*p.conversion_rate*power(10::numeric,
          (SELECT precision FROM currencies WHERE id=i.currency_id)-(SELECT precision FROM currencies WHERE id=p.currency_id)))))
  ) AS flagged
  WHERE NOT EXISTS (SELECT 1 FROM audit_events a WHERE a.company_id=$1
    AND a.action='payment.review.dismissed' AND a.details->'state'=flagged.state)`

companyRouter.get('/payment-reviews',async(req:AuthRequest,res)=>{
  const rows=await pool.query(`SELECT reference,reason FROM payment_reviews WHERE company_id=$1
    UNION SELECT reference,review_reason FROM paystack_checkouts WHERE company_id=$1 AND status='review'
    UNION SELECT 'Receipt '||p.id,'Missing historical provider reference'
      FROM payments p LEFT JOIN transactions t ON t.id=p.transaction_id AND t.company_id=p.company_id
      WHERE p.company_id=$1 AND p.reversed_at IS NULL AND p.notes ILIKE '%Paystack%'
        AND p.provider_reference IS NULL AND t.transaction_id IS NULL
    UNION SELECT reference,reason FROM (${invoiceReviews}) AS flags`,[req.companyId])
  res.json({data:rows.rows})
})

// Staff can refer a correction. Only administrators can change posted records.
companyRouter.post('/payment-reviews/:id/refer',async(req:AuthRequest,res)=>{
  const reason=String(req.body?.reason||'').trim().slice(0,500)
  if (!reason) return res.sendStatus(422)
  const result=await pool.query(`INSERT INTO payment_reviews(company_id,reference,reason)
    SELECT company_id,'Receipt '||id,$3 FROM payments WHERE id=$1 AND company_id=$2 AND reversed_at IS NULL
    ON CONFLICT DO NOTHING`,[req.params.id,req.companyId,reason])
  if (!result.rowCount) return res.sendStatus(409)
  await audit(req,'payment.referred',{id:req.params.id,reason})
  res.sendStatus(204)
})
companyRouter.post('/payment-reviews/resolve',async(req:AuthRequest,res)=>{
  const {reference,reason,note}=req.body
  if (!String(note||'').trim()) return res.sendStatus(422)
  const ok=await withTransaction(async db=>{
    const result=await db.query('DELETE FROM payment_reviews WHERE company_id=$1 AND reference=$2 AND reason=$3',
      [req.companyId,reference,reason])
    const tx=await db.query("UPDATE paystack_checkouts SET status='reviewed',updated_at=now() WHERE company_id=$1 AND reference=$2 AND review_reason=$3 AND status='review'",
      [req.companyId,reference,reason])
    if (!result.rowCount&&!tx.rowCount) {
      const flags=await db.query(`SELECT state FROM (${invoiceReviews}) AS flags WHERE reference=$2 AND reason=$3`,
        [req.companyId,reference,reason])
      if (flags.rowCount!==1) return false
      await audit(req,'payment.review.dismissed',{reference,reason,note,state:flags.rows[0].state},db)
      return true
    }
    await audit(req,'payment.reviewed',{reference,reason,note},db)
    return true
  })
  res.sendStatus(ok?204:409)
})
