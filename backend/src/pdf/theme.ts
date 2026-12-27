import { queryOne } from '../db/pool'
import { getCompanyBrandFolder, getCompanyPalette } from './templates'

export type PdfDocKind = 'invoice' | 'estimate' | 'payment'
export type PdfFooterStyle = 'simple' | 'branded_dark'
export type PdfCustomFieldSection = 'company' | 'details' | 'footer_info'

export interface PdfCustomField {
  id: string
  label: string
  value: string
  section: PdfCustomFieldSection
  docs: PdfDocKind[]
}

export interface PdfThemeColors {
  ink: string
  muted: string
  accent: string
  strip: string
  rule: string
  panel: string
  highlight: string
  tableHead: string
}

export interface PdfThemeSharedFields {
  show_logo: boolean
  show_header_kicker: boolean
  show_document_number_badge: boolean
  show_brand_strip: boolean
  show_company_address: boolean
  show_footer: boolean
  show_footer_legal_links: boolean
}

export interface PdfInvoiceThemeConfig {
  title: string
  from_label: string
  bill_to_label: string
  ship_to_label: string
  details_label: string
  number_label: string
  date_label: string
  due_date_label: string
  status_label: string
  reference_label: string
  bank_label: string
  bank_ref_label: string
  notes_label: string
  default_notes: string
  fields: {
    show_due_date: boolean
    show_status: boolean
    show_reference_number: boolean
    show_shipping_address: boolean
    show_customer_ids: boolean
    show_customer_attention: boolean
    show_item_numbers: boolean
    show_item_descriptions: boolean
    show_paid_and_balance: boolean
    show_project_card: boolean
    show_attachments_card: boolean
    show_paystack_card: boolean
    show_bank_details: boolean
    show_notes: boolean
    show_document_custom_fields: boolean
  }
}

export interface PdfEstimateThemeConfig {
  title: string
  from_label: string
  to_label: string
  details_label: string
  number_label: string
  date_label: string
  expiry_date_label: string
  status_label: string
  reference_label: string
  notes_label: string
  default_notes: string
  fields: {
    show_expiry_date: boolean
    show_status: boolean
    show_reference_number: boolean
    show_item_numbers: boolean
    show_item_descriptions: boolean
    show_project_card: boolean
    show_attachments_card: boolean
    show_notes: boolean
    show_document_custom_fields: boolean
  }
}

export interface PdfPaymentThemeConfig {
  title: string
  received_by_label: string
  received_from_label: string
  amount_banner_label: string
  number_label: string
  date_label: string
  method_label: string
  invoice_number_label: string
  notes_label: string
  fields: {
    show_received_by: boolean
    show_received_from: boolean
    show_amount_banner: boolean
    show_payment_method: boolean
    show_invoice_number: boolean
    show_notes: boolean
  }
}

export interface PdfThemeConfig {
  colors: PdfThemeColors
  header_kicker: string
  footer_style: PdfFooterStyle
  footer_text: string
  footer_heading: string
  footer_thanks: string
  footer_tagline: string
  shared_fields: PdfThemeSharedFields
  invoice: PdfInvoiceThemeConfig
  estimate: PdfEstimateThemeConfig
  payment: PdfPaymentThemeConfig
  custom_fields: PdfCustomField[]
}

