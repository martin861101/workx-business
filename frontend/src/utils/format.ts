import { Currency } from '../types'

export function formatMoney(
  cents: number | null | undefined,
  currency?: Partial<Currency> | null
): string {
  const amount = Number(cents ?? 0)
  const precision = currency?.precision ?? 2
  const divisor = Math.pow(10, precision)
  const val = amount / divisor
  const fixed = Math.abs(val).toFixed(precision)
  const [intPart, decPart] = fixed.split('.')
  const thou = currency?.thousand_separator ?? ','
  const dec = currency?.decimal_separator ?? '.'
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thou)
  const numStr = precision > 0 ? `${formattedInt}${dec}${decPart}` : formattedInt
  const sign = val < 0 ? '-' : ''
  const symbol = currency?.symbol || 'R'

  if (currency?.swap_currency_symbol) {
    return `${sign}${numStr} ${symbol}`
  }
  return `${sign}${symbol} ${numStr}`
}

export function centsToDecimal(cents: number | null | undefined): string {
  return (Number(cents ?? 0) / 100).toFixed(2)
}

export function decimalToCents(val: string | number): number {
  const n = typeof val === 'string' ? parseFloat(val) : val
  if (isNaN(n)) return 0
  return Math.round(n * 100)
}

export function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '—'
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return dateStr
  return d.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}
