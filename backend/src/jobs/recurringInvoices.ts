import cron from 'node-cron'
import { pool, queryOne, withTransaction } from '../db/pool'
import { getNextDocumentNumber } from '../services/serialNumber'
import { randomHash } from '../utils/crypto'
import { sendCompanyEmail } from '../services/mail'
import { env } from '../config/env'

function computeNextDate(current: Date, frequency: string): Date {
  const next = new Date(current.getTime())
  const freq = frequency.toLowerCase().trim()

  // Crater uses cron expressions or frequency strings (e.g. "0 0 * * 0", "EVERY_WEEK", "EVERY_MONTH", etc.)
  if (freq.includes('week') || freq === '0 0 * * 0') {
    next.setUTCDate(next.getUTCDate() + 7)
  } else if (freq.includes('2_week') || freq.includes('biweek')) {
    next.setUTCDate(next.getUTCDate() + 14)
  } else if (freq.includes('quarter') || freq === '0 0 1 */3 *') {
    next.setUTCMonth(next.getUTCMonth() + 3)
  } else if (freq.includes('6_month') || freq === '0 0 1 */6 *') {
    next.setUTCMonth(next.getUTCMonth() + 6)
  } else if (freq.includes('year') || freq === '0 0 1 1 *') {
    next.setUTCFullYear(next.getUTCFullYear() + 1)
  } else if (freq.includes('day')) {
    next.setUTCDate(next.getUTCDate() + 1)
  } else {
    // Default monthly (including "0 0 1 * *" or "0 0 * * *")
    next.setUTCMonth(next.getUTCMonth() + 1)
  }
  return next
}