export const PDF_COLOR_PRESETS: Array<{
  id: string
  name: string
  description: string
  colors: PdfThemeColors
}> = [
  {
    id: 'hookitup_ocean',
    name: 'Hookitup Ocean',
    description: 'Deep navy ink & bright sky blue',
    colors: {
      ink: '#0B1B46',
      muted: '#64748B',
      accent: '#1677FF',
      strip: '#12BDEB',
      rule: '#DCE8F5',
      panel: '#F8FBFF',
      highlight: '#EAF4FF',
      tableHead: '#0B1B46',
    },
  },
  {
    id: 'sample_emerald',
    name: 'Emerald & Gold',
    description: 'Forest emerald with brushed gold',
    colors: {
      ink: '#073E27',
      muted: '#617468',
      accent: '#A78137',
      strip: '#CAA04C',
      rule: '#D3B168',
      panel: '#F5F8F4',
      highlight: '#F1F6F1',
      tableHead: '#06432A',
    },
  },
  {
    id: 'royal_violet',
    name: 'Royal Violet',
    description: 'Modern indigo ink & signature purple',
    colors: {
      ink: '#1E1B4B',
      muted: '#64748B',
      accent: '#4C13DB',
      strip: '#6E34F2',
      rule: '#E2E8F0',
      panel: '#F8FAFC',
      highlight: '#F3EEFF',
      tableHead: '#1E1B4B',
    },
  },
  {
    id: 'slate_executive',
    name: 'Slate Executive',
    description: 'Minimal monochrome slate & sky',
    colors: {
      ink: '#0F172A',
      muted: '#64748B',
      accent: '#0284C7',
      strip: '#0EA5E9',
      rule: '#CBD5E1',
      panel: '#F8FAFC',
      highlight: '#F1F5F9',
      tableHead: '#0F172A',
    },
  },
  {
    id: 'crimson_modern',
    name: 'Crimson Modern',
    description: 'Bold burgundy & crisp rose accent',
    colors: {
      ink: '#1F1218',
      muted: '#6B5B63',
      accent: '#E11D48',
      strip: '#FB7185',
      rule: '#FECDD3',
      panel: '#FFF8F9',
      highlight: '#FFF1F2',
      tableHead: '#4C0519',
    },
  },
]

const HEX_RE = /^#[0-9a-fA-F]{6}$/
const VALID_DOCS: PdfDocKind[] = ['invoice', 'estimate', 'payment']
const VALID_SECTIONS: PdfCustomFieldSection[] = ['company', 'details', 'footer_info']

export function sanitizeHex(val: unknown, fallback: string): string {
  if (typeof val === 'string') {
    const trimmed = val.trim()
    if (HEX_RE.test(trimmed)) return trimmed.toUpperCase()
  }
  return fallback
}

export function sanitizeText(
  val: unknown,
  fallback: string,
  maxLen = 200,
  allowEmpty = false
): string {
  if (typeof val !== 'string') return fallback
  const trimmed = val.trim().slice(0, maxLen)
  if (!trimmed && !allowEmpty) return fallback
  return trimmed
}

function sanitizeBool(val: unknown, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val
  if (val === 'YES' || val === 'true') return true
  if (val === 'NO' || val === 'false') return false
  return fallback
}

