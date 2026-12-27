import React, { useEffect, useMemo, useState } from 'react'
import { BarChart3, Calendar, Download, FileText, Loader2, RefreshCw, Search } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'

interface ReportTabDef {
  id: string
  label: string
  category: 'Financial' | 'Clients & Sales' | 'Projects & Meetings'
  supportsCustomer?: boolean
  usesDateRange?: boolean
}

const REPORT_TABS: ReportTabDef[] = [
  { id: 'profit-loss', label: 'Profit & Loss', category: 'Financial', usesDateRange: true },
  { id: 'ar-aging', label: 'AR Aging', category: 'Financial', supportsCustomer: true, usesDateRange: false },
  { id: 'payments', label: 'Payments & Collections', category: 'Financial', supportsCustomer: true, usesDateRange: true },
  { id: 'expenses', label: 'Expenses', category: 'Financial', usesDateRange: true },
  { id: 'tax-summary', label: 'Tax Summary', category: 'Financial', usesDateRange: true },
  { id: 'sales/customers', label: 'Sales by Customer', category: 'Clients & Sales', supportsCustomer: true, usesDateRange: true },
  { id: 'sales/items', label: 'Sales by Item', category: 'Clients & Sales', supportsCustomer: true, usesDateRange: true },
  { id: 'estimates-conversion', label: 'Estimates Funnel', category: 'Clients & Sales', supportsCustomer: true, usesDateRange: true },
  { id: 'customer-360', label: 'Customer 360', category: 'Clients & Sales', supportsCustomer: true, usesDateRange: true },
  { id: 'projects-progress', label: 'Colab Projects & Delivery', category: 'Projects & Meetings', usesDateRange: false },
  { id: 'meetings-activity', label: 'Meetings & Zoom Activity', category: 'Projects & Meetings', usesDateRange: true },
]

const CATEGORIES: Array<ReportTabDef['category']> = [
  'Financial',
  'Clients & Sales',
  'Projects & Meetings',
]

