import crypto from 'crypto'
import { queryOne } from '../db/pool'

export type DocumentModelType = 'invoice' | 'estimate' | 'payment'

const TABLE_MAP: Record<DocumentModelType, { table: string; defaultFormat: string }> = {
  invoice: { table: 'invoices', defaultFormat: '{{SERIES:INV}}{{DELIMITER:-}}{{SEQUENCE:6}}' },
  estimate: { table: 'estimates', defaultFormat: '{{SERIES:EST}}{{DELIMITER:-}}{{SEQUENCE:6}}' },
  payment: { table: 'payments', defaultFormat: '{{SERIES:PAY}}{{DELIMITER:-}}{{SEQUENCE:6}}' },
}

export interface PlaceholderToken {
  name: string
  value: string
}

export function parsePlaceholders(format: string): PlaceholderToken[] {
  const regex = /{{([A-Z_]+)(?::([a-zA-Z0-9_]{1,6}|.{1}))?}}/g
  const valid = new Set([
    'CUSTOMER_SERIES',
    'SEQUENCE',
    'DATE_FORMAT',
    'SERIES',
    'RANDOM_SEQUENCE',
    'DELIMITER',
    'CUSTOMER_SEQUENCE',
  ])
  const results: PlaceholderToken[] = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(format)) !== null) {
    const name = match[1]
    const value = match[2] || ''
    if (valid.has(name)) {
      results.push({ name, value })
    }
  }
  return results
}

function formatPhpDateToken(token: string): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return token
    .replace(/Y/g, String(d.getFullYear()))
    .replace(/y/g, String(d.getFullYear()).slice(-2))
    .replace(/m/g, pad(d.getMonth() + 1))
    .replace(/d/g, pad(d.getDate()))
}

export async function getNextDocumentNumber(params: {
  model: DocumentModelType
  companyId: number
  customerId?: number | null
  formatOverride?: string
  existingId?: number | null
}): Promise<{
  number: string
  sequenceNumber: number
  customerSequenceNumber: number
}> {
  const { table, defaultFormat } = TABLE_MAP[params.model]
  const settingKey = `${params.model}_number_format`

  let format = params.formatOverride
  if (!format) {
    const setting = await queryOne<{ value: string }>(
      'SELECT value FROM company_settings WHERE company_id = $1 AND option = $2',
      [params.companyId, settingKey]
    )
    format = setting?.value || defaultFormat
  }

  let nextSequenceNumber: number | null = null
  let nextCustomerSequenceNumber: number | null = null

  if (params.existingId) {
    const existing = await queryOne<any>(
      `SELECT sequence_number, customer_sequence_number, customer_id FROM ${table} WHERE id = $1 AND company_id=$2`,
      [params.existingId,params.companyId]
    )
    if (existing?.sequence_number) {
      nextSequenceNumber = existing.sequence_number
    }
    if (
      existing?.customer_sequence_number &&
      params.customerId &&
      Number(existing.customer_id) === Number(params.customerId)
    ) {
      nextCustomerSequenceNumber = existing.customer_sequence_number
    }
  }

  if (!nextSequenceNumber) {
    const lastSeq = await queryOne<{ sequence_number: number }>(
      `SELECT sequence_number FROM ${table}
       WHERE company_id = $1 AND sequence_number IS NOT NULL
       ORDER BY sequence_number DESC LIMIT 1`,
      [params.companyId]
    )
    nextSequenceNumber = (lastSeq?.sequence_number ?? 0) + 1
  }

  const custId = params.customerId || 1
  if (!nextCustomerSequenceNumber) {
    const lastCustSeq = await queryOne<{ customer_sequence_number: number }>(
      `SELECT customer_sequence_number FROM ${table}
       WHERE company_id = $1 AND customer_id = $2 AND customer_sequence_number IS NOT NULL
       ORDER BY customer_sequence_number DESC LIMIT 1`,
      [params.companyId, custId]
    )
    nextCustomerSequenceNumber = (lastCustSeq?.customer_sequence_number ?? 0) + 1
  }

  let customerPrefix = 'CST'
  if (params.customerId) {
    const cust = await queryOne<{ prefix: string | null }>(
      'SELECT prefix FROM customers WHERE id = $1 AND company_id=$2',
      [params.customerId,params.companyId]
    )
    if (cust?.prefix) customerPrefix = cust.prefix
  }

  const tokens = parsePlaceholders(format)
  let serial = ''

  for (const t of tokens) {
    switch (t.name) {
      case 'SEQUENCE': {
        const len = parseInt(t.value || '6', 10) || 6
        serial += String(nextSequenceNumber).padStart(len, '0')
        break
      }
      case 'CUSTOMER_SEQUENCE': {
        const len = parseInt(t.value || '6', 10) || 6
        serial += String(nextCustomerSequenceNumber).padStart(len, '0')
        break
      }
      case 'DATE_FORMAT':
        serial += formatPhpDateToken(t.value || 'Y')
        break
      case 'RANDOM_SEQUENCE': {
        const len = parseInt(t.value || '6', 10) || 6
        serial += crypto.randomBytes(len).toString('hex').slice(0, len)
        break
      }
      case 'CUSTOMER_SERIES':
        serial += customerPrefix
        break
      default:
        serial += t.value
    }
  }

  if (!serial) {
    const prefix = params.model === 'invoice' ? 'INV' : params.model === 'estimate' ? 'EST' : 'PAY'
    serial = `${prefix}-${String(nextSequenceNumber).padStart(6, '0')}`
  }

  return {
    number: serial,
    sequenceNumber: nextSequenceNumber,
    customerSequenceNumber: nextCustomerSequenceNumber,
  }
}