export function getDefaultPdfThemeConfig(
  companyId?: number | null,
  companyName?: string | null
): PdfThemeConfig {
  const brand = getCompanyBrandFolder(companyId)
  const palette = getCompanyPalette(companyId)
  const safeName = (companyName || '').trim() || 'Company'
  const isHookitup = brand === 'hookitup-solutions'
  const isSample = brand === 'sample-enterprises'

  return {
    colors: {
      ink: palette.ink.toUpperCase(),
      muted: palette.muted.toUpperCase(),
      accent: palette.accent.toUpperCase(),
      strip: palette.strip.toUpperCase(),
      rule: palette.rule.toUpperCase(),
      panel: palette.panel.toUpperCase(),
      highlight: palette.highlight.toUpperCase(),
      tableHead: palette.tableHead.toUpperCase(),
    },
    header_kicker: isHookitup
      ? 'Hookitup Ltd (Pty)'
      : isSample
      ? 'SAMPLE ENTERPRISES'
      : safeName,
    footer_style: isHookitup ? 'branded_dark' : 'simple',
    footer_text: isSample
      ? 'SAMPLE ENTERPRISES · Global supply. Trusted partnerships.'
      : `${safeName} · Generated by workx`,
    footer_heading: isHookitup ? 'Hookitup Solutions' : safeName,
    footer_thanks: 'Thank you.',
    footer_tagline: isHookitup ? 'Software · Web · Cloud · Automation' : '',
    shared_fields: {
      show_logo: true,
      show_header_kicker: true,
      show_document_number_badge: true,
      show_brand_strip: true,
      show_company_address: true,
      show_footer: true,
      show_footer_legal_links: isHookitup,
    },
    invoice: {
      title: 'Invoice',
      from_label: 'From',
      bill_to_label: 'Bill To',
      ship_to_label: 'Ship To',
      details_label: 'Invoice Details',
      number_label: 'Invoice #',
      date_label: 'Date',
      due_date_label: 'Due Date',
      status_label: 'Status',
      reference_label: 'Reference #',
      bank_label: 'Bank transfer details',
      bank_ref_label: 'Payment reference',
      notes_label: 'Notes',
      default_notes: '',
      fields: {
        show_due_date: true,
        show_status: true,
        show_reference_number: false,
        show_shipping_address: true,
        show_customer_ids: isSample,
        show_customer_attention: isSample,
        show_item_numbers: true,
        show_item_descriptions: true,
        show_paid_and_balance: true,
        show_project_card: true,
        show_attachments_card: true,
        show_paystack_card: true,
        show_bank_details: true,
        show_notes: true,
        show_document_custom_fields: false,
      },
    },
    estimate: {
      title: 'Estimate',
      from_label: 'From',
      to_label: 'Estimate To',
      details_label: 'Quote Details',
      number_label: 'Estimate #',
      date_label: 'Date',
      expiry_date_label: 'Expiry Date',
      status_label: 'Status',
      reference_label: 'Reference #',
      notes_label: 'Notes',
      default_notes: '',
      fields: {
        show_expiry_date: true,
        show_status: true,
        show_reference_number: false,
        show_item_numbers: true,
        show_item_descriptions: true,
        show_project_card: true,
        show_attachments_card: true,
        show_notes: true,
        show_document_custom_fields: false,
      },
    },
    payment: {
      title: 'Payment Receipt',
      received_by_label: 'Received By',
      received_from_label: 'Received From',
      amount_banner_label: 'Amount Received',
      number_label: 'Payment Number',
      date_label: 'Payment Date',
      method_label: 'Payment Method',
      invoice_number_label: 'Invoice Number',
      notes_label: 'Notes',
      fields: {
        show_received_by: true,
        show_received_from: true,
        show_amount_banner: true,
        show_payment_method: true,
        show_invoice_number: true,
        show_notes: true,
      },
    },
    custom_fields: [],
  }
}