const SERIES_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#f43f5e', '#0ea5e9']

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function ReportsPage() {
  const { currentCompany } = useAuth()
  const toast = useToast()
  const [category, setCategory] = useState<ReportTabDef['category']>('Financial')
  const [tab, setTab] = useState('profit-loss')
  const [fromDate, setFromDate] = useState(`${new Date().getUTCFullYear()}-01-01`)
  const [toDate, setToDate] = useState(isoDate(new Date()))
  const [customerId, setCustomerId] = useState('')
  const [customers, setCustomers] = useState<Array<{ id: number; name: string }>>([])
  const [searchText, setSearchText] = useState('')
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null)
  const [data, setData] = useState<any>(null)

  const activeTabDef = useMemo(
    () => REPORT_TABS.find((t) => t.id === tab) || REPORT_TABS[0],
    [tab]
  )

  useEffect(() => {
    if (!currentCompany?.id) return
    api
      .get('/customers', { params: { limit: 200 } })
      .then((res) => setCustomers(res.data?.data || []))
      .catch(() => setCustomers([]))
  }, [currentCompany?.id])

  const buildParams = (extra: Record<string, string> = {}) => {
    const p: Record<string, string> = {
      from_date: fromDate,
      to_date: toDate,
      ...extra,
    }
    if (customerId && activeTabDef.supportsCustomer) {
      p.customer_id = customerId
    }
    return p
  }

  const load = async (overrideFrom?: string, overrideTo?: string) => {
    setLoading(true)
    try {
      const params = buildParams()
      if (overrideFrom) params.from_date = overrideFrom
      if (overrideTo) params.to_date = overrideTo
      const res = await api.get(`/reports/${tab}`, { params })
      setData(res.data)
    } catch (err: any) {
      toast.error('Failed to load report', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [tab, currentCompany?.id, customerId])

  const applyPreset = (preset: 'month' | '30d' | 'quarter' | 'ytd' | 'lastYear') => {
    const now = new Date()
    let f = fromDate
    let t = isoDate(now)
    if (preset === 'month') {
      f = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)))
    } else if (preset === '30d') {
      const past = new Date(now.getTime() - 29 * 86400 * 1000)
      f = isoDate(past)
    } else if (preset === 'quarter') {
      const qStartMonth = Math.floor(now.getUTCMonth() / 3) * 3
      f = isoDate(new Date(Date.UTC(now.getUTCFullYear(), qStartMonth, 1)))
    } else if (preset === 'ytd') {
      f = `${now.getUTCFullYear()}-01-01`
    } else if (preset === 'lastYear') {
      const y = now.getUTCFullYear() - 1
      f = `${y}-01-01`
      t = `${y}-12-31`
    }
    setFromDate(f)
    setToDate(t)
    load(f, t)
  }

  const downloadBlob = async (format: 'pdf' | 'csv') => {
    setExporting(format)
    try {
      const res = await api.get(`/reports/${tab}`, {
        params: buildParams({ format }),
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${tab.replace('/', '-')}-${fromDate}-${toDate}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err: any) {
      toast.error(`Export ${format.toUpperCase()} failed`, err?.response?.data?.message || err.message)
    } finally {
      setExporting(null)
    }
  }

  const filteredRows = useMemo(() => {
    const rows: any[][] = data?.tableRows || []
    const q = searchText.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => r.some((cell) => String(cell ?? '').toLowerCase().includes(q)))
  }, [data?.tableRows, searchText])

  const categoryTabs = REPORT_TABS.filter((t) => t.category === category)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform & Financial Reports"
        subtitle="Branded PDF & CSV intelligence across financials, receivables, customer 360, Colab projects, and Zoom meetings"
        actions={
          <>
            <Button variant="outline" size="sm" disabled={exporting !== null} onClick={() => downloadBlob('csv')}>
              <Download className="w-4 h-4" /> {exporting === 'csv' ? 'Exporting...' : 'Export CSV'}
            </Button>
            <Button size="sm" disabled={exporting !== null} onClick={() => downloadBlob('pdf')}>
              <FileText className="w-4 h-4" /> {exporting === 'pdf' ? 'Generating...' : 'Branded PDF'}
            </Button>
          </>
        }
      />

      {/* Category Switcher + Report Tabs */}
      <div className="space-y-3">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 gap-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setCategory(cat)
                const firstInCat = REPORT_TABS.find((t) => t.category === cat)
                if (firstInCat && activeTabDef.category !== cat) {
                  setTab(firstInCat.id)
                  setSearchText('')
                }
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                category === cat
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
          {categoryTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id)
                setSearchText('')
              }}
              className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] ${
                tab === t.id
                  ? 'bg-brand text-white shadow-xs'
                  : 'surface-card border border-slate-200/85 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <Card className="p-4 sm:p-5 space-y-5">
        {/* Filters & Quick Presets */}
        <div className="space-y-3">
          {activeTabDef.usesDateRange && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1 mr-1">
                <Calendar className="w-3.5 h-3.5" /> Quick range:
              </span>
              {(
                [
                  ['month', 'This Month'],
                  ['30d', 'Last 30 Days'],
                  ['quarter', 'This Quarter'],
                  ['ytd', 'Year to Date'],
                  ['lastYear', 'Last Year'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-brand-soft hover:text-brand transition cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
            {activeTabDef.usesDateRange && (
              <>
                <div className="sm:w-40">
                  <Input label="From Date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                </div>
                <div className="sm:w-40">
                  <Input label="To Date" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                </div>
              </>
            )}
            {activeTabDef.supportsCustomer && (
              <div className="sm:w-56">
                <Select label="Customer Filter" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">All Customers</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className="flex-1 min-w-[180px]">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Search Table
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filter rows..."
                  className="w-full min-h-[38px] pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
            <Button variant="outline" onClick={() => load()} disabled={loading}>
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Run Report
            </Button>
          </div>
        </div>

        {/* Summary KPI Cards */}
        {data?.summaryCards && data.summaryCards.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {data.summaryCards.map((c: any) => (
              <div key={c.label} className="p-4 rounded-xl border border-[var(--brand-ring)] bg-brand-soft">
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-brand-soft opacity-90">
                  {c.label}
                </div>
                <div className="text-lg xl:text-xl font-bold tracking-[-0.02em] tabular-nums text-brand-soft mt-1 break-words">
                  {c.value}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Interactive Chart (when backend returns chart metadata) */}
        {data?.chart?.data && data.chart.data.length > 0 && data.chart.series?.length > 0 && (
          <div className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
            <div className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-3 flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-brand" /> Visual Breakdown
            </div>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.chart.data} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.22)" vertical={false} />
                  <XAxis
                    dataKey={data.chart.xKey || 'name'}
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                    width={54}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '0.875rem',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--surface-card)',
                      color: 'var(--text-primary)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  {data.chart.series.map((s: any, i: number) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label || s.key}
                      fill={SERIES_COLORS[i % SERIES_COLORS.length]}
                      radius={[6, 6, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Data Table */}
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          {loading && !data ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Running report...
            </div>
          ) : (
            <table className="w-full text-sm min-w-[540px]">
              <thead>
                <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                  {(data?.columns || []).map((col: string) => (
                    <th key={col} className="py-3 px-4 sm:px-3 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max((data?.columns || []).length, 4)}
                      className="py-10 text-center text-sm text-slate-400"
                    >
                      No records match the current report filters.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row: any[], idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className="py-3.5 px-4 sm:px-3 font-medium tabular-nums text-slate-800 dark:text-slate-200"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  )
}