export async function generateInvoiceFromRecurring(recurringId: number): Promise<number | null> {
  const rec = await queryOne<any>('SELECT * FROM recurring_invoices WHERE id = $1', [recurringId])
  if (!rec || rec.status !== 'ACTIVE') return null

  const newInvoiceId = await withTransaction(async (client) => {
    const dueDaysRes = await client.query<{ value: string }>(
      `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'invoice_due_date_days'`,
      [rec.company_id]
    )
    const dueDays = parseInt(dueDaysRes.rows[0]?.value || '7', 10)
    const invoiceDate = new Date()
    const dueDate = new Date(invoiceDate.getTime())
    dueDate.setUTCDate(dueDate.getUTCDate() + dueDays)

    const { number, sequenceNumber, customerSequenceNumber } = await getNextDocumentNumber({
      model: 'invoice',
      companyId: rec.company_id,
      customerId: rec.customer_id,
    })

    const uniqueHash = randomHash(20)

    const invInsert = await client.query<{ id: number }>(
      `INSERT INTO invoices (
        sequence_number, customer_sequence_number, invoice_date, due_date, invoice_number,
        status, paid_status, tax_per_item, discount_per_item, notes,
        discount_type, discount, discount_val, sub_total, total, tax, due_amount,
        sent, viewed, unique_hash, company_id, creator_id, template_name,
        customer_id, recurring_invoice_id, exchange_rate,
        base_discount_val, base_sub_total, base_total, base_tax, base_due_amount,
        currency_id, sales_tax_type, sales_tax_address_type, overdue, created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,
        $6,'UNPAID',$7,$8,$9,
        $10,$11,$12,$13,$14,$15,$14,
        $16,FALSE,$17,$18,$19,$20,
        $21,$22,$23,
        $12,$13,$14,$15,$14,
        $24,$25,$26,FALSE,NOW(),NOW()
      ) RETURNING id`,
      [
        sequenceNumber,
        customerSequenceNumber,
        invoiceDate.toISOString().slice(0, 10),
        dueDate.toISOString().slice(0, 10),
        number,
        'DRAFT',
        rec.tax_per_item,
        rec.discount_per_item,
        rec.notes,
        rec.discount_type,
        rec.discount,
        rec.discount_val,
        rec.sub_total,
        rec.total,
        rec.tax,
        false,
        uniqueHash,
        rec.company_id,
        rec.creator_id,
        rec.template_name,
        rec.customer_id,
        rec.id,
        rec.exchange_rate || 1,
        rec.currency_id,
        rec.sales_tax_type,
        rec.sales_tax_address_type,
      ]
    )

    const invoiceId = invInsert.rows[0].id

    // Copy items attached to this recurring invoice
    const itemsRes = await client.query<any>(
      'SELECT * FROM invoice_items WHERE recurring_invoice_id = $1',
      [rec.id]
    )
    for (const item of itemsRes.rows) {
      await client.query(
        `INSERT INTO invoice_items (
          name, description, discount_type, price, quantity, unit_name,
          discount, discount_val, tax, total, invoice_id, item_id, company_id,
          base_price, exchange_rate, base_discount_val, base_tax, base_total, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW(),NOW())`,
        [
          item.name,
          item.description,
          item.discount_type,
          item.price,
          item.quantity,
          item.unit_name,
          item.discount,
          item.discount_val,
          item.tax,
          item.total,
          invoiceId,
          item.item_id,
          rec.company_id,
          item.base_price,
          item.exchange_rate,
          item.base_discount_val,
          item.base_tax,
          item.base_total,
        ]
      )
    }

    // Copy taxes attached to this recurring invoice
    const taxesRes = await client.query<any>(
      'SELECT * FROM taxes WHERE recurring_invoice_id = $1',
      [rec.id]
    )
    for (const t of taxesRes.rows) {
      await client.query(
        `INSERT INTO taxes (
          tax_type_id, invoice_id, company_id, name, amount, percent, compound_tax,
          exchange_rate, base_amount, currency_id, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
        [
          t.tax_type_id,
          invoiceId,
          rec.company_id,
          t.name,
          t.amount,
          t.percent,
          t.compound_tax,
          t.exchange_rate,
          t.base_amount,
          t.currency_id,
        ]
      )
    }

    // Update recurring schedule & check limits
    const currentNext = rec.next_invoice_at ? new Date(rec.next_invoice_at) : new Date()
    const nextAt = computeNextDate(currentNext, rec.frequency)
    let newStatus = rec.status

    if (rec.limit_by === 'COUNT' && rec.limit_count) {
      const cntRes = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM invoices WHERE recurring_invoice_id = $1',
        [rec.id]
      )
      if ((cntRes.rows[0]?.cnt || 0) >= rec.limit_count) {
        newStatus = 'COMPLETED'
      }
    } else if (rec.limit_by === 'DATE' && rec.limit_date) {
      if (nextAt > new Date(rec.limit_date)) {
        newStatus = 'COMPLETED'
      }
    }

    await client.query(
      'UPDATE recurring_invoices SET next_invoice_at = $1, status = $2, updated_at = NOW() WHERE id = $3',
      [nextAt, newStatus, rec.id]
    )

    return invoiceId
  })

  if (newInvoiceId && rec.send_automatically) {
    try {
      const inv = await queryOne<any>('SELECT * FROM invoices WHERE id = $1', [newInvoiceId])
      const cust = await queryOne<any>('SELECT * FROM customers WHERE id = $1 AND company_id=$2', [rec.customer_id,rec.company_id])
      const comp = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [rec.company_id])
      if (cust?.email && inv) {
        const recipients = [
          cust.email,
          ...(Array.isArray(cust.additional_email_recipients) ? cust.additional_email_recipients : []),
        ].filter(Boolean)
        await sendCompanyEmail({
          companyId: rec.company_id,
          to: recipients,
          subject: `New Invoice ${inv.invoice_number} from ${comp?.name || 'workx'}`,
          html: `<p>You have received a new invoice <strong>${inv.invoice_number}</strong> from ${comp?.name || ''}.</p><p><a href="${env.appUrl}/invoices/pdf/${inv.unique_hash}">View Invoice PDF</a></p>`,
          mailableType: 'Crater\\Models\\Invoice',
          mailableId: inv.id,
        })
        await pool.query("UPDATE invoices SET status='SENT',sent=true WHERE id=$1 AND company_id=$2 AND status='DRAFT'",[inv.id,rec.company_id])
      }
    } catch (err) {
      console.error('[Cron] Auto-send recurring invoice email failed:', err)
    }
  }

  return newInvoiceId
}

export async function processDueRecurringInvoices(): Promise<number> {
  const dueRes = await pool.query<{ id: number }>(
    `SELECT id FROM recurring_invoices
     WHERE status = 'ACTIVE' AND next_invoice_at IS NOT NULL AND next_invoice_at <= NOW()`
  )
  let count = 0
  for (const row of dueRes.rows) {
    const invId = await generateInvoiceFromRecurring(row.id)
    if (invId) count++
  }

  // Also update overdue flag on unpaid invoices past due_date
  await pool.query(
    `UPDATE invoices SET overdue = TRUE
     WHERE paid_status != 'PAID' AND due_date IS NOT NULL AND due_date < CURRENT_DATE AND overdue = FALSE`
  )
  return count
}

export function startCronJobs(): void {
  cron.schedule('*/15 * * * *', async () => {
    try {
      const created = await processDueRecurringInvoices()
      if (created > 0) {
        console.log(`[Cron] Generated ${created} recurring invoice(s)`)
      }
    } catch (err) {
      console.error('[Cron] Recurring invoice job error:', err)
    }
  })
  console.log('[Cron] Recurring invoice scheduler started (every 15 minutes)')
}