export function sanitizePdfThemeConfig(
  raw: unknown,
  defaults: PdfThemeConfig
): PdfThemeConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {}
  const srcColors = src.colors && typeof src.colors === 'object' ? src.colors : {}
  const srcShared = src.shared_fields && typeof src.shared_fields === 'object' ? src.shared_fields : {}
  const srcInv = src.invoice && typeof src.invoice === 'object' ? src.invoice : {}
  const srcInvFields = srcInv.fields && typeof srcInv.fields === 'object' ? srcInv.fields : {}
  const srcEst = src.estimate && typeof src.estimate === 'object' ? src.estimate : {}
  const srcEstFields = srcEst.fields && typeof srcEst.fields === 'object' ? srcEst.fields : {}
  const srcPay = src.payment && typeof src.payment === 'object' ? src.payment : {}
  const srcPayFields = srcPay.fields && typeof srcPay.fields === 'object' ? srcPay.fields : {}

  const customFields: PdfCustomField[] = []
  if (Array.isArray(src.custom_fields)) {
    for (let i = 0; i < Math.min(src.custom_fields.length, 20); i++) {
      const cf = src.custom_fields[i]
      if (!cf || typeof cf !== 'object') continue
      const label = sanitizeText(cf.label, '', 80, true)
      const value = sanitizeText(cf.value, '', 300, true)
      if (!label && !value) continue
      const section: PdfCustomFieldSection = VALID_SECTIONS.includes(cf.section)
        ? cf.section
        : 'details'
      const rawDocs = Array.isArray(cf.docs)
        ? cf.docs.filter((d: any): d is PdfDocKind => VALID_DOCS.includes(d))
        : VALID_DOCS
      const docs: PdfDocKind[] = rawDocs.length ? [...new Set<PdfDocKind>(rawDocs)] : ['invoice']
      const id = sanitizeText(cf.id, `cf_${i + 1}`, 48)
      customFields.push({ id, label, value, section, docs })
    }
  } else {
    customFields.push(...defaults.custom_fields)
  }

  return {
    colors: {
      ink: sanitizeHex(srcColors.ink, defaults.colors.ink),
      muted: sanitizeHex(srcColors.muted, defaults.colors.muted),
      accent: sanitizeHex(srcColors.accent, defaults.colors.accent),
      strip: sanitizeHex(srcColors.strip, defaults.colors.strip),
      rule: sanitizeHex(srcColors.rule, defaults.colors.rule),
      panel: sanitizeHex(srcColors.panel, defaults.colors.panel),
      highlight: sanitizeHex(srcColors.highlight, defaults.colors.highlight),
      tableHead: sanitizeHex(srcColors.tableHead, defaults.colors.tableHead),
    },
    header_kicker: sanitizeText(src.header_kicker, defaults.header_kicker, 120, true),
    footer_style:
      src.footer_style === 'branded_dark' || src.footer_style === 'simple'
        ? src.footer_style
        : defaults.footer_style,
    footer_text: sanitizeText(src.footer_text, defaults.footer_text, 240, true),
    footer_heading: sanitizeText(src.footer_heading, defaults.footer_heading, 120, true),
    footer_thanks: sanitizeText(src.footer_thanks, defaults.footer_thanks, 120, true),
    footer_tagline: sanitizeText(src.footer_tagline, defaults.footer_tagline, 200, true),
    shared_fields: {
      show_logo: sanitizeBool(srcShared.show_logo, defaults.shared_fields.show_logo),
      show_header_kicker: sanitizeBool(srcShared.show_header_kicker, defaults.shared_fields.show_header_kicker),
      show_document_number_badge: sanitizeBool(
        srcShared.show_document_number_badge,
        defaults.shared_fields.show_document_number_badge
      ),
      show_brand_strip: sanitizeBool(srcShared.show_brand_strip, defaults.shared_fields.show_brand_strip),
      show_company_address: sanitizeBool(srcShared.show_company_address, defaults.shared_fields.show_company_address),
      show_footer: sanitizeBool(srcShared.show_footer, defaults.shared_fields.show_footer),
      show_footer_legal_links: sanitizeBool(
        srcShared.show_footer_legal_links,
        defaults.shared_fields.show_footer_legal_links
      ),
    },
    invoice: {
      title: sanitizeText(srcInv.title, defaults.invoice.title, 80),
      from_label: sanitizeText(srcInv.from_label, defaults.invoice.from_label, 60),
      bill_to_label: sanitizeText(srcInv.bill_to_label, defaults.invoice.bill_to_label, 60),
      ship_to_label: sanitizeText(srcInv.ship_to_label, defaults.invoice.ship_to_label, 60),
      details_label: sanitizeText(srcInv.details_label, defaults.invoice.details_label, 60),
      number_label: sanitizeText(srcInv.number_label, defaults.invoice.number_label, 60),
      date_label: sanitizeText(srcInv.date_label, defaults.invoice.date_label, 60),
      due_date_label: sanitizeText(srcInv.due_date_label, defaults.invoice.due_date_label, 60),
      status_label: sanitizeText(srcInv.status_label, defaults.invoice.status_label, 60),
      reference_label: sanitizeText(srcInv.reference_label, defaults.invoice.reference_label, 60),
      bank_label: sanitizeText(srcInv.bank_label, defaults.invoice.bank_label, 80),
      bank_ref_label: sanitizeText(srcInv.bank_ref_label, defaults.invoice.bank_ref_label, 80),
      notes_label: sanitizeText(srcInv.notes_label, defaults.invoice.notes_label, 60),
      default_notes: sanitizeText(srcInv.default_notes, defaults.invoice.default_notes, 1000, true),
      fields: {
        show_due_date: sanitizeBool(srcInvFields.show_due_date, defaults.invoice.fields.show_due_date),
        show_status: sanitizeBool(srcInvFields.show_status, defaults.invoice.fields.show_status),
        show_reference_number: sanitizeBool(
          srcInvFields.show_reference_number,
          defaults.invoice.fields.show_reference_number
        ),
        show_shipping_address: sanitizeBool(
          srcInvFields.show_shipping_address,
          defaults.invoice.fields.show_shipping_address
        ),
        show_customer_ids: sanitizeBool(srcInvFields.show_customer_ids, defaults.invoice.fields.show_customer_ids),
        show_customer_attention: sanitizeBool(
          srcInvFields.show_customer_attention,
          defaults.invoice.fields.show_customer_attention
        ),
        show_item_numbers: sanitizeBool(srcInvFields.show_item_numbers, defaults.invoice.fields.show_item_numbers),
        show_item_descriptions: sanitizeBool(
          srcInvFields.show_item_descriptions,
          defaults.invoice.fields.show_item_descriptions
        ),
        show_paid_and_balance: sanitizeBool(
          srcInvFields.show_paid_and_balance,
          defaults.invoice.fields.show_paid_and_balance
        ),
        show_project_card: sanitizeBool(srcInvFields.show_project_card, defaults.invoice.fields.show_project_card),
        show_attachments_card: sanitizeBool(
          srcInvFields.show_attachments_card,
          defaults.invoice.fields.show_attachments_card
        ),
        show_paystack_card: sanitizeBool(srcInvFields.show_paystack_card, defaults.invoice.fields.show_paystack_card),
        show_bank_details: sanitizeBool(srcInvFields.show_bank_details, defaults.invoice.fields.show_bank_details),
        show_notes: sanitizeBool(srcInvFields.show_notes, defaults.invoice.fields.show_notes),
        show_document_custom_fields: sanitizeBool(
          srcInvFields.show_document_custom_fields,
          defaults.invoice.fields.show_document_custom_fields
        ),
      },
    },
    estimate: {
      title: sanitizeText(srcEst.title, defaults.estimate.title, 80),
      from_label: sanitizeText(srcEst.from_label, defaults.estimate.from_label, 60),
      to_label: sanitizeText(srcEst.to_label, defaults.estimate.to_label, 60),
      details_label: sanitizeText(srcEst.details_label, defaults.estimate.details_label, 60),
      number_label: sanitizeText(srcEst.number_label, defaults.estimate.number_label, 60),
      date_label: sanitizeText(srcEst.date_label, defaults.estimate.date_label, 60),
      expiry_date_label: sanitizeText(srcEst.expiry_date_label, defaults.estimate.expiry_date_label, 60),
      status_label: sanitizeText(srcEst.status_label, defaults.estimate.status_label, 60),
      reference_label: sanitizeText(srcEst.reference_label, defaults.estimate.reference_label, 60),
      notes_label: sanitizeText(srcEst.notes_label, defaults.estimate.notes_label, 60),
      default_notes: sanitizeText(srcEst.default_notes, defaults.estimate.default_notes, 1000, true),
      fields: {
        show_expiry_date: sanitizeBool(srcEstFields.show_expiry_date, defaults.estimate.fields.show_expiry_date),
        show_status: sanitizeBool(srcEstFields.show_status, defaults.estimate.fields.show_status),
        show_reference_number: sanitizeBool(
          srcEstFields.show_reference_number,
          defaults.estimate.fields.show_reference_number
        ),
        show_item_numbers: sanitizeBool(srcEstFields.show_item_numbers, defaults.estimate.fields.show_item_numbers),
        show_item_descriptions: sanitizeBool(
          srcEstFields.show_item_descriptions,
          defaults.estimate.fields.show_item_descriptions
        ),
        show_project_card: sanitizeBool(srcEstFields.show_project_card, defaults.estimate.fields.show_project_card),
        show_attachments_card: sanitizeBool(
          srcEstFields.show_attachments_card,
          defaults.estimate.fields.show_attachments_card
        ),
        show_notes: sanitizeBool(srcEstFields.show_notes, defaults.estimate.fields.show_notes),
        show_document_custom_fields: sanitizeBool(
          srcEstFields.show_document_custom_fields,
          defaults.estimate.fields.show_document_custom_fields
        ),
      },
    },
    payment: {
      title: sanitizeText(srcPay.title, defaults.payment.title, 80),
      received_by_label: sanitizeText(srcPay.received_by_label, defaults.payment.received_by_label, 60),
      received_from_label: sanitizeText(srcPay.received_from_label, defaults.payment.received_from_label, 60),
      amount_banner_label: sanitizeText(srcPay.amount_banner_label, defaults.payment.amount_banner_label, 80),
      number_label: sanitizeText(srcPay.number_label, defaults.payment.number_label, 60),
      date_label: sanitizeText(srcPay.date_label, defaults.payment.date_label, 60),
      method_label: sanitizeText(srcPay.method_label, defaults.payment.method_label, 60),
      invoice_number_label: sanitizeText(srcPay.invoice_number_label, defaults.payment.invoice_number_label, 60),
      notes_label: sanitizeText(srcPay.notes_label, defaults.payment.notes_label, 60),
      fields: {
        show_received_by: sanitizeBool(srcPayFields.show_received_by, defaults.payment.fields.show_received_by),
        show_received_from: sanitizeBool(srcPayFields.show_received_from, defaults.payment.fields.show_received_from),
        show_amount_banner: sanitizeBool(srcPayFields.show_amount_banner, defaults.payment.fields.show_amount_banner),
        show_payment_method: sanitizeBool(
          srcPayFields.show_payment_method,
          defaults.payment.fields.show_payment_method
        ),
        show_invoice_number: sanitizeBool(
          srcPayFields.show_invoice_number,
          defaults.payment.fields.show_invoice_number
        ),
        show_notes: sanitizeBool(srcPayFields.show_notes, defaults.payment.fields.show_notes),
      },
    },
    custom_fields: customFields,
  }
}

