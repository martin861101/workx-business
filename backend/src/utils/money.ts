export interface CurrencyInfo {
  id?: number
  name?: string
  code?: string
  symbol?: string
  precision?: number
  thousand_separator?: string
  decimal_separator?: string
  swap_currency_symbol?: boolean
}

export function formatMoney(
  amountInCents: number | null | undefined,
  currency?: CurrencyInfo | null
): string {
  const cents = Number(amountInCents ?? 0)
  const precision = currency?.precision ?? 2
  const divisor = Math.pow(10, precision)
  const val = cents / divisor
  const fixed = Math.abs(val).toFixed(precision)
  const [intPart, decPart] = fixed.split('.')
  const thousandsSep = currency?.thousand_separator ?? ','
  const decimalSep = currency?.decimal_separator ?? '.'
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandsSep)
  const numberStr = precision > 0 ? `${formattedInt}${decimalSep}${decPart}` : formattedInt
  const sign = val < 0 ? '-' : ''
  const symbol = currency?.symbol ?? 'R'

  if (currency?.swap_currency_symbol) {
    return `${sign}${numberStr} ${symbol}`
  }
  return `${sign}${symbol} ${numberStr}`
}

export function formatDateStr(dateInput: string | Date | null | undefined, format = 'd M Y'): string {
  if (!dateInput) return ''
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput
  if (isNaN(d.getTime())) return String(dateInput)

  const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const monthsFull = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  const day = d.getUTCDate()
  const monthIdx = d.getUTCMonth()
  const year = d.getUTCFullYear()
  const pad = (n: number) => String(n).padStart(2, '0')

  switch (format) {
    case 'Y/m/d':
      return `${year}/${pad(monthIdx + 1)}/${pad(day)}`
    case 'Y-m-d':
      return `${year}-${pad(monthIdx + 1)}-${pad(day)}`
    case 'd/m/Y':
      return `${pad(day)}/${pad(monthIdx + 1)}/${year}`
    case 'm/d/Y':
      return `${pad(monthIdx + 1)}/${pad(day)}/${year}`
    case 'd-m-Y':
      return `${pad(day)}-${pad(monthIdx + 1)}-${year}`
    case 'M d, Y':
      return `${monthsShort[monthIdx]} ${pad(day)}, ${year}`
    case 'F d, Y':
      return `${monthsFull[monthIdx]} ${pad(day)}, ${year}`
    case 'd M Y':
    default:
      return `${pad(day)} ${monthsShort[monthIdx]} ${year}`
  }
}

export interface LineItemInput {
  price: number
  quantity: number
  discount_type?: string
  discount?: number
  discount_val?: number
  taxes?: Array<{ tax_type_id: number; name: string; percent: number; compound_tax?: number }>
}

export interface ComputedTotals {
  sub_total: number
  discount_val: number
  tax: number
  total: number
  items: Array<{
    sub_total: number
    discount_val: number
    tax: number
    total: number
    taxes: Array<{ tax_type_id: number; name: string; percent: number; compound_tax: number; amount: number }>
  }>
  documentTaxes: Array<{ tax_type_id: number; name: string; percent: number; compound_tax: number; amount: number }>
}

