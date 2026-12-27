import type { PoolClient } from 'pg'
import { randomHash } from '../utils/crypto'
import { getNextDocumentNumber } from './serialNumber'

export function invalid(message:string):never {
  throw Object.assign(new Error(message), {status:422,publicMessage:message})
}

export async function lockInvoice(db:PoolClient, company:number, id:number) {
  const inv=(await db.query(`SELECT i.*,cur.code,cur.precision,c.email FROM invoices i
    JOIN currencies cur ON cur.id=i.currency_id JOIN customers c ON c.id=i.customer_id AND c.company_id=i.company_id
    WHERE i.company_id=$1 AND i.id=$2 FOR UPDATE OF i`,[company,id])).rows[0]
  if (!inv) invalid('Invoice unavailable')
  return inv
}

export async function balance(db:PoolClient, inv:any) {
  const {paid,missing}=(await db.query(`SELECT COALESCE(sum(applied_amount),0) AS paid,
    count(*) filter(where applied_amount IS NULL OR conversion_rate IS NULL) AS missing
    FROM payments WHERE invoice_id=$1 AND company_id=$2 AND reversed_at IS NULL`,[inv.id,inv.company_id])).rows[0]
  if (missing || !(inv.exchange_rate>0)) invalid('Historical conversion needs review')
  const due=inv.total-paid
  if (due<0) invalid('Overpayment needs review')
  return due
}

export async function collectible(db:PoolClient, inv:any) {
  if (!['SENT','VIEWED','OVERDUE'].includes(inv.status) || inv.paid_status==='PAID') invalid('Invoice is not open')
  const due=await balance(db,inv)
  if (due<=0 || due!==inv.due_amount) invalid('Invoice balance needs review')
  return due
}

export async function recalculate(db:PoolClient, inv:any) {
  const due=await balance(db,inv)
  await db.query(`UPDATE invoices SET due_amount=$1::bigint,base_due_amount=round($1::bigint*exchange_rate),
    paid_status=$2,status=$3,updated_at=now() WHERE company_id=$4 AND id=$5`,
    [due,due===0?'PAID':due===inv.total?'UNPAID':'PARTIALLY_PAID',
     due===0?'COMPLETED':inv.status==='COMPLETED'?'SENT':inv.status,inv.company_id,inv.id])
}

export async function postReceipt(db:PoolClient,company:number,actor:number|null,b:any,reference:string|null=null) {
  const amount=Number(b.amount)
  if (!Number.isSafeInteger(amount) || amount<=0) invalid('Enter a positive amount in minor units')
  const inv=b.invoice_id ? await lockInvoice(db,company,b.invoice_id) : null
  if (inv && inv.customer_id!==Number(b.customer_id)) invalid('Invoice and customer do not match')
  const currency=Number(b.currency_id || inv?.currency_id)
  const cur=(await db.query('SELECT precision FROM currencies WHERE id=$1',[currency])).rows[0]
  if (!cur) invalid('Receipt currency required')
  const conversion=!inv || currency===inv.currency_id ? 1 : Number(b.conversion_rate)
  if (!Number.isFinite(conversion) || conversion<=0) invalid('Conversion rate to invoice currency required')
  const applied=inv ? Math.round(amount*conversion*10**(inv.precision-cur.precision)) : null
  if (inv && (!applied || applied>await collectible(db,inv))) invalid('Invalid allocation or amount exceeds open balance')
  const rate=Number(b.exchange_rate ?? (inv ? inv.exchange_rate*conversion : 1))
  if (!Number.isFinite(rate) || rate<=0) invalid('Invalid base exchange rate')
  const num=await getNextDocumentNumber({model:'payment',companyId:company,customerId:b.customer_id})
  const row=(await db.query(`INSERT INTO payments(sequence_number,customer_sequence_number,payment_number,payment_date,
    notes,amount,unique_hash,invoice_id,company_id,payment_method_id,creator_id,customer_id,exchange_rate,base_amount,
    currency_id,applied_amount,conversion_rate,provider_reference,fees,settlement_currency,settlement_amount,created_at,updated_at)
    VALUES($1,$2,$3,coalesce($4,current_date),$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,now(),now()) RETURNING *`,
    [num.sequenceNumber,num.customerSequenceNumber,b.payment_number || num.number,b.payment_date || null,b.notes || null,
      amount,randomHash(24),inv?.id,company,b.payment_method_id || null,actor,b.customer_id,rate,
      Math.round(amount*rate),currency,applied,conversion,reference,b.fees,b.settlement_currency,b.settlement_amount])).rows[0]
  if (inv) await recalculate(db,inv)
  return row
}