export function parseCompanyPdfTheme(
  companyId: number | null | undefined,
  companyName: string | null | undefined,
  settingsMap: Record<string, string>,
  overrides?: unknown
): PdfThemeConfig {
  const defaults = getDefaultPdfThemeConfig(companyId, companyName)
  let merged = defaults
  if (settingsMap.pdf_theme_config) {
    try {
      const parsed = JSON.parse(settingsMap.pdf_theme_config)
      merged = sanitizePdfThemeConfig(parsed, defaults)
    } catch {
      merged = defaults
    }
  }
  if (overrides && typeof overrides === 'object') {
    merged = sanitizePdfThemeConfig(overrides, merged)
  }
  return merged
}

export async function getCompanyPdfTheme(
  companyId: number,
  overrides?: unknown
): Promise<{ config: PdfThemeConfig; defaults: PdfThemeConfig; companyName: string }> {
  const [company, setting] = await Promise.all([
    queryOne<{ name: string }>('SELECT name FROM companies WHERE id = $1', [companyId]),
    queryOne<{ value: string }>(
      `SELECT value FROM company_settings WHERE company_id = $1 AND option = 'pdf_theme_config'`,
      [companyId]
    ),
  ])
  const companyName = company?.name || 'Company'
  const defaults = getDefaultPdfThemeConfig(companyId, companyName)
  const settingsMap: Record<string, string> = setting?.value ? { pdf_theme_config: setting.value } : {}
  const config = parseCompanyPdfTheme(companyId, companyName, settingsMap, overrides)
  return { config, defaults, companyName }
}

export function resolveCustomFieldPlaceholders(
  raw: string,
  ctx: {
    companyName?: string | null
    customerName?: string | null
    customerEmail?: string | null
    customerPhone?: string | null
    referenceNumber?: string | null
    docNumber?: string | null
  }
): string {
  return raw
    .replace(/\{COMPANY_NAME\}/g, ctx.companyName || '')
    .replace(/\{CUSTOMER_NAME\}/g, ctx.customerName || '')
    .replace(/\{CUSTOMER_EMAIL\}/g, ctx.customerEmail || '')
    .replace(/\{CUSTOMER_PHONE\}/g, ctx.customerPhone || '')
    .replace(/\{REFERENCE_NUMBER\}/g, ctx.referenceNumber || '')
    .replace(/\{DOC_NUMBER\}/g, ctx.docNumber || '')
    .trim()
}
