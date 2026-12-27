import { invoiceCheckout } from '../services/paystack'
import { bankFields } from '../routes/company'
import { deploymentUrls, env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { escapeHtml, formatDateStr, formatMoney, renderAddressFormat } from '../utils/money'
import { getCompanyColabConfig } from '../services/colab'
import { getDocumentAttachments, AttachmentDocType } from '../routes/attachments'
import { getCustomFieldValues } from '../utils/customFields'
import {
  BrandPalette,
  getCompanyBrandFolder,
  getCompanyLogoDataUri,
  getCompanyPalette,
  resolveTemplateName,
} from './templates'
import {
  getCompanyPdfTheme,
  parseCompanyPdfTheme,
  PdfCustomField,
  PdfDocKind,
  PdfThemeConfig,
  resolveCustomFieldPlaceholders,
} from './theme'

function sanitizeRichNotesHtml(raw: string | null | undefined): string {
  if (!raw) return ''
  let html = String(raw).trim()
  if (!html) return ''

  // If plain text (no HTML tags), preserve line breaks
  if (!/<[a-z][\s\S]*>/i.test(html)) {
    return escapeHtml(html).replace(/\r?\n/g, '<br>')
  }

  html = html.replace(/<\s*(script|style|iframe|object|embed|form|noscript|svg|math)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '')
  html = html.replace(/<\s*(script|style|iframe|object|embed|form|meta|link|base)[^>]*\/?>/gi, '')
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  html = html.replace(/\s+(href|xlink:href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data):[\s\S]*?\2/gi, '')
  html = html.replace(/\s+(href|xlink:href|src)\s*=\s*(?:javascript|vbscript|data):[^\s>]*/gi, '')
  return html
}

async function buildAttachedFilesCardHtml(opts: {
  companyId: number
  docType: AttachmentDocType
  docId: number
  palette: { highlight: string; rule: string; accent: string; ink: string; panel: string; muted: string }
}): Promise<string> {
  const atts = await getDocumentAttachments(opts.companyId, opts.docType, opts.docId)
  if (!atts.length) return ''
  const rowsHtml = atts
    .map((a) => {
      const href = `${env.appUrl}/attachments/${a.unique_hash}`
      const badge = a.source === 'colab' ? 'Colab' : 'File'
      return `<tr>
        <td style="padding:5px 0;font-size:9.5px;color:${opts.palette.ink};">
          <span style="display:inline-block;padding:1px 6px;border-radius:4px;background:${opts.palette.highlight};border:1px solid ${opts.palette.rule};color:${opts.palette.accent};font-size:7.5px;font-weight:700;text-transform:uppercase;margin-right:6px;">${badge}</span>
          <strong>${escapeHtml(a.title)}</strong>
        </td>
        <td style="padding:5px 0;text-align:right;">
          <a href="${escapeHtml(href)}" target="_blank" style="color:${opts.palette.accent};font-weight:700;font-size:9px;text-decoration:none;">View / Download</a>
        </td>
      </tr>`
    })
    .join('')

  return `<div style="margin:16px 0;padding:12px 16px;background:${opts.palette.panel};border:1px solid ${opts.palette.rule};border-radius:8px;page-break-inside:avoid;">
    <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${opts.palette.accent};margin-bottom:6px;">Attached Files</div>
    <table width="100%" style="border-collapse:collapse;">${rowsHtml}</table>
  </div>`
}

async function buildAttachedProjectCardHtml(opts: {
  companyId: number
  projectId?: number | null
  colabSlug?: string | null
  colabName?: string | null
  palette: { highlight: string; rule: string; accent: string; ink: string }
}): Promise<string> {
  const { companyId, projectId, colabSlug, colabName, palette } = opts
  if (projectId) {
    const project = await queryOne<any>('SELECT id, name, unique_hash FROM projects WHERE id = $1 AND company_id=$2', [projectId, companyId])
    if (project) {
      return `<div style="margin:18px 0;padding:12px 16px;background:${palette.highlight};border:1px solid ${palette.rule};border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
         <div>
           <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${palette.accent};">Attached Project</div>
           <div style="font-size:11px;font-weight:700;color:${palette.ink};">${escapeHtml(project.name)}</div>
         </div>
         <a href="${env.appUrl}/projects/pdf/${project.unique_hash}" target="_blank" style="display:inline-block;padding:8px 14px;background:${palette.accent};color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:9.5px;">Project Details</a>
       </div>`
    }
  }
  if (colabSlug) {
    const cfg = await getCompanyColabConfig(companyId)
    const origin = cfg?.webOrigin || ''
    const isPublicOrigin =
      origin.startsWith('https://') ||
      (origin.startsWith('http://') && !/^http:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:|\/|$)/i.test(origin))
    const workspaceUrl = isPublicOrigin ? `${origin}/p/${encodeURIComponent(colabSlug)}` : ''
    return `<div style="margin:18px 0;padding:12px 16px;background:${palette.highlight};border:1px solid ${palette.rule};border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
       <div>
         <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${palette.accent};">Attached Project</div>
         <div style="font-size:11px;font-weight:700;color:${palette.ink};">${escapeHtml(colabName || colabSlug)}</div>
       </div>
       ${
         workspaceUrl
           ? `<a href="${escapeHtml(workspaceUrl)}" target="_blank" style="display:inline-block;padding:8px 14px;background:${palette.accent};color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:9.5px;">Open Project Workspace</a>`
           : ''
       }
     </div>`
  }
  return ''
}

async function getCompanySettingsMap(companyId: number): Promise<Record<string, string>> {
  const res = await pool.query<{ option: string; value: string }>(
    'SELECT option, value FROM company_settings WHERE company_id = $1',
    [companyId]
  )
  const map: Record<string, string> = {}
  for (const r of res.rows) map[r.option] = r.value
  return map
}

async function getCompanyAddress(companyId: number) {
  return queryOne<any>(
    `SELECT a.*, c.name AS country_name
     FROM addresses a
     LEFT JOIN countries c ON c.id = a.country_id
     WHERE a.company_id = $1 AND a.customer_id IS NULL AND a.user_id IS NULL
     ORDER BY a.id ASC LIMIT 1`,
    [companyId]
  )
}

async function getCustomerAddresses(customerId: number) {
  const res = await pool.query<any>(
    `SELECT a.*, c.name AS country_name
     FROM addresses a
     LEFT JOIN countries c ON c.id = a.country_id
     WHERE a.customer_id = $1`,
    [customerId]
  )
  const billing = res.rows.find((a) => a.type === 'billing') || res.rows[0] || null
  const shipping = res.rows.find((a) => a.type === 'shipping') || null
  return { billing, shipping }
}

async function getCustomerCustomField(customerId: number, slug: string): Promise<string | null> {
  const row = await queryOne<{ string_answer: string | null }>(
    `SELECT cfv.string_answer
     FROM custom_field_values cfv
     JOIN custom_fields cf ON cf.id = cfv.custom_field_id
     WHERE cfv.custom_field_valuable_type LIKE '%Customer'
       AND cfv.custom_field_valuable_id = $1
       AND cf.slug = $2
     LIMIT 1`,
    [customerId, slug]
  )
  return row?.string_answer || null
}

function themeToPalette(brand: string, theme: PdfThemeConfig): BrandPalette {
  return {
    folder: brand,
    ...theme.colors,
  }
}

interface PlaceholderCtx {
  companyName?: string | null
  customerName?: string | null
  customerEmail?: string | null
  customerPhone?: string | null
  referenceNumber?: string | null
  docNumber?: string | null
}

function renderCustomFieldsHtml(params: {
  fields: PdfCustomField[]
  section: 'company' | 'details' | 'footer_info'
  docType: PdfDocKind
  ctx: PlaceholderCtx
  palette: BrandPalette
  isPaymentTable?: boolean
}): string {
  const matching = params.fields
    .filter((f) => f.section === params.section && f.docs.includes(params.docType))
    .map((f) => ({
      label: f.label.trim(),
      value: resolveCustomFieldPlaceholders(f.value, params.ctx),
    }))
    .filter((f) => f.label || f.value)

  if (!matching.length) return ''

  if (params.section === 'company') {
    const lines = matching
      .map(
        (f) =>
          `<div>${f.label ? `<strong style="color:${params.palette.ink};">${escapeHtml(f.label)}:</strong> ` : ''}${escapeHtml(f.value)}</div>`
      )
      .join('')
    return `<div style="margin-top:8px;padding-top:6px;border-top:1px solid ${params.palette.rule};font-size:9px;line-height:1.6;color:${params.palette.muted};">${lines}</div>`
  }

  if (params.section === 'details') {
    if (params.isPaymentTable) {
      return matching
        .map(
          (f) =>
            `<tr><td>${escapeHtml(f.label || 'Info')}</td><td>${escapeHtml(f.value)}</td></tr>`
        )
        .join('')
    }
    return matching
      .map(
        (f) =>
          `<tr><td class="meta-key">${escapeHtml(f.label || 'Info')}</td><td class="meta-val">${escapeHtml(f.value)}</td></tr>`
      )
      .join('')
  }

  // footer_info
  const rows = matching
    .map(
      (f) =>
        `<div style="margin-bottom:4px;font-size:9.5px;color:${params.palette.muted};">${
          f.label ? `<strong style="color:${params.palette.ink};">${escapeHtml(f.label)}:</strong> ` : ''
        }${escapeHtml(f.value)}</div>`
    )
    .join('')
  return `<div style="margin-top:16px;padding:12px 16px;background:${params.palette.panel};border:1px solid ${params.palette.rule};border-radius:8px;page-break-inside:avoid;">${rows}</div>`
}