export function computeDocumentTotals(input: {
  items: LineItemInput[]
  discount_type?: string | null
  discount?: number | null
  tax_per_item?: string
  discount_per_item?: string
  taxes?: Array<{ tax_type_id: number; name: string; percent: number; compound_tax?: number }>
}): ComputedTotals {
  const taxPerItem = input.tax_per_item === 'YES'
  const discountPerItem = input.discount_per_item === 'YES'

  let subTotal = 0
  let itemsTaxTotal = 0

  const computedItems = input.items.map((item) => {
    const qty = Number(item.quantity ?? 1)
    const price = Math.round(Number(item.price ?? 0))
    const lineGross = Math.round(price * qty)

    let lineDiscountVal = 0
    if (discountPerItem) {
      const d = Number(item.discount ?? 0)
      if (item.discount_type === 'percentage') {
        lineDiscountVal = Math.round((lineGross * d) / 100)
      } else {
        lineDiscountVal = Math.round(Number(item.discount_val ?? d))
      }
    }

    const taxableAmount = Math.max(0, lineGross - lineDiscountVal)
    let lineTax = 0
    const lineTaxes: Array<{ tax_type_id: number; name: string; percent: number; compound_tax: number; amount: number }> = []

    if (taxPerItem && Array.isArray(item.taxes)) {
      const nonCompound = item.taxes.filter((t) => !t.compound_tax)
      const compound = item.taxes.filter((t) => t.compound_tax)

      let baseForCompound = taxableAmount
      for (const t of nonCompound) {
        const amt = Math.round((taxableAmount * Number(t.percent)) / 100)
        lineTax += amt
        baseForCompound += amt
        lineTaxes.push({
          tax_type_id: t.tax_type_id,
          name: t.name,
          percent: Number(t.percent),
          compound_tax: 0,
          amount: amt,
        })
      }
      for (const t of compound) {
        const amt = Math.round((baseForCompound * Number(t.percent)) / 100)
        lineTax += amt
        lineTaxes.push({
          tax_type_id: t.tax_type_id,
          name: t.name,
          percent: Number(t.percent),
          compound_tax: 1,
          amount: amt,
        })
      }
    }

    const lineTotal = taxableAmount + lineTax
    subTotal += taxableAmount
    itemsTaxTotal += lineTax

    return {
      sub_total: lineGross,
      discount_val: lineDiscountVal,
      tax: lineTax,
      total: lineTotal,
      taxes: lineTaxes,
    }
  })

  let docDiscountVal = 0
  if (!discountPerItem) {
    const d = Number(input.discount ?? 0)
    if (input.discount_type === 'percentage') {
      docDiscountVal = Math.round((subTotal * d) / 100)
    } else {
      docDiscountVal = Math.round(d)
    }
  }

  const afterDiscount = Math.max(0, subTotal - docDiscountVal)
  let docTaxTotal = 0
  const documentTaxes: Array<{ tax_type_id: number; name: string; percent: number; compound_tax: number; amount: number }> = []

  if (!taxPerItem && Array.isArray(input.taxes)) {
    const nonCompound = input.taxes.filter((t) => !t.compound_tax)
    const compound = input.taxes.filter((t) => t.compound_tax)
    let baseForCompound = afterDiscount

    for (const t of nonCompound) {
      const amt = Math.round((afterDiscount * Number(t.percent)) / 100)
      docTaxTotal += amt
      baseForCompound += amt
      documentTaxes.push({
        tax_type_id: t.tax_type_id,
        name: t.name,
        percent: Number(t.percent),
        compound_tax: 0,
        amount: amt,
      })
    }
    for (const t of compound) {
      const amt = Math.round((baseForCompound * Number(t.percent)) / 100)
      docTaxTotal += amt
      documentTaxes.push({
        tax_type_id: t.tax_type_id,
        name: t.name,
        percent: Number(t.percent),
        compound_tax: 1,
        amount: amt,
      })
    }
  }

  const totalTax = taxPerItem ? itemsTaxTotal : docTaxTotal
  const total = taxPerItem ? subTotal + totalTax - docDiscountVal : afterDiscount + totalTax

  return {
    sub_total: subTotal,
    discount_val: docDiscountVal,
    tax: totalTax,
    total: Math.max(0, total),
    items: computedItems,
    documentTaxes,
  }
}

export function renderAddressFormat(
  template: string | null | undefined,
  address: Record<string, any> | null | undefined,
  prefix: 'COMPANY' | 'BILLING' | 'SHIPPING',
  companyName?: string
): string {
  if (!address && !companyName) return ''
  const a = address || {}
  const map: Record<string, string> = {
    [`{${prefix}_NAME}`]: companyName || a.name || '',
    [`{${prefix}_ADDRESS_NAME}`]: a.name || companyName || '',
    [`{${prefix}_ADDRESS_STREET_1}`]: a.address_street_1 || '',
    [`{${prefix}_ADDRESS_STREET_2}`]: a.address_street_2 || '',
    [`{${prefix}_CITY}`]: a.city || '',
    [`{${prefix}_STATE}`]: a.state || '',
    [`{${prefix}_ZIP_CODE}`]: a.zip || '',
    [`{${prefix}_COUNTRY}`]: a.country_name || '',
    [`{${prefix}_PHONE}`]: a.phone || '',
  }

  if (!template) {
    const lines = [
      map[`{${prefix}_NAME}`] || map[`{${prefix}_ADDRESS_NAME}`],
      a.address_street_1,
      a.address_street_2,
      [a.city, a.state, a.zip].filter(Boolean).join(', '),
      a.country_name,
      a.phone,
    ].filter(Boolean)
    return lines.map((l) => `<p>${escapeHtml(String(l))}</p>`).join('')
  }

  let html = template
  for (const [token, val] of Object.entries(map)) {
    html = html.split(token).join(escapeHtml(val))
  }
  // Remove empty tags like <p></p> or <h3></h3>
  html = html.replace(/<(p|h3|div)[^>]*>\s*(<strong>\s*<\/strong>)?\s*<\/\1>/gi, '')
  return html
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