function renderDocumentCustomFieldRows(fields: any[]): string {
  if (!Array.isArray(fields) || !fields.length) return ''
  return fields
    .map((f) => {
      const val =
        f.value ??
        f.string_answer ??
        f.number_answer ??
        f.date_answer ??
        f.time_answer ??
        f.date_time_answer ??
        (typeof f.boolean_answer === 'boolean' ? (f.boolean_answer ? 'Yes' : 'No') : '')
      if (val === null || val === undefined || String(val).trim() === '') return ''
      const label = f.label || f.name || 'Field'
      return `<tr><td class="meta-key">${escapeHtml(String(label))}</td><td class="meta-val">${escapeHtml(String(val))}</td></tr>`
    })
    .filter(Boolean)
    .join('')
}

function renderMastheadHtml(params: {
  brand: string
  logo: string | null
  companyName: string
  documentTitle: string
  documentReference?: string
  palette: BrandPalette
  theme?: PdfThemeConfig
}): string {
  const showLogo = params.theme ? params.theme.shared_fields.show_logo : true
  const showKicker = params.theme ? params.theme.shared_fields.show_header_kicker : true
  const showBadge = params.theme ? params.theme.shared_fields.show_document_number_badge : true
  const showStrip = params.theme ? params.theme.shared_fields.show_brand_strip : true
  const kickerText = params.theme
    ? params.theme.header_kicker
    : params.brand === 'hookitup-solutions'
    ? 'Hookitup Ltd (Pty)'
    : params.brand === 'sample-enterprises'
    ? 'SAMPLE ENTERPRISES'
    : params.companyName

  if (params.brand === 'sample-enterprises') {
    return `
      <table class="masthead" style="${showStrip ? '' : 'border-bottom:none;'}">
        <tr>
          <td style="width:48%;">
            ${
              showLogo && params.logo
                ? `<img class="logo" src="${params.logo}" alt="${escapeHtml(params.companyName)}" />`
                : `<div class="brand-fallback">${escapeHtml(params.companyName.toUpperCase())}</div>`
            }
          </td>
          <td class="doc-type">
            ${showKicker && kickerText ? `<div class="eyebrow">${escapeHtml(kickerText)}</div>` : ''}
            <h1>${escapeHtml(params.documentTitle)}</h1>
            ${showBadge && params.documentReference ? `<div class="doc-number">${escapeHtml(params.documentReference)}</div>` : ''}
          </td>
        </tr>
      </table>`
  }

  return `
    <div class="header">
      <div class="logo-container">
        ${
          showLogo && params.logo
            ? `<img src="${params.logo}" alt="${escapeHtml(params.companyName)}" />`
            : `<div style="font-size:20px;font-weight:800;color:${params.palette.ink};">${escapeHtml(params.companyName)}</div>`
        }
      </div>
      <div class="header-right">
        ${showKicker && kickerText ? `<div class="invoice-kicker">${escapeHtml(kickerText)}</div>` : ''}
        <div class="header-title">${escapeHtml(params.documentTitle)}</div>
        ${showBadge && params.documentReference ? `<div class="header-number">${escapeHtml(params.documentReference)}</div>` : ''}
      </div>
      <div class="clearfix"></div>
    </div>
    ${showStrip ? '<div class="brand-strip"></div>' : ''}`
}

function renderFooterHtml(brand: string, companyName: string, theme?: PdfThemeConfig): string {
  if (theme && !theme.shared_fields.show_footer) return ''

  const footerStyle = theme
    ? theme.footer_style
    : brand === 'hookitup-solutions'
    ? 'branded_dark'
    : 'simple'

  if (footerStyle === 'branded_dark') {
    const heading = theme ? theme.footer_heading || companyName : 'Hookitup Solutions'
    const thanks = theme ? theme.footer_thanks : 'Thank you.'
    const tagline = theme ? theme.footer_tagline : 'Software · Web · Cloud · Automation'
    const showLegal = theme ? theme.shared_fields.show_footer_legal_links : true

    return `
      <div class="footer-bg">
        <div class="footer-inner">
          <div class="footer-links">
            <strong style="color:#FFFFFF;">${escapeHtml(heading)}</strong>${
              showLegal
                ? `<br>
            <a href="${escapeHtml(deploymentUrls.legal_base_url)}/terms" target="_blank">Terms</a>
            <a href="${escapeHtml(deploymentUrls.legal_base_url)}/privacy" target="_blank">Privacy</a>
            <a href="${escapeHtml(deploymentUrls.legal_base_url)}/refund-policy" target="_blank">Refunds</a>`
                : ''
            }
          </div>
          <div class="footer-text">
            ${thanks ? `<span class="footer-thanks">${escapeHtml(thanks)}</span>` : ''}${
              thanks && tagline ? '<br>' : ''
            }${tagline ? escapeHtml(tagline) : ''}
          </div>
          <div class="clearfix"></div>
        </div>
      </div>`
  }

  const rawText = theme
    ? theme.footer_text
    : brand === 'sample-enterprises'
    ? 'SAMPLE ENTERPRISES · Global supply. Trusted partnerships.'
    : `${companyName} · Generated by workx`
  const resolved = rawText.replace(/\{COMPANY_NAME\}/g, companyName)
  if (!resolved.trim()) return ''
  return `<div class="footer">${escapeHtml(resolved)}</div>`
}

function renderItemsTableHtml(params: {
  items: any[]
  currency: any
  taxes: any[]
  subTotal: number
  discountVal: number
  discountType?: string | null
  discount?: number | null
  taxTotal: number
  total: number
  dueAmount?: number
  totalPaid?: number
  taxPerItem: boolean
  discountPerItem: boolean
  accentColor: string
  panelColor?: string
  showItemNumbers?: boolean
  showItemDescriptions?: boolean
  showPaidAndBalance?: boolean
}): string {
  const showNumbers = params.showItemNumbers !== false
  const showDescriptions = params.showItemDescriptions !== false
  const showPaidAndBalance = params.showPaidAndBalance !== false
  const itemColWidth = params.discountPerItem
    ? showNumbers
      ? '38%'
      : '44%'
    : showNumbers
    ? '46%'
    : '52%'

  const rowsHtml = params.items
    .map(
      (item, idx) => `
      <tr class="item-row">
        ${showNumbers ? `<td class="text-right item-cell">${idx + 1}</td>` : ''}
        <td class="text-left item-cell">
          <div style="font-weight:700;">${escapeHtml(item.name || '')}</div>
          ${showDescriptions && item.description ? `<div class="item-description">${escapeHtml(item.description).replace(/\n/g, '<br>')}</div>` : ''}
        </td>
        <td class="text-right item-cell">${item.quantity}${item.unit_name ? ` ${escapeHtml(item.unit_name)}` : ''}</td>
        <td class="text-right item-cell">${formatMoney(item.price, params.currency)}</td>
        ${
          params.discountPerItem
            ? `<td class="text-right item-cell">${
                item.discount_type === 'percentage' ? `${item.discount || 0}%` : formatMoney(item.discount_val || 0, params.currency)
              }</td>`
            : ''
        }
        <td class="text-right item-cell" style="font-weight:700;">${formatMoney(item.total, params.currency)}</td>
      </tr>`
    )
    .join('')

  const taxRows = params.taxes
    .map(
      (t) => `
      <tr>
        <td class="total-table-attribute-label">${escapeHtml(t.name)} (${t.percent}%)</td>
        <td class="total-table-attribute-value">${formatMoney(t.amount, params.currency)}</td>
      </tr>`
    )
    .join('')

  return `
    <div class="items-table">
      <table>
        <thead>
          <tr class="item-table-heading-row">
            ${showNumbers ? '<th width="6%" class="text-right">#</th>' : ''}
            <th width="${itemColWidth}" class="text-left">Items</th>
            <th width="14%" class="text-right">Quantity</th>
            <th width="16%" class="text-right">Price</th>
            ${params.discountPerItem ? '<th width="12%" class="text-right">Discount</th>' : ''}
            <th width="18%" class="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="total-display-container">
      <table class="total-display-table">
        <tr>
          <td class="total-table-attribute-label">Subtotal</td>
          <td class="total-table-attribute-value">${formatMoney(params.subTotal, params.currency)}</td>
        </tr>
        ${
          !params.discountPerItem && params.discountVal > 0
            ? `<tr>
                <td class="total-table-attribute-label">Discount ${params.discountType === 'percentage' ? `(${params.discount}%)` : ''}</td>
                <td class="total-table-attribute-value">-${formatMoney(params.discountVal, params.currency)}</td>
              </tr>`
            : ''
        }
        ${taxRows || (params.taxTotal > 0 ? `<tr><td class="total-table-attribute-label">Tax</td><td class="total-table-attribute-value">${formatMoney(params.taxTotal, params.currency)}</td></tr>` : '')}
        <tr style="background:${params.panelColor || '#F8FAFC'};">
          <td class="total-table-attribute-label" style="font-weight:800;font-size:11px;color:${params.accentColor};">Total</td>
          <td class="total-table-attribute-value" style="font-weight:800;font-size:12px;color:${params.accentColor};">${formatMoney(params.total, params.currency)}</td>
        </tr>
        ${
          showPaidAndBalance && params.totalPaid !== undefined && params.totalPaid > 0
            ? `<tr>
                <td class="total-table-attribute-label">Paid</td>
                <td class="total-table-attribute-value">${formatMoney(params.totalPaid, params.currency)}</td>
              </tr>`
            : ''
        }
        ${
          showPaidAndBalance && params.dueAmount !== undefined
            ? `<tr>
                <td class="total-table-attribute-label" style="font-weight:700;">Balance Due</td>
                <td class="total-table-attribute-value" style="font-weight:800;">${formatMoney(params.dueAmount, params.currency)}</td>
              </tr>`
            : ''
        }
      </table>
      <div class="clearfix"></div>
    </div>`
}

function renderInvoiceDocumentHtml(params: {
  invoice: any
  company: any
  customer: any
  currency: any
  items: any[]
  taxes: any[]
  totalPaid: number
  dateFormat: string
  companyAddressHtml: string
  billingHtml: string
  shippingHtml: string
  brand: string
  logo: string | null
  isSample: boolean
  paystackUrl: string | null
  paused: boolean
  banking: Record<string, any>
  customerReg: string | null
  customerVat: string | null
  invoiceProjectHtml: string
  invoiceAttachmentsHtml: string
  docCustomFields: any[]
  theme: PdfThemeConfig
}): string {
  const {
    invoice,
    company,
    customer,
    currency,
    items,
    taxes,
    totalPaid,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    shippingHtml,
    brand,
    logo,
    isSample,
    paystackUrl,
    paused,
    banking,
    customerReg,
    customerVat,
    invoiceProjectHtml,
    invoiceAttachmentsHtml,
    docCustomFields,
    theme,
  } = params

  const palette = themeToPalette(brand, theme)
  const invCfg = theme.invoice
  const invF = invCfg.fields
  const companyName = company?.name || 'workx'
  const placeholderCtx: PlaceholderCtx = {
    companyName,
    customerName: customer?.name,
    customerEmail: customer?.email,
    customerPhone: customer?.phone,
    referenceNumber: invoice.reference_number,
    docNumber: invoice.invoice_number,
  }

  const rawNotes = invoice.notes || invCfg.default_notes || ''
  const formattedInvoiceNotes = invF.show_notes ? sanitizeRichNotesHtml(rawNotes) : ''

  const itemsSection = renderItemsTableHtml({
    items,
    currency,
    taxes,
    subTotal: invoice.sub_total,
    discountVal: invoice.discount_val || 0,
    discountType: invoice.discount_type,
    discount: invoice.discount,
    taxTotal: invoice.tax || 0,
    total: invoice.total,
    dueAmount: invoice.due_amount,
    totalPaid,
    taxPerItem: invoice.tax_per_item === 'YES',
    discountPerItem: invoice.discount_per_item === 'YES',
    accentColor: palette.ink,
    panelColor: palette.panel,
    showItemNumbers: invF.show_item_numbers,
    showItemDescriptions: invF.show_item_descriptions,
    showPaidAndBalance: invF.show_paid_and_balance,
  })

  const bankRows = invF.show_bank_details
    ? Object.entries(bankFields)
        .filter(([key]) => banking && banking[key])
        .map(([key, label]) => `<tr><td class="bank-key">${label}</td><td class="bank-value">${escapeHtml(banking[key])}</td></tr>`)
        .join('')
    : ''

  const bankBlock =
    (bankRows
      ? `<div class="${isSample ? 'banking' : 'bank-card'}"><div class="bank-label">${escapeHtml(invCfg.bank_label)}</div>
    <table class="bank-grid">${bankRows}<tr><td class="bank-key">${escapeHtml(invCfg.bank_ref_label)}</td><td class="bank-value">${escapeHtml(invoice.invoice_number)}</td></tr></table></div>`
      : '') +
    (!isSample && formattedInvoiceNotes
      ? `<div class="notes"><div class="notes-label">${escapeHtml(invCfg.notes_label)}</div><div class="rich-notes">${formattedInvoiceNotes}</div></div>`
      : '')

  const paystackCard =
    invF.show_paystack_card && (paystackUrl || paused)
      ? `<div style="margin-top:18px;padding:14px 16px;background:${palette.highlight};border:1px solid ${palette.rule};border-radius:10px;display:flex;justify-content:space-between;align-items:center;page-break-inside:avoid;">
         <div>
           <div style="font-size:11px;font-weight:800;color:${palette.ink};">Paystack</div>
           <div style="font-size:9px;color:${palette.muted};margin-top:3px;">${
             paused
               ? 'Online payments are paused.' + (bankRows ? ' Use the bank transfer details below.' : '')
               : 'Confirm your outstanding balance before paying online.'
           }</div>
         </div>
         ${
           paystackUrl
             ? `<a href="${escapeHtml(paystackUrl)}" target="_blank" style="padding:9px 18px;background:${palette.accent};color:#fff;text-decoration:none;border-radius:8px;font-weight:800;font-size:10px;">Pay now</a>`
             : '<span style="padding:9px 18px;background:#d6e1ed;color:#475569;border-radius:8px;font-size:10px;font-weight:700;">Pay now · Paused</span>'
         }
       </div>`
      : ''

  const companyCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'company',
    docType: 'invoice',
    ctx: placeholderCtx,
    palette,
  })
  const detailsCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'details',
    docType: 'invoice',
    ctx: placeholderCtx,
    palette,
  })
  const footerInfoCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'footer_info',
    docType: 'invoice',
    ctx: placeholderCtx,
    palette,
  })
  const docCustomRows = invF.show_document_custom_fields ? renderDocumentCustomFieldRows(docCustomFields) : ''

  const showFromCard = theme.shared_fields.show_company_address || Boolean(companyCustomHtml)

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(invCfg.title)} - ${escapeHtml(invoice.invoice_number)}</title>
  <style>
    @page { margin: ${isSample ? '34px 38px 44px' : '0'}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DejaVu Sans", Arial, sans-serif; font-size: 10px; line-height: 1.5; color: ${palette.ink}; background: #fff; }
    table { border-collapse: collapse; }
    .text-left { text-align: left; } .text-right { text-align: right; } .text-center { text-align: center; }
    .clearfix { clear: both; }
    /* Hookitup & Default Header */
    .header { padding: 28px 40px 24px; background: ${palette.panel}; border-bottom: 1px solid ${palette.rule}; }
    .logo-container { float: left; width: 55%; }
    .logo-container img { max-height: 58px; max-width: 200px; }
    .header-right { float: right; width: 45%; text-align: right; }
    .invoice-kicker { margin-bottom: 3px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
    .header-title { color: ${palette.ink}; font-size: 26px; font-weight: 800; line-height: 1; }
    .header-number { display: inline-block; margin-top: 9px; padding: 5px 10px; color: ${palette.muted}; background: #fff; border: 1px solid ${palette.rule}; border-radius: 12px; font-size: 9px; font-weight: 700; }
    .brand-strip { width: 100%; height: 4px; background: ${palette.strip}; }
    /* Sample Masthead */
    .masthead { width: 100%; border-bottom: 3px solid ${palette.strip}; padding-bottom: 17px; }
    .masthead td { vertical-align: middle; }
    .logo { width: 164px; max-height: 116px; object-fit: contain; }
    .brand-fallback { color: ${palette.ink}; font-weight: 800; font-size: 21px; letter-spacing: 1.4px; }
    .brand-fallback small { display: block; font-size: 10px; letter-spacing: 4px; color: ${palette.accent}; }
    .doc-type { text-align: right; }
    .doc-type .eyebrow { font-size: 9px; color: ${palette.accent}; text-transform: uppercase; letter-spacing: 2px; font-weight: bold; }
    .doc-type h1 { font-size: 28px; margin: 4px 0 5px; color: ${palette.ink}; font-weight: 800; }
    .doc-number { font-size: 11px; color: ${palette.muted}; }
    /* Body Layout */
    .wrap { padding: ${isSample ? '20px 0 0' : '24px 40px 28px'}; }
    .info-grid { width: 100%; margin-bottom: 20px; }
    .info-grid td { vertical-align: top; }
    .info-card { padding: 14px 16px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .date-card { padding: 14px 16px; background: ${palette.highlight}; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .info-label { margin-bottom: 6px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; }
    .info-text, .info-card p, .info-card h3 { margin: 0 0 3px; font-size: 9.5px; color: ${palette.muted}; line-height: 1.5; }
    .info-card h3 { color: ${palette.ink}; font-size: 11px; font-weight: 700; }
    .meta-table { width: 100%; }
    .meta-table td { padding: 4px 0; font-size: 9.5px; }
    .meta-key { color: ${palette.muted}; }
    .meta-val { text-align: right; font-weight: 700; color: ${palette.ink}; }
    .company-ids { margin-top: 8px; font-size: 9px; line-height: 1.7; color: ${palette.muted}; }
    .attention { margin-top: 8px; font-size: 9.5px; color: ${palette.ink}; }
    /* Items Table */
    .items-table { width: 100%; margin-top: 16px; }
    .items-table table { width: 100%; }
    tr.item-table-heading-row th { background: ${palette.tableHead}; color: #fff; padding: 9px 10px; font-size: 9px; text-transform: uppercase; letter-spacing: 0.5px; }
    tr.item-row td { padding: 10px; border-bottom: 1px solid ${palette.rule}; font-size: 9.5px; vertical-align: top; }
    tr.item-row:nth-child(even) td { background: ${palette.panel}; }
    .item-description { font-size: 8.5px; color: ${palette.muted}; margin-top: 2px; }
    .total-display-container { margin-top: 18px; }
    .total-display-table { float: right; width: 46%; border: 1px solid ${palette.rule}; border-radius: 8px; overflow: hidden; }
    .total-display-table td { padding: 7px 12px; border-bottom: 1px solid ${palette.rule}; font-size: 9.5px; }
    .total-table-attribute-label { color: ${palette.muted}; }
    .total-table-attribute-value { text-align: right; font-weight: 700; color: ${palette.ink}; }
    /* Bank Cards */
    .footer-container { margin-top: 24px; page-break-inside: avoid; }
    .bank-card { margin-top: 18px; padding: 14px 16px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-radius: 10px; }
    .bank-label { font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: ${palette.accent}; margin-bottom: 8px; }
    .bank-grid { width: 100%; }
    .bank-grid td { padding: 3px 0; font-size: 9.5px; }
    .bank-key { color: ${palette.muted}; width: 40%; }
    .bank-value { font-weight: 700; color: ${palette.ink}; }
    .notes-block, .notes { margin-top: 14px; padding-top: 12px; border-top: 1px solid ${palette.rule}; color: ${palette.muted}; font-size: 9.5px; }
    .notes-label { font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: ${palette.accent}; margin-bottom: 4px; }
    .rich-notes ul { list-style-type: disc; margin: 4px 0 6px 18px; padding: 0; }
    .rich-notes ol { list-style-type: decimal; margin: 4px 0 6px 18px; padding: 0; }
    .rich-notes li { margin: 2px 0; }
    .rich-notes p { margin: 0 0 5px; }
    .rich-notes h3, .rich-notes h4 { margin: 6px 0 4px; font-size: 10.5px; font-weight: 700; color: ${palette.ink}; }
    .rich-notes a { color: ${palette.accent}; }
    .banking { margin-top: 24px; padding: 14px 16px; background: ${palette.panel}; border-left: 3px solid ${palette.strip}; page-break-inside: avoid; }
    .banking-title { color: ${palette.accent}; letter-spacing: 1.5px; text-transform: uppercase; font-weight: bold; font-size: 9px; margin-bottom: 8px; }
    .banking table { width: 100%; }
    .banking td { padding: 3px 0; color: ${palette.muted}; font-size: 9.5px; }
    .banking td:last-child { text-align: right; font-weight: bold; color: ${palette.ink}; }
    /* Footers */
    .footer-bg { margin-top: 26px; background: ${palette.ink}; color: #CBD5E1; padding: 18px 40px; }
    .footer-links { float: left; font-size: 9px; line-height: 1.7; }
    .footer-links a { color: #93C5FD; text-decoration: none; margin-right: 10px; }
    .footer-text { float: right; text-align: right; font-size: 9px; line-height: 1.6; }
    .footer-thanks { font-weight: 700; color: #fff; font-size: 10px; }
    .footer { margin-top: 28px; padding: 12px 0; border-top: 1px solid ${palette.rule}; text-align: center; font-size: 9px; color: ${palette.muted}; }
  </style>
</head>
<body>
  ${renderMastheadHtml({
    brand,
    logo,
    companyName,
    documentTitle: invCfg.title,
    documentReference: `#${invoice.invoice_number}`,
    palette,
    theme,
  })}
  <div class="wrap">
    <table class="info-grid">
      <tr>
        ${
          showFromCard
            ? `<td style="width:36%;padding-right:10px;">
          <div class="info-card">
            <div class="info-label">${escapeHtml(invCfg.from_label)}</div>
            ${theme.shared_fields.show_company_address ? companyAddressHtml || `<p>${escapeHtml(companyName)}</p>` : ''}
            ${companyCustomHtml}
          </div>
        </td>`
            : ''
        }
        <td style="width:${showFromCard ? '36%' : '64%'};padding-right:10px;">
          <div class="info-card">
            <div class="info-label">${escapeHtml(invCfg.bill_to_label)}</div>
            ${billingHtml || `<p>${escapeHtml(customer?.name || '')}</p>`}
            ${
              invF.show_customer_ids && (customerReg || customerVat)
                ? `<div class="company-ids">
                     ${customerReg ? `<strong>Company registration:</strong> ${escapeHtml(customerReg)}<br>` : ''}
                     ${customerVat ? `<strong>VAT number:</strong> ${escapeHtml(customerVat)}` : ''}
                   </div>`
                : ''
            }
            ${invF.show_customer_attention && customer?.contact_name ? `<div class="attention"><strong>Attention:</strong> ${escapeHtml(customer.contact_name)}</div>` : ''}
            ${invF.show_shipping_address && shippingHtml ? `<div style="margin-top:10px;padding-top:8px;border-top:1px solid ${palette.rule};"><div class="info-label">${escapeHtml(invCfg.ship_to_label)}</div>${shippingHtml}</div>` : ''}
          </div>
        </td>
        <td style="width:${showFromCard ? '28%' : '36%'};">
          <div class="date-card">
            <div class="info-label">${escapeHtml(invCfg.details_label)}</div>
            <table class="meta-table">
              <tr><td class="meta-key">${escapeHtml(invCfg.number_label)}</td><td class="meta-val">${escapeHtml(invoice.invoice_number)}</td></tr>
              <tr><td class="meta-key">${escapeHtml(invCfg.date_label)}</td><td class="meta-val">${formatDateStr(invoice.invoice_date, dateFormat)}</td></tr>
              ${invF.show_due_date ? `<tr><td class="meta-key">${escapeHtml(invCfg.due_date_label)}</td><td class="meta-val">${formatDateStr(invoice.due_date, dateFormat)}</td></tr>` : ''}
              ${invF.show_status ? `<tr><td class="meta-key">${escapeHtml(invCfg.status_label)}</td><td class="meta-val">${escapeHtml(invoice.paid_status)}</td></tr>` : ''}
              ${invF.show_reference_number && invoice.reference_number ? `<tr><td class="meta-key">${escapeHtml(invCfg.reference_label)}</td><td class="meta-val">${escapeHtml(invoice.reference_number)}</td></tr>` : ''}
              ${docCustomRows}
              ${detailsCustomHtml}
            </table>
          </div>
        </td>
      </tr>
    </table>

    ${invF.show_project_card ? invoiceProjectHtml : ''}
    ${itemsSection}
    ${invF.show_attachments_card ? invoiceAttachmentsHtml : ''}
    ${paystackCard}

    ${isSample && formattedInvoiceNotes ? `<div class="notes"><div class="notes-label">${escapeHtml(invCfg.notes_label)}</div><div class="rich-notes">${formattedInvoiceNotes}</div></div>` : ''}
    ${bankBlock}
    ${footerInfoCustomHtml}
  </div>
  ${renderFooterHtml(brand, companyName, theme)}
</body>
</html>`
}

export async function buildInvoiceHtml(invoiceIdOrHash: number | string): Promise<string | null> {
  const byId = typeof invoiceIdOrHash === 'number'
  const invoice = await queryOne<any>(
    `SELECT * FROM invoices WHERE ${byId ? 'id = $1' : 'unique_hash = $1'}`,
    [invoiceIdOrHash]
  )
  if (!invoice) return null

  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [invoice.company_id])
  const customer = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [invoice.customer_id])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    invoice.currency_id || customer?.currency_id || 4,
  ])
  const itemsRes = await pool.query<any>(
    'SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC',
    [invoice.id]
  )
  const taxesRes = await pool.query<any>(
    'SELECT * FROM taxes WHERE invoice_id = $1 AND invoice_item_id IS NULL ORDER BY id ASC',
    [invoice.id]
  )
  const paymentsRes = await pool.query<{ paid: number }>(
    'SELECT COALESCE(SUM(applied_amount), 0)::bigint AS paid FROM payments WHERE reversed_at IS NULL AND invoice_id = $1',
    [invoice.id]
  )

  const settings = await getCompanySettingsMap(invoice.company_id)
  const dateFormat = settings.carbon_date_format || 'd M Y'
  const compAddr = await getCompanyAddress(invoice.company_id)
  const custAddrs = customer ? await getCustomerAddresses(customer.id) : { billing: null, shipping: null }

  const companyAddressHtml = renderAddressFormat(
    settings.invoice_company_address_format,
    compAddr,
    'COMPANY',
    company?.name
  )
  const billingHtml = renderAddressFormat(
    settings.invoice_billing_address_format,
    custAddrs.billing,
    'BILLING',
    customer?.name
  )
  const shippingHtml = custAddrs.shipping
    ? renderAddressFormat(settings.invoice_shipping_address_format, custAddrs.shipping, 'SHIPPING', customer?.name)
    : ''

  const brand = getCompanyBrandFolder(invoice.company_id)
  const theme = parseCompanyPdfTheme(invoice.company_id, company?.name, settings)
  const palette = themeToPalette(brand, theme)
  const logo = await getCompanyLogoDataUri(invoice.company_id)
  const templateName = resolveTemplateName('invoice', invoice.company_id, invoice.template_name)
  const totalPaid = paymentsRes.rows[0]?.paid || 0

  const isSample = brand === 'sample-enterprises' || templateName === 'sample_invoice_updated'
  const checkout = await invoiceCheckout(invoice)
  const paystackUrl = checkout.payment_url || checkout.payment_preview_url
  const paused = checkout.payment_paused
  const banking = invoice.status === 'DRAFT' ? company?.banking : invoice.banking_snapshot
  if (banking == null) {
    throw Object.assign(new Error('Legacy invoice needs banking review'), {
      status: 409,
      publicMessage: 'Review original bank instructions before regeneration.',
    })
  }

  const customerReg =
    theme.invoice.fields.show_customer_ids && customer
      ? await getCustomerCustomField(customer.id, 'CUSTOM_CUSTOMER_COMPANY_REGISTRATION')
      : null
  const customerVat =
    theme.invoice.fields.show_customer_ids && customer
      ? await getCustomerCustomField(customer.id, 'CUSTOM_CUSTOMER_VAT_NUMBER')
      : null
  const invoiceProjectHtml = theme.invoice.fields.show_project_card
    ? await buildAttachedProjectCardHtml({
        companyId: invoice.company_id,
        projectId: invoice.project_id,
        colabSlug: invoice.colab_project_slug,
        colabName: invoice.colab_project_name,
        palette,
      })
    : ''
  const invoiceAttachmentsHtml = theme.invoice.fields.show_attachments_card
    ? await buildAttachedFilesCardHtml({
        companyId: invoice.company_id,
        docType: 'invoice',
        docId: invoice.id,
        palette,
      })
    : ''
  const docCustomFields = theme.invoice.fields.show_document_custom_fields
    ? await getCustomFieldValues('Crater\\Models\\Invoice', invoice.id, invoice.company_id)
    : []

  return renderInvoiceDocumentHtml({
    invoice,
    company,
    customer,
    currency,
    items: itemsRes.rows,
    taxes: taxesRes.rows,
    totalPaid,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    shippingHtml,
    brand,
    logo,
    isSample,
    paystackUrl,
    paused,
    banking,
    customerReg,
    customerVat,
    invoiceProjectHtml,
    invoiceAttachmentsHtml,
    docCustomFields,
    theme,
  })
}

function renderEstimateDocumentHtml(params: {
  estimate: any
  company: any
  customer: any
  currency: any
  items: any[]
  taxes: any[]
  dateFormat: string
  companyAddressHtml: string
  billingHtml: string
  brand: string
  logo: string | null
  projectButtonHtml: string
  estimateAttachmentsHtml: string
  docCustomFields: any[]
  theme: PdfThemeConfig
}): string {
  const {
    estimate,
    company,
    customer,
    currency,
    items,
    taxes,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    brand,
    logo,
    projectButtonHtml,
    estimateAttachmentsHtml,
    docCustomFields,
    theme,
  } = params

  const palette = themeToPalette(brand, theme)
  const estCfg = theme.estimate
  const estF = estCfg.fields
  const companyName = company?.name || 'workx'
  const placeholderCtx: PlaceholderCtx = {
    companyName,
    customerName: customer?.name,
    customerEmail: customer?.email,
    customerPhone: customer?.phone,
    referenceNumber: estimate.reference_number,
    docNumber: estimate.estimate_number,
  }

  let bodyContent = ''
  if (estimate.has_options) {
    const opt1Items = items.filter((i) => !i.option_type || i.option_type === 'both' || i.option_type === 'option_1')
    const opt2Items = items.filter((i) => !i.option_type || i.option_type === 'both' || i.option_type === 'option_2')
    const opt1Total = opt1Items.reduce((s, i) => s + Number(i.total || 0), 0)
    const opt2Total = opt2Items.reduce((s, i) => s + Number(i.total || 0), 0)
    const opt1Url = `${env.appUrl}/estimates/${estimate.unique_hash}/choose-option/option_1`
    const opt2Url = `${env.appUrl}/estimates/${estimate.unique_hash}/choose-option/option_2`

    const renderOptCard = (
      optKey: 'option_1' | 'option_2',
      label: string,
      title: string,
      desc: string | null,
      optItems: any[],
      total: number,
      url: string
    ) => {
      const isSelected = estimate.selected_option === optKey
      const otherSelected = estimate.selected_option && estimate.selected_option !== optKey
      return `
        <div style="margin-bottom:20px;border:1px solid ${isSelected ? '#10B981' : palette.rule};border-radius:10px;padding:14px;background:${isSelected ? '#F0FDF4' : palette.panel};">
          <table width="100%" style="margin-bottom:10px;">
            <tr>
              <td style="vertical-align:middle;">
                <span style="display:inline-block;padding:3px 8px;background:${optKey === 'option_1' ? palette.accent : palette.ink};color:#fff;font-size:8px;font-weight:700;text-transform:uppercase;border-radius:6px;">${label}</span>
                <span style="font-size:12px;font-weight:700;color:${palette.ink};margin-left:8px;">${escapeHtml(title)}</span>
              </td>
              <td style="text-align:right;vertical-align:middle;">
                ${
                  isSelected
                    ? `<span style="display:inline-block;padding:5px 12px;background:#10B981;color:#fff;border-radius:6px;font-weight:700;font-size:9px;">✓ SELECTED OPTION</span>`
                    : otherSelected
                    ? `<span style="display:inline-block;padding:5px 10px;background:#E2E8F0;color:#64748B;border-radius:6px;font-weight:700;font-size:9px;">Not Selected</span>`
                    : `<a href="${url}" style="display:inline-block;padding:6px 14px;background:${optKey === 'option_1' ? palette.accent : palette.ink};color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:9px;">✓ Select ${label}</a>`
                }
              </td>
            </tr>
          </table>
          ${desc ? `<div style="color:${palette.muted};font-size:9px;margin-bottom:10px;">${escapeHtml(desc).replace(/\n/g, '<br>')}</div>` : ''}
          <table width="100%" class="items-table">
            <thead>
              <tr class="item-table-heading-row">
                ${estF.show_item_numbers ? '<th width="6%" class="text-right">#</th>' : ''}
                <th width="${estF.show_item_numbers ? '44%' : '50%'}" class="text-left">Item</th>
                <th width="14%" class="text-right">Qty</th>
                <th width="16%" class="text-right">Price</th>
                <th width="20%" class="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${optItems
                .map(
                  (it, idx) => `<tr class="item-row">
                    ${estF.show_item_numbers ? `<td class="text-right">${idx + 1}</td>` : ''}
                    <td><strong>${escapeHtml(it.name)}</strong>${estF.show_item_descriptions && it.description ? `<div class="item-description">${escapeHtml(it.description).replace(/\n/g, '<br>')}</div>` : ''}</td>
                    <td class="text-right">${it.quantity} ${escapeHtml(it.unit_name || '')}</td>
                    <td class="text-right">${formatMoney(it.price, currency)}</td>
                    <td class="text-right"><strong>${formatMoney(it.total, currency)}</strong></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
          <div style="margin-top:10px;padding:8px 12px;background:#fff;border:1px solid ${palette.rule};border-radius:6px;text-align:right;">
            <span style="font-size:9px;color:${palette.muted};text-transform:uppercase;margin-right:10px;">${escapeHtml(title)} Total:</span>
            <strong style="font-size:12px;color:${palette.accent};">${formatMoney(total, currency)}</strong>
          </div>
        </div>`
    }

    bodyContent = `
      <div style="margin-bottom:14px;padding:10px 14px;background:${palette.highlight};border:1px solid ${palette.rule};border-left:4px solid ${palette.accent};border-radius:6px;">
        <strong style="color:${palette.ink};font-size:10px;">Please Choose One of the 2 Options Below</strong>
        <div style="color:${palette.muted};font-size:8.5px;margin-top:2px;">Click your preferred option's selection button to confirm and approve this quote.</div>
      </div>
      ${renderOptCard('option_1', 'Option 1', estimate.option1_title || 'Option 1', estimate.option1_description, opt1Items, opt1Total, opt1Url)}
      ${renderOptCard('option_2', 'Option 2', estimate.option2_title || 'Option 2', estimate.option2_description, opt2Items, opt2Total, opt2Url)}
    `
  } else {
    bodyContent = renderItemsTableHtml({
      items,
      currency,
      taxes,
      subTotal: estimate.sub_total,
      discountVal: estimate.discount_val || 0,
      discountType: estimate.discount_type,
      discount: estimate.discount,
      taxTotal: estimate.tax || 0,
      total: estimate.total,
      taxPerItem: estimate.tax_per_item === 'YES',
      discountPerItem: estimate.discount_per_item === 'YES',
      accentColor: palette.ink,
      panelColor: palette.panel,
      showItemNumbers: estF.show_item_numbers,
      showItemDescriptions: estF.show_item_descriptions,
    })
  }

  const rawNotes = estimate.notes || estCfg.default_notes || ''
  const formattedEstimateNotes = estF.show_notes ? sanitizeRichNotesHtml(rawNotes) : ''

  const companyCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'company',
    docType: 'estimate',
    ctx: placeholderCtx,
    palette,
  })
  const detailsCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'details',
    docType: 'estimate',
    ctx: placeholderCtx,
    palette,
  })
  const footerInfoCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'footer_info',
    docType: 'estimate',
    ctx: placeholderCtx,
    palette,
  })
  const docCustomRows = estF.show_document_custom_fields ? renderDocumentCustomFieldRows(docCustomFields) : ''
  const showFromCard = theme.shared_fields.show_company_address || Boolean(companyCustomHtml)

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(estCfg.title)} - ${escapeHtml(estimate.estimate_number)}</title>
  <style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DejaVu Sans", Arial, sans-serif; font-size: 10px; line-height: 1.5; color: ${palette.ink}; background: #fff; }
    table { border-collapse: collapse; }
    .text-left { text-align: left; } .text-right { text-align: right; }
    .clearfix { clear: both; }
    .header { padding: 26px 40px 22px; background: ${palette.panel}; border-bottom: 1px solid ${palette.rule}; }
    .logo-container { float: left; width: 55%; }
    .logo-container img { max-height: 58px; max-width: 200px; }
    .header-right { float: right; width: 45%; text-align: right; }
    .invoice-kicker { margin-bottom: 3px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
    .header-title { color: ${palette.ink}; font-size: 26px; font-weight: 800; line-height: 1; }
    .header-number { display: inline-block; margin-top: 9px; padding: 5px 10px; color: ${palette.muted}; background: #fff; border: 1px solid ${palette.rule}; border-radius: 12px; font-size: 9px; font-weight: 700; }
    .brand-strip { width: 100%; height: 4px; background: ${palette.strip}; }
    .masthead { width: 100%; border-bottom: 3px solid ${palette.strip}; padding: 24px 40px 17px; }
    .logo { width: 164px; max-height: 116px; object-fit: contain; }
    .brand-fallback { color: ${palette.ink}; font-weight: 800; font-size: 21px; }
    .doc-type { text-align: right; }
    .doc-type .eyebrow { font-size: 9px; color: ${palette.accent}; text-transform: uppercase; letter-spacing: 2px; font-weight: bold; }
    .doc-type h1 { font-size: 28px; margin: 4px 0 5px; color: ${palette.ink}; font-weight: 800; }
    .doc-number { font-size: 11px; color: ${palette.muted}; }
    .wrap { padding: 24px 40px 28px; }
    .info-grid { width: 100%; margin-bottom: 20px; }
    .info-grid td { vertical-align: top; }
    .info-card { padding: 14px 16px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .date-card { padding: 14px 16px; background: ${palette.highlight}; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .info-label { margin-bottom: 6px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; }
    .info-card p, .info-card h3 { margin: 0 0 3px; font-size: 9.5px; color: ${palette.muted}; }
    .info-card h3 { color: ${palette.ink}; font-size: 11px; }
    .meta-table { width: 100%; }
    .meta-table td { padding: 4px 0; font-size: 9.5px; }
    .meta-key { color: ${palette.muted}; }
    .meta-val { text-align: right; font-weight: 700; color: ${palette.ink}; }
    .items-table { width: 100%; margin-top: 12px; }
    .items-table table { width: 100%; }
    tr.item-table-heading-row th { background: ${palette.tableHead}; color: #fff; padding: 9px 10px; font-size: 9px; text-transform: uppercase; }
    tr.item-row td { padding: 10px; border-bottom: 1px solid ${palette.rule}; font-size: 9.5px; vertical-align: top; }
    tr.item-row:nth-child(even) td { background: ${palette.panel}; }
    .item-description { font-size: 8.5px; color: ${palette.muted}; margin-top: 2px; }
    .total-display-container { margin-top: 18px; }
    .total-display-table { float: right; width: 46%; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .total-display-table td { padding: 7px 12px; border-bottom: 1px solid ${palette.rule}; font-size: 9.5px; }
    .total-table-attribute-label { color: ${palette.muted}; }
    .total-table-attribute-value { text-align: right; font-weight: 700; color: ${palette.ink}; }
    .notes { margin-top: 18px; padding: 12px 16px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-radius: 8px; color: ${palette.muted}; }
    .notes-label { font-size: 8.5px; font-weight: 700; text-transform: uppercase; color: ${palette.accent}; margin-bottom: 4px; }
    .rich-notes ul { list-style-type: disc; margin: 4px 0 6px 18px; padding: 0; }
    .rich-notes ol { list-style-type: decimal; margin: 4px 0 6px 18px; padding: 0; }
    .rich-notes li { margin: 2px 0; }
    .rich-notes p { margin: 0 0 5px; }
    .rich-notes h3, .rich-notes h4 { margin: 6px 0 4px; font-size: 10.5px; font-weight: 700; color: ${palette.ink}; }
    .rich-notes a { color: ${palette.accent}; }
    .footer-bg { margin-top: 26px; background: ${palette.ink}; color: #CBD5E1; padding: 18px 40px; }
    .footer-links { float: left; font-size: 9px; line-height: 1.7; }
    .footer-links a { color: #93C5FD; text-decoration: none; margin-right: 10px; }
    .footer-text { float: right; text-align: right; font-size: 9px; line-height: 1.6; }
    .footer-thanks { font-weight: 700; color: #fff; font-size: 10px; }
    .footer { margin-top: 28px; padding: 12px 40px; border-top: 1px solid ${palette.rule}; text-align: center; font-size: 9px; color: ${palette.muted}; }
  </style>
</head>
<body>
  ${renderMastheadHtml({
    brand,
    logo,
    companyName,
    documentTitle: estCfg.title,
    documentReference: `#${estimate.estimate_number}`,
    palette,
    theme,
  })}
  <div class="wrap">
    <table class="info-grid">
      <tr>
        ${
          showFromCard
            ? `<td style="width:36%;padding-right:10px;">
          <div class="info-card">
            <div class="info-label">${escapeHtml(estCfg.from_label)}</div>
            ${theme.shared_fields.show_company_address ? companyAddressHtml || `<p>${escapeHtml(companyName)}</p>` : ''}
            ${companyCustomHtml}
          </div>
        </td>`
            : ''
        }
        <td style="width:${showFromCard ? '36%' : '64%'};padding-right:10px;">
          <div class="info-card">
            <div class="info-label">${escapeHtml(estCfg.to_label)}</div>
            ${billingHtml || `<p>${escapeHtml(customer?.name || '')}</p>`}
          </div>
        </td>
        <td style="width:${showFromCard ? '28%' : '36%'};">
          <div class="date-card">
            <div class="info-label">${escapeHtml(estCfg.details_label)}</div>
            <table class="meta-table">
              <tr><td class="meta-key">${escapeHtml(estCfg.number_label)}</td><td class="meta-val">${escapeHtml(estimate.estimate_number)}</td></tr>
              <tr><td class="meta-key">${escapeHtml(estCfg.date_label)}</td><td class="meta-val">${formatDateStr(estimate.estimate_date, dateFormat)}</td></tr>
              ${estF.show_expiry_date ? `<tr><td class="meta-key">${escapeHtml(estCfg.expiry_date_label)}</td><td class="meta-val">${formatDateStr(estimate.expiry_date, dateFormat)}</td></tr>` : ''}
              ${estF.show_status ? `<tr><td class="meta-key">${escapeHtml(estCfg.status_label)}</td><td class="meta-val">${escapeHtml(estimate.status)}</td></tr>` : ''}
              ${estF.show_reference_number && estimate.reference_number ? `<tr><td class="meta-key">${escapeHtml(estCfg.reference_label)}</td><td class="meta-val">${escapeHtml(estimate.reference_number)}</td></tr>` : ''}
              ${docCustomRows}
              ${detailsCustomHtml}
            </table>
          </div>
        </td>
      </tr>
    </table>

    ${estF.show_project_card ? projectButtonHtml : ''}
    ${bodyContent}
    ${estF.show_attachments_card ? estimateAttachmentsHtml : ''}

    ${formattedEstimateNotes ? `<div class="notes"><div class="notes-label">${escapeHtml(estCfg.notes_label)}</div><div class="rich-notes">${formattedEstimateNotes}</div></div>` : ''}
    ${footerInfoCustomHtml}
  </div>
  ${renderFooterHtml(brand, companyName, theme)}
</body>
</html>`
}

export async function buildEstimateHtml(estimateIdOrHash: number | string): Promise<string | null> {
  const byId = typeof estimateIdOrHash === 'number'
  const estimate = await queryOne<any>(
    `SELECT * FROM estimates WHERE ${byId ? 'id = $1' : 'unique_hash = $1'}`,
    [estimateIdOrHash]
  )
  if (!estimate) return null

  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [estimate.company_id])
  const customer = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [estimate.customer_id])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    estimate.currency_id || customer?.currency_id || 4,
  ])
  const itemsRes = await pool.query<any>(
    'SELECT * FROM estimate_items WHERE estimate_id = $1 ORDER BY id ASC',
    [estimate.id]
  )
  const taxesRes = await pool.query<any>(
    'SELECT * FROM taxes WHERE estimate_id = $1 AND estimate_item_id IS NULL ORDER BY id ASC',
    [estimate.id]
  )

  const settings = await getCompanySettingsMap(estimate.company_id)
  const dateFormat = settings.carbon_date_format || 'd M Y'
  const compAddr = await getCompanyAddress(estimate.company_id)
  const custAddrs = customer ? await getCustomerAddresses(customer.id) : { billing: null, shipping: null }

  const companyAddressHtml = renderAddressFormat(
    settings.estimate_company_address_format,
    compAddr,
    'COMPANY',
    company?.name
  )
  const billingHtml = renderAddressFormat(
    settings.estimate_billing_address_format,
    custAddrs.billing,
    'BILLING',
    customer?.name
  )

  const brand = getCompanyBrandFolder(estimate.company_id)
  const theme = parseCompanyPdfTheme(estimate.company_id, company?.name, settings)
  const palette = themeToPalette(brand, theme)
  const logo = await getCompanyLogoDataUri(estimate.company_id)

  const projectButtonHtml = theme.estimate.fields.show_project_card
    ? await buildAttachedProjectCardHtml({
        companyId: estimate.company_id,
        projectId: estimate.project_id,
        colabSlug: estimate.colab_project_slug,
        colabName: estimate.colab_project_name,
        palette,
      })
    : ''
  const estimateAttachmentsHtml = theme.estimate.fields.show_attachments_card
    ? await buildAttachedFilesCardHtml({
        companyId: estimate.company_id,
        docType: 'estimate',
        docId: estimate.id,
        palette,
      })
    : ''
  const docCustomFields = theme.estimate.fields.show_document_custom_fields
    ? await getCustomFieldValues('Crater\\Models\\Estimate', estimate.id, estimate.company_id)
    : []

  return renderEstimateDocumentHtml({
    estimate,
    company,
    customer,
    currency,
    items: itemsRes.rows,
    taxes: taxesRes.rows,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    brand,
    logo,
    projectButtonHtml,
    estimateAttachmentsHtml,
    docCustomFields,
    theme,
  })
}

function renderPaymentDocumentHtml(params: {
  payment: any
  company: any
  customer: any
  currency: any
  dateFormat: string
  companyAddressHtml: string
  billingHtml: string
  brand: string
  logo: string | null
  theme: PdfThemeConfig
}): string {
  const {
    payment,
    company,
    customer,
    currency,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    brand,
    logo,
    theme,
  } = params

  const palette = themeToPalette(brand, theme)
  const payCfg = theme.payment
  const payF = payCfg.fields
  const companyName = company?.name || 'workx'
  const placeholderCtx: PlaceholderCtx = {
    companyName,
    customerName: customer?.name,
    customerEmail: customer?.email,
    customerPhone: customer?.phone,
    referenceNumber: payment.invoice_number,
    docNumber: payment.payment_number,
  }

  const companyCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'company',
    docType: 'payment',
    ctx: placeholderCtx,
    palette,
  })
  const detailsCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'details',
    docType: 'payment',
    ctx: placeholderCtx,
    palette,
    isPaymentTable: true,
  })
  const footerInfoCustomHtml = renderCustomFieldsHtml({
    fields: theme.custom_fields,
    section: 'footer_info',
    docType: 'payment',
    ctx: placeholderCtx,
    palette,
  })

  const showReceivedBy = payF.show_received_by && (theme.shared_fields.show_company_address || Boolean(companyCustomHtml))
  const showReceivedFrom = payF.show_received_from

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(payCfg.title)} - ${escapeHtml(payment.payment_number)}</title>
  <style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DejaVu Sans", Arial, sans-serif; font-size: 10px; line-height: 1.5; color: ${palette.ink}; background: #fff; }
    .clearfix { clear: both; }
    .header { padding: 28px 40px 24px; background: ${palette.panel}; border-bottom: 1px solid ${palette.rule}; }
    .logo-container { float: left; width: 55%; }
    .logo-container img { max-height: 58px; max-width: 200px; }
    .header-right { float: right; width: 45%; text-align: right; }
    .invoice-kicker { margin-bottom: 3px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
    .header-title { color: ${palette.ink}; font-size: 24px; font-weight: 800; }
    .header-number { display: inline-block; margin-top: 8px; padding: 4px 10px; color: ${palette.muted}; background: #fff; border: 1px solid ${palette.rule}; border-radius: 12px; font-size: 9px; font-weight: 700; }
    .brand-strip { width: 100%; height: 4px; background: ${palette.strip}; }
    .masthead { width: 100%; border-bottom: 3px solid ${palette.strip}; padding: 24px 40px 17px; }
    .logo { width: 164px; max-height: 116px; object-fit: contain; }
    .brand-fallback { color: ${palette.ink}; font-weight: 800; font-size: 21px; }
    .doc-type { text-align: right; }
    .doc-type .eyebrow { font-size: 9px; color: ${palette.accent}; text-transform: uppercase; letter-spacing: 2px; font-weight: bold; }
    .doc-type h1 { font-size: 26px; margin: 4px 0 5px; color: ${palette.ink}; font-weight: 800; }
    .doc-number { font-size: 11px; color: ${palette.muted}; }
    .wrap { padding: 28px 40px; }
    .amount-banner { margin: 20px 0; padding: 20px; background: ${palette.highlight}; border: 1px solid ${palette.rule}; border-left: 4px solid ${palette.accent}; border-radius: 10px; text-align: center; }
    .amount-banner .lbl { font-size: 9px; text-transform: uppercase; letter-spacing: 1.5px; color: ${palette.accent}; font-weight: 700; }
    .amount-banner .val { font-size: 26px; font-weight: 800; color: ${palette.ink}; margin-top: 4px; }
    .detail-box { width: 100%; border: 1px solid ${palette.rule}; border-radius: 8px; overflow: hidden; border-collapse: collapse; }
    .detail-box td { padding: 10px 14px; border-bottom: 1px solid ${palette.rule}; font-size: 10px; }
    .detail-box td:first-child { color: ${palette.muted}; width: 40%; }
    .detail-box td:last-child { font-weight: 700; text-align: right; color: ${palette.ink}; }
    .rich-notes ul { list-style-type: disc; margin: 4px 0 6px 18px; padding: 0; text-align: left; }
    .rich-notes ol { list-style-type: decimal; margin: 4px 0 6px 18px; padding: 0; text-align: left; }
    .rich-notes li { margin: 2px 0; }
    .rich-notes p { margin: 0 0 4px; }
    .footer-bg { margin-top: 32px; background: ${palette.ink}; color: #CBD5E1; padding: 18px 40px; }
    .footer-links { float: left; font-size: 9px; line-height: 1.7; }
    .footer-links a { color: #93C5FD; text-decoration: none; margin-right: 10px; }
    .footer-text { float: right; text-align: right; font-size: 9px; line-height: 1.6; }
    .footer-thanks { font-weight: 700; color: #fff; font-size: 10px; }
    .footer { margin-top: 32px; padding: 12px 40px; border-top: 1px solid ${palette.rule}; text-align: center; font-size: 9px; color: ${palette.muted}; }
  </style>
</head>
<body>
  ${renderMastheadHtml({
    brand,
    logo,
    companyName,
    documentTitle: payCfg.title,
    documentReference: `#${payment.payment_number}`,
    palette,
    theme,
  })}
  <div class="wrap">
    ${
      showReceivedBy || showReceivedFrom
        ? `<table width="100%">
      <tr>
        ${
          showReceivedBy
            ? `<td style="width:${showReceivedFrom ? '50%' : '100%'};vertical-align:top;${showReceivedFrom ? 'padding-right:16px;' : ''}">
          <div style="font-size:8px;font-weight:700;text-transform:uppercase;color:${palette.accent};margin-bottom:4px;">${escapeHtml(payCfg.received_by_label)}</div>
          ${theme.shared_fields.show_company_address ? companyAddressHtml || `<p>${escapeHtml(companyName)}</p>` : ''}
          ${companyCustomHtml}
        </td>`
            : ''
        }
        ${
          showReceivedFrom
            ? `<td style="width:${showReceivedBy ? '50%' : '100%'};vertical-align:top;${showReceivedBy ? 'padding-left:16px;' : ''}">
          <div style="font-size:8px;font-weight:700;text-transform:uppercase;color:${palette.accent};margin-bottom:4px;">${escapeHtml(payCfg.received_from_label)}</div>
          ${billingHtml || `<p>${escapeHtml(customer?.name || '')}</p>`}
        </td>`
            : ''
        }
      </tr>
    </table>`
        : ''
    }

    ${
      payF.show_amount_banner
        ? `<div class="amount-banner">
      <div class="lbl">${escapeHtml(payCfg.amount_banner_label)}</div>
      <div class="val">${formatMoney(payment.amount, currency)}</div>
    </div>`
        : ''
    }

    <table class="detail-box">
      <tr><td>${escapeHtml(payCfg.number_label)}</td><td>${escapeHtml(payment.payment_number)}</td></tr>
      <tr><td>${escapeHtml(payCfg.date_label)}</td><td>${formatDateStr(payment.payment_date, dateFormat)}</td></tr>
      ${payF.show_payment_method ? `<tr><td>${escapeHtml(payCfg.method_label)}</td><td>${escapeHtml(payment.payment_method_name || 'N/A')}</td></tr>` : ''}
      ${payF.show_invoice_number && payment.invoice_number ? `<tr><td>${escapeHtml(payCfg.invoice_number_label)}</td><td>${escapeHtml(payment.invoice_number)}</td></tr>` : ''}
      ${detailsCustomHtml}
      ${payF.show_notes && payment.notes ? `<tr><td>${escapeHtml(payCfg.notes_label)}</td><td><div class="rich-notes">${sanitizeRichNotesHtml(payment.notes)}</div></td></tr>` : ''}
    </table>
    ${footerInfoCustomHtml}
  </div>
  ${renderFooterHtml(brand, companyName, theme)}
</body>
</html>`
}

export async function buildPaymentHtml(paymentIdOrHash: number | string): Promise<string | null> {
  const byId = typeof paymentIdOrHash === 'number'
  const payment = await queryOne<any>(
    `SELECT p.*, pm.name AS payment_method_name, inv.invoice_number
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
     LEFT JOIN invoices inv ON inv.id = p.invoice_id
     WHERE ${byId ? 'p.id = $1' : 'p.unique_hash = $1'}`,
    [paymentIdOrHash]
  )
  if (!payment) return null

  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [payment.company_id])
  const customer = await queryOne<any>('SELECT * FROM customers WHERE id = $1', [payment.customer_id])
  const currency = await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [
    payment.currency_id || customer?.currency_id || 4,
  ])
  const settings = await getCompanySettingsMap(payment.company_id)
  const dateFormat = settings.carbon_date_format || 'd M Y'
  const compAddr = await getCompanyAddress(payment.company_id)
  const custAddrs = customer ? await getCustomerAddresses(customer.id) : { billing: null }
  const companyAddressHtml = renderAddressFormat(
    settings.payment_company_address_format,
    compAddr,
    'COMPANY',
    company?.name
  )
  const billingHtml = renderAddressFormat(
    settings.payment_from_customer_address_format,
    custAddrs.billing,
    'BILLING',
    customer?.name
  )

  const brand = getCompanyBrandFolder(payment.company_id)
  const theme = parseCompanyPdfTheme(payment.company_id, company?.name, settings)
  const logo = await getCompanyLogoDataUri(payment.company_id)

  return renderPaymentDocumentHtml({
    payment,
    company,
    customer,
    currency,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    brand,
    logo,
    theme,
  })
}

export async function buildPdfThemePreviewHtml(
  companyId: number,
  docType: PdfDocKind,
  overrides?: unknown
): Promise<string> {
  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [companyId])
  const settings = await getCompanySettingsMap(companyId)
  const dateFormat = settings.carbon_date_format || 'd M Y'
  const currencyId = parseInt(settings.currency || '4', 10)
  const currency =
    (await queryOne<any>('SELECT * FROM currencies WHERE id = $1', [currencyId])) ||
    (await queryOne<any>('SELECT * FROM currencies ORDER BY id ASC LIMIT 1')) || {
      symbol: 'R',
      precision: 2,
      thousand_separator: ',',
      decimal_separator: '.',
      swap_currency_symbol: false,
    }
  const compAddr = await getCompanyAddress(companyId)
  const logo = await getCompanyLogoDataUri(companyId)
  const brand = getCompanyBrandFolder(companyId)
  const { config: theme } = await getCompanyPdfTheme(companyId, overrides)
  const palette = themeToPalette(brand, theme)

  const sampleCustomer = {
    name: 'Acme Holdings (Pty) Ltd',
    contact_name: 'Sarah Jenkins',
    email: 'accounts@example.com',
    phone: '000 000 0000',
  }
  const sampleBillingAddr = {
    name: sampleCustomer.name,
    address_street_1: '42 Rivonia Road',
    city: 'Sandton',
    state: 'Gauteng',
    zip: '2196',
    country_name: 'South Africa',
    phone: sampleCustomer.phone,
  }
  const sampleShippingAddr = {
    name: 'Acme Warehouse',
    address_street_1: '18 Industrial Park Way',
    city: 'Midrand',
    state: 'Gauteng',
    zip: '1685',
    country_name: 'South Africa',
  }

  const sampleItems = [
    {
      name: 'Platform Implementation & Setup',
      description: 'Architecture configuration, branded templates, and onboarding workshop.',
      quantity: 1,
      unit_name: 'pkg',
      price: 1250000,
      discount_type: 'fixed',
      discount: 0,
      discount_val: 0,
      total: 1250000,
    },
    {
      name: 'Monthly Cloud Operations Retainer',
      description: 'Managed hosting, automated backups, and priority support SLA.',
      quantity: 2,
      unit_name: 'hrs',
      price: 125000,
      discount_type: 'fixed',
      discount: 0,
      discount_val: 0,
      total: 250000,
    },
  ]
  const sampleTaxes = [{ name: 'VAT', percent: 15, amount: 225000 }]
  const today = new Date().toISOString().slice(0, 10)
  const plus14 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)

  if (docType === 'estimate') {
    const companyAddressHtml = renderAddressFormat(
      settings.estimate_company_address_format,
      compAddr,
      'COMPANY',
      company?.name
    )
    const billingHtml = renderAddressFormat(
      settings.estimate_billing_address_format,
      sampleBillingAddr,
      'BILLING',
      sampleCustomer.name
    )
    const sampleEstimate = {
      estimate_number: 'EST-000142',
      reference_number: 'RFQ-2026-88',
      estimate_date: today,
      expiry_date: plus14,
      status: 'SENT',
      sub_total: 1500000,
      discount_val: 0,
      tax: 225000,
      total: 1725000,
      tax_per_item: 'NO',
      discount_per_item: 'NO',
      has_options: false,
      notes: theme.estimate.default_notes || 'Pricing valid for 14 days. 50% deposit secures scheduling.',
    }
    const sampleProjectHtml = `<div style="margin:18px 0;padding:12px 16px;background:${palette.highlight};border:1px solid ${palette.rule};border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
      <div>
        <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${palette.accent};">Attached Project</div>
        <div style="font-size:11px;font-weight:700;color:${palette.ink};">Client Delivery Workspace</div>
      </div>
      <span style="display:inline-block;padding:8px 14px;background:${palette.accent};color:#fff;border-radius:6px;font-weight:700;font-size:9.5px;">Project Details</span>
    </div>`

    return renderEstimateDocumentHtml({
      estimate: sampleEstimate,
      company,
      customer: sampleCustomer,
      currency,
      items: sampleItems,
      taxes: sampleTaxes,
      dateFormat,
      companyAddressHtml,
      billingHtml,
      brand,
      logo,
      projectButtonHtml: sampleProjectHtml,
      estimateAttachmentsHtml: '',
      docCustomFields: [{ label: 'Project Code', value: 'PRJ-2026-04' }],
      theme,
    })
  }

  if (docType === 'payment') {
    const companyAddressHtml = renderAddressFormat(
      settings.payment_company_address_format,
      compAddr,
      'COMPANY',
      company?.name
    )
    const billingHtml = renderAddressFormat(
      settings.payment_from_customer_address_format,
      sampleBillingAddr,
      'BILLING',
      sampleCustomer.name
    )
    const samplePayment = {
      payment_number: 'PAY-000089',
      payment_date: today,
      payment_method_name: 'Bank Transfer (EFT)',
      invoice_number: 'INV-000148',
      amount: 1725000,
      notes: 'Thank you for your prompt payment.',
    }

    return renderPaymentDocumentHtml({
      payment: samplePayment,
      company,
      customer: sampleCustomer,
      currency,
      dateFormat,
      companyAddressHtml,
      billingHtml,
      brand,
      logo,
      theme,
    })
  }

  // Invoice preview
  const companyAddressHtml = renderAddressFormat(
    settings.invoice_company_address_format,
    compAddr,
    'COMPANY',
    company?.name
  )
  const billingHtml = renderAddressFormat(
    settings.invoice_billing_address_format,
    sampleBillingAddr,
    'BILLING',
    sampleCustomer.name
  )
  const shippingHtml = renderAddressFormat(
    settings.invoice_shipping_address_format,
    sampleShippingAddr,
    'SHIPPING',
    sampleCustomer.name
  )
  const isSample = brand === 'sample-enterprises'
  const realBanking = company?.banking && Object.keys(company.banking).length > 0 ? company.banking : null
  const previewBanking = realBanking || {
    bank: 'First National Bank',
    holder: company?.name || 'Company Account',
    account: '0000 0000 0000',
    branch: '250655',
  }
  const sampleInvoice = {
    invoice_number: 'INV-000148',
    reference_number: 'PO-94821',
    invoice_date: today,
    due_date: plus14,
    paid_status: 'UNPAID',
    status: 'SENT',
    sub_total: 1500000,
    discount_val: 0,
    tax: 225000,
    total: 1725000,
    due_amount: 1225000,
    tax_per_item: 'NO',
    discount_per_item: 'NO',
    notes: theme.invoice.default_notes || 'Please use the invoice number as your EFT payment reference.',
  }
  const sampleProjectHtml = `<div style="margin:18px 0;padding:12px 16px;background:${palette.highlight};border:1px solid ${palette.rule};border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
    <div>
      <div style="font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:${palette.accent};">Attached Project</div>
      <div style="font-size:11px;font-weight:700;color:${palette.ink};">Client Delivery Workspace</div>
    </div>
    <span style="display:inline-block;padding:8px 14px;background:${palette.accent};color:#fff;border-radius:6px;font-weight:700;font-size:9.5px;">Project Details</span>
  </div>`

  return renderInvoiceDocumentHtml({
    invoice: sampleInvoice,
    company,
    customer: sampleCustomer,
    currency,
    items: sampleItems,
    taxes: sampleTaxes,
    totalPaid: 500000,
    dateFormat,
    companyAddressHtml,
    billingHtml,
    shippingHtml,
    brand,
    logo,
    isSample,
    paystackUrl: '#preview-paystack',
    paused: false,
    banking: previewBanking,
    customerReg: '2021/456789/07',
    customerVat: '0000000000',
    invoiceProjectHtml: sampleProjectHtml,
    invoiceAttachmentsHtml: '',
    docCustomFields: [{ label: 'Purchase Order', value: 'PO-94821' }],
    theme,
  })
}

export async function buildProjectHtml(projectIdOrHash: number | string): Promise<string | null> {
  const byId = typeof projectIdOrHash === 'number'
  const project = await queryOne<any>(
    `SELECT * FROM projects WHERE ${byId ? 'id = $1' : 'unique_hash = $1'}`,
    [projectIdOrHash]
  )
  if (!project) return null

  const company = await queryOne<any>('SELECT * FROM companies WHERE id = $1', [project.company_id])
  const customer = project.customer_id
    ? await queryOne<any>('SELECT * FROM customers WHERE id = $1', [project.customer_id])
    : null
  const brand = getCompanyBrandFolder(project.company_id)
  const palette = getCompanyPalette(project.company_id)
  const logo = await getCompanyLogoDataUri(project.company_id)

  const sections = [
    ['Overview / Quote Motivation', project.description],
    ['Scope', project.scope],
    ['Deliverables', project.deliverables],
    ['Timeline', project.timeline],
    ['Terms & Additional Information', project.terms],
  ].filter(([, val]) => Boolean(val))

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Project - ${escapeHtml(project.name)}</title>
  <style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DejaVu Sans", Arial, sans-serif; font-size: 10px; line-height: 1.6; color: ${palette.ink}; background: #fff; }
    .clearfix { clear: both; }
    .header { padding: 28px 40px 24px; background: ${palette.panel}; border-bottom: 1px solid ${palette.rule}; }
    .logo-container { float: left; width: 55%; }
    .logo-container img { max-height: 58px; max-width: 200px; }
    .header-right { float: right; width: 45%; text-align: right; }
    .invoice-kicker { margin-bottom: 3px; color: ${palette.accent}; font-size: 8px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
    .header-title { color: ${palette.ink}; font-size: 22px; font-weight: 800; }
    .header-number { display: inline-block; margin-top: 8px; padding: 4px 10px; color: ${palette.muted}; background: #fff; border: 1px solid ${palette.rule}; border-radius: 12px; font-size: 9px; font-weight: 700; }
    .brand-strip { width: 100%; height: 4px; background: ${palette.strip}; }
    .masthead { width: 100%; border-bottom: 3px solid ${palette.strip}; padding: 24px 40px 17px; }
    .logo { width: 164px; max-height: 116px; object-fit: contain; }
    .doc-type { text-align: right; }
    .doc-type .eyebrow { font-size: 9px; color: ${palette.accent}; text-transform: uppercase; letter-spacing: 2px; font-weight: bold; }
    .doc-type h1 { font-size: 24px; margin: 4px 0 5px; color: ${palette.ink}; font-weight: 800; }
    .doc-number { font-size: 11px; color: ${palette.muted}; }
    .wrap { padding: 26px 40px; }
    .section { margin-bottom: 18px; padding: 14px 16px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-left: 3px solid ${palette.accent}; border-radius: 8px; }
    .section h2 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: ${palette.accent}; }
    .section p { margin: 0; font-size: 10px; color: ${palette.ink}; white-space: pre-wrap; }
    .footer-bg { margin-top: 26px; background: ${palette.ink}; color: #CBD5E1; padding: 18px 40px; }
    .footer-links { float: left; font-size: 9px; line-height: 1.7; }
    .footer-links a { color: #93C5FD; text-decoration: none; margin-right: 10px; }
    .footer-text { float: right; text-align: right; font-size: 9px; line-height: 1.6; }
    .footer-thanks { font-weight: 700; color: #fff; font-size: 10px; }
    .footer { margin-top: 28px; padding: 12px 40px; border-top: 1px solid ${palette.rule}; text-align: center; font-size: 9px; color: ${palette.muted}; }
  </style>
</head>
<body>
  ${renderMastheadHtml({
    brand,
    logo,
    companyName: company?.name || 'workx',
    documentTitle: 'Project Details',
    documentReference: project.name,
    palette,
  })}
  <div class="wrap">
    <div style="margin-bottom:20px;">
      <h1 style="margin:0 0 4px;font-size:18px;color:${palette.ink};">${escapeHtml(project.name)}</h1>
      ${customer ? `<div style="color:${palette.muted};font-size:10px;">Prepared for <strong>${escapeHtml(customer.name)}</strong> &middot; Status: ${escapeHtml(project.status)}</div>` : ''}
    </div>
    ${sections
      .map(
        ([title, content]) => `
        <div class="section">
          <h2>${escapeHtml(String(title))}</h2>
          <p>${escapeHtml(String(content))}</p>
        </div>`
      )
      .join('')}
  </div>
  ${renderFooterHtml(brand, company?.name || 'workx')}
</body>
</html>`
}
