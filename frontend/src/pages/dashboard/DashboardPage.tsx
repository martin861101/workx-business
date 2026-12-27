import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  DollarSign,
  Coins,
  Users,
  FileText,
  FileCheck,
  TrendingUp,
  ArrowUpRight,
  ArrowRight,
  Calendar,
  Layers,
  BarChart2,
  FolderKanban,
  Video,
  AlertTriangle,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  Clock,
} from 'lucide-react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useTheme } from '../../context/ThemeContext'
import { Card, PageHeader, StatusBadge, Select } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'
import {
  GraffitiBrushUnderline,
  GraffitiCornerSplatter,
  GraffitiCrownSvg,
} from '../../components/GraffitiDecor'

export function DashboardPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const { appTheme } = useTheme()
  const [previousYear, setPreviousYear] = useState(false)
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api
      .get('/dashboard', { params: { previous_year: previousYear ? '1' : '' } })
      .then((res) => setData(res.data))
      .finally(() => setLoading(false))
  }, [previousYear, currentCompany?.id])

  const chartData = (data?.chart_data?.months || []).map((m: string, idx: number) => ({
    month: m,
    Sales: (data.chart_data.invoice_totals[idx] || 0) / 100,
    Receipts: (data.chart_data.receipt_totals[idx] || 0) / 100,
    Expenses: (data.chart_data.expense_totals[idx] || 0) / 100,
    Net: (data.chart_data.net_income_totals[idx] || 0) / 100,
  }))

  const kpis = [
    {
      label: 'Amount Due',
      value: formatMoney(data?.total_amount_due || 0, defaultCurrency),
      icon: DollarSign,
      to: '/admin/invoices',
      accent: 'text-brand bg-brand-soft ring-1 ring-inset ring-black/5 dark:ring-white/10',
    },
    {
      label: 'Customers',
      value: data?.total_customer_count ?? 0,
      icon: Users,
      to: '/admin/customers',
      accent: 'text-sky-600 bg-sky-50 dark:bg-sky-950/50 dark:text-sky-400 ring-1 ring-inset ring-sky-500/15',
    },
    {
      label: 'Invoices',
      value: data?.total_invoice_count ?? 0,
      icon: FileText,
      to: '/admin/invoices',
      accent: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/15',
    },
    {
      label: 'Estimates',
      value: data?.total_estimate_count ?? 0,
      icon: FileCheck,
      to: '/admin/estimates',
      accent: 'text-amber-600 bg-amber-50 dark:bg-amber-950/50 dark:text-amber-400 ring-1 ring-inset ring-amber-500/15',
    },
  ]

  const projOverview = data?.projects_overview
  const meetOverview = data?.meetings_overview
  const formatMeetingTime = (iso?: string | null) => {
    if (!iso) return 'Unscheduled'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  if (appTheme === 'graffiti') {
    const graffitiKpis = [
      {
        label: 'AMOUNT DUE',
        value: formatMoney(data?.total_amount_due || 0, defaultCurrency),
        icon: Coins,
        to: '/admin/invoices',
        tone: 'purple' as const,
      },
      {
        label: 'CUSTOMERS',
        value: data?.total_customer_count ?? 0,
        icon: Users,
        to: '/admin/customers',
        tone: 'cyan' as const,
      },
      {
        label: 'INVOICES',
        value: data?.total_invoice_count ?? 0,
        icon: FileText,
        to: '/admin/invoices',
        tone: 'purple' as const,
      },
      {
        label: 'ESTIMATES',
        value: data?.total_estimate_count ?? 0,
        icon: FileCheck,
        to: '/admin/estimates',
        tone: 'cyan' as const,
      },
    ]

    const periodRows = [
      {
        label: 'Total Sales',
        value: formatMoney(data?.total_sales || 0, defaultCurrency),
        boxClass: 'bg-[#141d2e]/85 border-cyan-400/20',
        barClass: 'bg-cyan-400 shadow-[0_0_10px_#22d3ee]',
      },
      {
        label: 'Total Receipts',
        value: formatMoney(data?.total_receipts || 0, defaultCurrency),
        boxClass: 'bg-[#0e2226]/85 border-emerald-400/22',
        barClass: 'bg-emerald-400 shadow-[0_0_10px_#10b981]',
      },
      {
        label: 'Total Expenses',
        value: formatMoney(data?.total_expenses || 0, defaultCurrency),
        boxClass: 'bg-[#27121e]/85 border-rose-500/22',
        barClass: 'bg-rose-500 shadow-[0_0_10px_#f43f5e]',
      },
      {
        label: 'Net Income',
        value: formatMoney(data?.total_net_income || 0, defaultCurrency),
        boxClass: 'bg-[#1c1332]/85 border-purple-500/32',
        barClass: 'bg-purple-500 shadow-[0_0_10px_#a855f7]',
      },
    ]

    return (
      <div className="space-y-5 pb-4">
        {/* Graffiti Brush Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2.5">
              <h1 className="font-graffiti text-[2.4rem] sm:text-[2.85rem] leading-[1.02] text-white tracking-[0.01em] drop-shadow-[0_4px_16px_rgba(0,0,0,0.8)]">
                Dashboard
              </h1>
              <GraffitiCrownSvg
                color="purple"
                className="w-9 h-8 sm:w-10 sm:h-9 rotate-[8deg] -mt-1 shrink-0"
              />
            </div>
            <GraffitiBrushUnderline color="purple" className="w-48 sm:w-56 h-3 -mt-0.5" />
            <p className="text-[13px] text-slate-400 mt-1.5">
              Platform, project, meetings &amp; financial overview for {currentCompany?.name || 'your company'}
            </p>
          </div>

          <div className="w-full sm:w-44 sm:pt-1">
            <select
              aria-label="Fiscal Year"
              value={previousYear ? 'prev' : 'curr'}
              onChange={(e) => setPreviousYear(e.target.value === 'prev')}
              className="w-full min-h-[38px] rounded-xl border border-white/15 bg-[#121422]/82 backdrop-blur-md px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-purple-400/45 focus:outline-none focus:ring-2 focus:ring-purple-500/45 transition-colors cursor-pointer"
            >
              <option value="curr" className="bg-[#0e101c] text-slate-100">
                This Fiscal Year
              </option>
              <option value="prev" className="bg-[#0e101c] text-slate-100">
                Previous Fiscal Year
              </option>
            </select>
          </div>
        </div>

        {/* 4 Horizontal Neon KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {graffitiKpis.map((k) => {
            const Icon = k.icon
            const isPurple = k.tone === 'purple'
            return (
              <Link
                key={k.label}
                to={k.to}
                className="group block rounded-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/60"
              >
                <div
                  className={`relative overflow-hidden rounded-[16px] px-5 py-4 min-h-[96px] flex items-center gap-4 transition-[border-color,box-shadow,transform] duration-150 group-hover:-translate-y-0.5 active:scale-[0.99] ${
                    isPurple ? 'graffiti-kpi-purple' : 'graffiti-kpi-cyan'
                  }`}
                >
                  <GraffitiCornerSplatter
                    variant={isPurple ? 'purple-br' : 'cyan-br'}
                    className="w-40 sm:w-44 opacity-95"
                  />
                  <div
                    className="relative z-10 shrink-0"
                    style={{
                      filter: isPurple
                        ? 'drop-shadow(0 0 9px rgba(192, 132, 252, 0.72))'
                        : 'drop-shadow(0 0 9px rgba(34, 211, 238, 0.72))',
                    }}
                  >
                    <Icon
                      className={`w-8 h-8 ${isPurple ? 'text-purple-400' : 'text-cyan-400'}`}
                      strokeWidth={1.85}
                    />
                  </div>
                  <div className="relative z-10 min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-300/85">
                      {k.label}
                    </p>
                    {loading ? (
                      <div className="h-7 w-24 rounded-lg skeleton-pulse mt-1.5" />
                    ) : (
                      <p className="text-[1.45rem] xl:text-[1.6rem] font-bold tracking-[-0.02em] leading-tight tabular-nums text-white mt-1 break-words">
                        {k.value}
                      </p>
                    )}
                  </div>
                </div>
              </Link>
            )
          })}
        </div>

        {/* Platform Pulse Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <Link
            to="/admin/colab"
            className="graffiti-dash-card rounded-2xl border border-purple-500/35 px-4 py-3.5 flex items-center justify-between gap-3 hover:border-purple-400/70 transition"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Active Projects</div>
              <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                {projOverview?.active_count ?? 0}
                <span className="text-xs font-medium text-purple-300 ml-1.5">
                  {projOverview?.completion_pct ?? 0}% done
                </span>
              </div>
            </div>
            <FolderKanban className="w-5 h-5 text-purple-400 shrink-0" />
          </Link>
          <Link
            to="/admin/meets"
            className="graffiti-dash-card rounded-2xl border border-cyan-400/35 px-4 py-3.5 flex items-center justify-between gap-3 hover:border-cyan-300/70 transition"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Upcoming Meetings</div>
              <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                {meetOverview?.upcoming_count ?? 0}
                <span className="text-xs font-medium text-cyan-300 ml-1.5">
                  {meetOverview?.zoom_connected ? 'Zoom live' : 'Offline'}
                </span>
              </div>
            </div>
            <Video className="w-5 h-5 text-cyan-400 shrink-0" />
          </Link>
          <Link
            to="/admin/invoices"
            className="graffiti-dash-card rounded-2xl border border-rose-500/35 px-4 py-3.5 flex items-center justify-between gap-3 hover:border-rose-400/70 transition"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Overdue Invoices</div>
              <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                {data?.overdue_invoice_count ?? 0}
              </div>
            </div>
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
          </Link>
          <Link
            to="/admin/meets"
            className="graffiti-dash-card rounded-2xl border border-emerald-400/35 px-4 py-3.5 flex items-center justify-between gap-3 hover:border-emerald-300/70 transition"
          >
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Zoom Hub Assets</div>
              <div className="text-lg font-bold text-white tabular-nums mt-0.5">
                {meetOverview?.hub_items_count ?? 0}
              </div>
            </div>
            <Sparkles className="w-5 h-5 text-emerald-400 shrink-0" />
          </Link>
        </div>

        {/* Active Projects & Upcoming Meetings */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="graffiti-dash-card rounded-[18px] border border-purple-500/42 relative overflow-hidden">
            <div className="relative z-10 px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
                <FolderKanban className="w-5 h-5 text-purple-400 shrink-0" />
                Active Projects &amp; Milestones
              </h3>
              <Link
                to="/admin/colab"
                className="inline-flex items-center gap-1 text-xs font-semibold text-purple-400 hover:text-purple-300 transition-colors shrink-0"
              >
                All projects <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="relative z-10 divide-y divide-white/[0.06] pb-2">
              {(projOverview?.projects || []).length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-slate-400">
                  No active projects yet.
                </div>
              ) : (
                projOverview.projects.map((p: any, i: number) => (
                  <Link
                    key={p.slug || p.id || i}
                    to={p.slug ? `/admin/colab/workspace/${p.slug}` : '/admin/colab'}
                    className="block px-5 sm:px-6 py-3 hover:bg-white/[0.04] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{p.name}</div>
                        <div className="text-xs text-slate-400 truncate">
                          {p.businessName || 'Workspace'} · {p.doneTasks}/{p.totalTasks} tasks
                        </div>
                      </div>
                      <span className="text-xs font-bold text-purple-300 tabular-nums shrink-0">
                        {p.completionPct}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-purple-500 to-cyan-400"
                        style={{ width: `${p.completionPct}%` }}
                      />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>

          <div className="graffiti-dash-card rounded-[18px] border border-cyan-400/38 relative overflow-hidden">
            <div className="relative z-10 px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
                <Video className="w-5 h-5 text-cyan-400 shrink-0" />
                Upcoming Meetings &amp; Activity
              </h3>
              <Link
                to="/admin/meets"
                className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-400 hover:text-cyan-300 transition-colors shrink-0"
              >
                Open Meets <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="relative z-10 divide-y divide-white/[0.06] pb-2">
              {(meetOverview?.upcoming_meetings || []).length === 0 &&
              (meetOverview?.recent_past_meetings || []).length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-slate-400">
                  {meetOverview?.zoom_connected
                    ? 'No upcoming meetings scheduled.'
                    : 'Connect Zoom in Settings → Integrations to see meetings here.'}
                </div>
              ) : (
                <>
                  {(meetOverview?.upcoming_meetings || []).map((m: any) => (
                    <div key={`up-${m.id}`} className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 hover:bg-white/[0.04]">
                      <div className="min-w-0">
                        <Link to={`/admin/meets/${m.id}`} className="text-sm font-semibold text-white hover:text-cyan-300 truncate block">
                          {m.topic}
                        </Link>
                        <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
                          <Clock className="w-3 h-3 text-cyan-400 shrink-0" />
                          <span>{formatMeetingTime(m.start_time)}</span>
                          {m.colab_project_name && <span className="truncate">· {m.colab_project_name}</span>}
                        </div>
                      </div>
                      {m.join_url && (
                        <a
                          href={m.join_url}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-xs font-semibold hover:bg-cyan-500/30 shrink-0 inline-flex items-center gap-1"
                        >
                          Join <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  ))}
                  {(meetOverview?.upcoming_meetings || []).length === 0 &&
                    (meetOverview?.recent_past_meetings || []).map((m: any) => (
                      <Link
                        key={`past-${m.id}`}
                        to={`/admin/meets/${m.id}`}
                        className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 hover:bg-white/[0.04]"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{m.topic}</div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {formatMeetingTime(m.start_time)}
                            {m.colab_project_name ? ` · ${m.colab_project_name}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {m.has_ai_summary && (
                            <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200 text-[10px] font-semibold">
                              AI Summary
                            </span>
                          )}
                          {m.has_transcript && (
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 text-[10px] font-semibold">
                              Transcript
                            </span>
                          )}
                        </div>
                      </Link>
                    ))}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Chart + Period Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 graffiti-dash-card rounded-[18px] border border-purple-500/42 relative overflow-hidden p-5 sm:p-6">
            <GraffitiCornerSplatter variant="purple-tr" className="w-44 sm:w-52 opacity-95" />
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-5">
              <div>
                <h2 className="text-[17px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
                  <BarChart2
                    className="w-5 h-5 text-purple-400 shrink-0"
                    style={{ filter: 'drop-shadow(0 0 8px rgba(192, 132, 252, 0.75))' }}
                  />
                  Sales &amp; Cash Flow
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Monthly sales, receipts, expenses and net income
                </p>
              </div>
            </div>

            <div className="relative z-10 h-64 sm:h-[272px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gGraffitiSales" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#a855f7" stopOpacity={0.44} />
                      <stop offset="70%" stopColor="#7c3aed" stopOpacity={0.12} />
                      <stop offset="100%" stopColor="#7c3aed" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gGraffitiReceipts" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#00f0ff" stopOpacity={0.38} />
                      <stop offset="70%" stopColor="#06b6d4" stopOpacity={0.1} />
                      <stop offset="100%" stopColor="#06b6d4" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255, 255, 255, 0.08)" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 11.5, fill: '#94a3b8' }}
                    axisLine={{ stroke: 'rgba(255, 255, 255, 0.16)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11.5, fill: '#94a3b8' }}
                    tickFormatter={(v) => Number(v).toLocaleString()}
                    axisLine={false}
                    tickLine={false}
                    width={58}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '0.875rem',
                      border: '1px solid rgba(168, 85, 247, 0.48)',
                      backgroundColor: 'rgba(10, 12, 22, 0.95)',
                      color: '#f8fafc',
                      boxShadow: '0 14px 32px rgba(0, 0, 0, 0.65)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend
                    iconType="circle"
                    iconSize={9}
                    wrapperStyle={{ fontSize: '12px', paddingTop: '12px', color: '#cbd5e1' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="Sales"
                    stroke="#a855f7"
                    strokeWidth={2.4}
                    fill="url(#gGraffitiSales)"
                  />
                  <Area
                    type="monotone"
                    dataKey="Receipts"
                    stroke="#00f0ff"
                    strokeWidth={2.4}
                    fill="url(#gGraffitiReceipts)"
                  />
                  <Area
                    type="monotone"
                    dataKey="Expenses"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    fill="transparent"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 graffiti-dash-card rounded-[18px] border border-cyan-400/38 relative overflow-hidden p-5 sm:p-6 flex flex-col justify-between gap-4">
            <GraffitiCornerSplatter variant="cyan-br" className="w-44 sm:w-52 opacity-95" />
            <h3 className="relative z-10 text-[17px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
              <Calendar
                className="w-5 h-5 text-purple-400 shrink-0"
                style={{ filter: 'drop-shadow(0 0 8px rgba(192, 132, 252, 0.72))' }}
              />
              Period Summary
            </h3>
            <div className="relative z-10 space-y-3 flex-1 flex flex-col justify-center">
              {periodRows.map((row) => (
                <div
                  key={row.label}
                  className={`flex items-center gap-3.5 px-3.5 py-3 rounded-xl border ${row.boxClass}`}
                >
                  <span aria-hidden="true" className={`w-1 self-stretch rounded-full shrink-0 ${row.barClass}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-300">{row.label}</div>
                    <div className="text-lg font-bold tracking-[-0.02em] leading-tight tabular-nums text-white mt-0.5 break-words">
                      {row.value}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Tables: Due Invoices & Recent Estimates */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="graffiti-dash-card rounded-[18px] border border-purple-500/42 relative overflow-hidden">
            <GraffitiCornerSplatter variant="purple-bl" className="w-48 sm:w-56 opacity-95" />
            <div className="relative z-10 px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
                <FileText
                  className="w-5 h-5 text-purple-400 shrink-0"
                  style={{ filter: 'drop-shadow(0 0 8px rgba(192, 132, 252, 0.7))' }}
                />
                Due Invoices
              </h3>
              <Link
                to="/admin/invoices"
                className="inline-flex items-center gap-1 text-xs font-semibold text-purple-400 hover:text-purple-300 transition-colors shrink-0"
              >
                View all <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="relative z-10 divide-y divide-white/[0.06] pb-2">
              {(data?.recent_due_invoices || []).length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-slate-400">
                  No due invoices!
                </div>
              ) : (
                data.recent_due_invoices.map((inv: any) => (
                  <Link
                    key={inv.id}
                    to={`/admin/invoices/${inv.id}/view`}
                    className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 hover:bg-white/[0.04] transition-colors duration-150"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {inv.customer?.name || 'Customer'}
                      </div>
                      <div className="text-xs text-slate-400 truncate mt-0.5">
                        <span className="font-mono">{inv.invoice_number}</span> · Due {formatDate(inv.due_date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="text-sm font-bold tabular-nums text-white">
                        {formatMoney(inv.due_amount, inv.currency || defaultCurrency)}
                      </div>
                      <StatusBadge status={inv.paid_status} />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>

          <div className="graffiti-dash-card rounded-[18px] border border-cyan-400/38 relative overflow-hidden">
            <GraffitiCornerSplatter variant="cyan-br" className="w-48 sm:w-56 opacity-95" />
            <div className="relative z-10 px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold tracking-[-0.015em] text-white flex items-center gap-2.5">
                <Layers
                  className="w-5 h-5 text-purple-400 shrink-0"
                  style={{ filter: 'drop-shadow(0 0 8px rgba(192, 132, 252, 0.7))' }}
                />
                Recent Estimates
              </h3>
              <Link
                to="/admin/estimates"
                className="inline-flex items-center gap-1 text-xs font-semibold text-purple-400 hover:text-purple-300 transition-colors shrink-0"
              >
                View all <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="relative z-10 divide-y divide-white/[0.06] pb-2">
              {(data?.recent_estimates || []).length === 0 ? (
                <div className="px-6 py-8 text-center text-sm text-slate-400">
                  No estimates yet.
                </div>
              ) : (
                data.recent_estimates.map((est: any) => (
                  <Link
                    key={est.id}
                    to={`/admin/estimates/${est.id}/view`}
                    className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 hover:bg-white/[0.04] transition-colors duration-150"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {est.customer?.name || 'Customer'}
                      </div>
                      <div className="text-xs text-slate-400 truncate mt-0.5">
                        <span className="font-mono">{est.estimate_number}</span> · {formatDate(est.estimate_date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="text-sm font-bold tabular-nums text-white">
                        {formatMoney(est.total, est.currency || defaultCurrency)}
                      </div>
                      <StatusBadge status={est.status} />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={`Platform, project, meetings & financial overview for ${currentCompany?.name || 'your company'}`}
        actions={
          <div className="w-full sm:w-48">
            <Select
              aria-label="Fiscal Year"
              value={previousYear ? 'prev' : 'curr'}
              onChange={(e) => setPreviousYear(e.target.value === 'prev')}
            >
              <option value="curr">This Fiscal Year</option>
              <option value="prev">Previous Fiscal Year</option>
            </Select>
          </div>
        }
      />

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon
          return (
            <Link
              key={k.label}
              to={k.to}
              className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950"
            >
              <Card className="p-4 xl:p-5 h-full flex flex-col justify-between transition-[border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md active:scale-[0.99]">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                      {k.label}
                    </p>
                    {loading ? (
                      <div className="h-7 w-24 rounded-lg skeleton-pulse mt-2" />
                    ) : (
                      <p className="text-xl xl:text-2xl font-bold tracking-[-0.025em] leading-tight tabular-nums text-slate-900 dark:text-white mt-2 break-words">
                        {k.value}
                      </p>
                    )}
                  </div>
                  <div className={`p-2 xl:p-2.5 rounded-xl shrink-0 ${k.accent}`}>
                    <Icon className="w-4 h-4 xl:w-5 xl:h-5" />
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-brand transition-colors duration-150">
                  <span>View details</span>
                  <ArrowUpRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </div>
              </Card>
            </Link>
          )
        })}
      </div>

      {/* Platform Pulse Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link to="/admin/colab" className="group block rounded-2xl">
          <Card className="p-4 flex items-center justify-between gap-3 hover:border-brand/50 transition">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Active Projects
              </div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {projOverview?.active_count ?? 0}
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 ml-1.5">
                  {projOverview?.completion_pct ?? 0}% done
                </span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400 shrink-0">
              <FolderKanban className="w-4 h-4" />
            </div>
          </Card>
        </Link>
        <Link to="/admin/meets" className="group block rounded-2xl">
          <Card className="p-4 flex items-center justify-between gap-3 hover:border-brand/50 transition">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Upcoming Meetings
              </div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {meetOverview?.upcoming_count ?? 0}
                <span className="text-xs font-medium text-slate-500 ml-1.5">
                  {meetOverview?.zoom_connected ? 'Zoom live' : 'Zoom offline'}
                </span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400 shrink-0">
              <Video className="w-4 h-4" />
            </div>
          </Card>
        </Link>
        <Link to="/admin/invoices" className="group block rounded-2xl">
          <Card className="p-4 flex items-center justify-between gap-3 hover:border-brand/50 transition">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Overdue Invoices
              </div>
              <div className="text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums mt-0.5">
                {data?.overdue_invoice_count ?? 0}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </Card>
        </Link>
        <Link to="/admin/meets" className="group block rounded-2xl">
          <Card className="p-4 flex items-center justify-between gap-3 hover:border-brand/50 transition">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Zoom Hub Assets
              </div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {meetOverview?.hub_items_count ?? 0}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400 shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
          </Card>
        </Link>
      </div>

      {/* Active Projects & Upcoming Meetings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800/90 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold tracking-[-0.01em] text-slate-900 dark:text-white flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-brand shrink-0" />
              Active Projects &amp; Milestones
            </h3>
            <Link to="/admin/colab" className="text-xs font-semibold text-brand hover:underline shrink-0">
              All projects
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {(projOverview?.projects || []).length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                No active projects yet.
              </div>
            ) : (
              projOverview.projects.map((p: any, idx: number) => (
                <Link
                  key={p.slug || p.id || idx}
                  to={p.slug ? `/admin/colab/workspace/${p.slug}` : '/admin/colab'}
                  className="block px-5 sm:px-6 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {p.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {p.businessName || 'Workspace'} · {p.doneTasks}/{p.totalTasks} tasks complete
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" /> {p.completionPct}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                      style={{ width: `${p.completionPct}%` }}
                    />
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800/90 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold tracking-[-0.01em] text-slate-900 dark:text-white flex items-center gap-2">
              <Video className="w-4 h-4 text-sky-500 shrink-0" />
              Upcoming Meetings &amp; Activity
            </h3>
            <Link to="/admin/meets" className="text-xs font-semibold text-brand hover:underline shrink-0">
              Open Meets
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {(meetOverview?.upcoming_meetings || []).length === 0 &&
            (meetOverview?.recent_past_meetings || []).length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                {meetOverview?.zoom_connected
                  ? 'No upcoming meetings scheduled.'
                  : 'Connect Zoom in Settings → Integrations to view upcoming meetings & recordings.'}
              </div>
            ) : (
              <>
                {(meetOverview?.upcoming_meetings || []).map((m: any) => (
                  <div
                    key={`up-${m.id}`}
                    className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/admin/meets/${m.id}`}
                        className="text-sm font-semibold text-slate-900 dark:text-white hover:text-brand truncate block"
                      >
                        {m.topic}
                      </Link>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>{formatMeetingTime(m.start_time)}</span>
                        {m.colab_project_name && <span className="truncate">· {m.colab_project_name}</span>}
                      </div>
                    </div>
                    {m.join_url && (
                      <a
                        href={m.join_url}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-brand text-white text-xs font-semibold hover:opacity-90 shrink-0 inline-flex items-center gap-1"
                      >
                        Join <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
                {(meetOverview?.upcoming_meetings || []).length === 0 &&
                  (meetOverview?.recent_past_meetings || []).map((m: any) => (
                    <Link
                      key={`past-${m.id}`}
                      to={`/admin/meets/${m.id}`}
                      className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{m.topic}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatMeetingTime(m.start_time)}
                          {m.colab_project_name ? ` · ${m.colab_project_name}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {m.has_ai_summary && (
                          <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand text-[10px] font-semibold">
                            AI Summary
                          </span>
                        )}
                        {m.has_transcript && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 text-[10px] font-semibold">
                            Transcript
                          </span>
                        )}
                      </div>
                    </Link>
                  ))}
              </>
            )}
          </div>
        </Card>
      </div>

      {/* Chart + Fiscal Totals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-9 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-brand shrink-0" /> Sales &amp; Cash Flow
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Monthly sales, receipts, expenses, and net income
              </p>
            </div>
          </div>
          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gSales" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.26} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gReceipts" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.26} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.22)" vertical={false} />
                <XAxis
                  dataKey="month"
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
                    boxShadow: '0 10px 25px -8px rgba(15, 23, 42, 0.22)',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Area type="monotone" dataKey="Sales" stroke="#6366f1" strokeWidth={2.2} fill="url(#gSales)" />
                <Area type="monotone" dataKey="Receipts" stroke="#10b981" strokeWidth={2.2} fill="url(#gReceipts)" />
                <Area type="monotone" dataKey="Expenses" stroke="#f43f5e" strokeWidth={1.8} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-3 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <h3 className="text-sm font-bold tracking-[-0.01em] text-slate-900 dark:text-white">
            Period Summary
          </h3>
          <div className="space-y-3">
            <div className="p-3.5 rounded-xl border border-slate-200/75 dark:border-slate-700/70 bg-slate-50/90 dark:bg-slate-800/55">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Sales</div>
              <div className="text-base xl:text-lg font-bold tracking-[-0.02em] leading-tight tabular-nums text-slate-900 dark:text-white mt-1 break-words">
                {formatMoney(data?.total_sales || 0, defaultCurrency)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl border border-emerald-200/70 dark:border-emerald-800/60 bg-emerald-50/75 dark:bg-emerald-950/35">
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Total Receipts</div>
              <div className="text-base xl:text-lg font-bold tracking-[-0.02em] leading-tight tabular-nums text-emerald-700 dark:text-emerald-300 mt-1 break-words">
                {formatMoney(data?.total_receipts || 0, defaultCurrency)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl border border-rose-200/70 dark:border-rose-800/60 bg-rose-50/75 dark:bg-rose-950/35">
              <div className="text-xs font-medium text-rose-700 dark:text-rose-400">Total Expenses</div>
              <div className="text-base xl:text-lg font-bold tracking-[-0.02em] leading-tight tabular-nums text-rose-700 dark:text-rose-300 mt-1 break-words">
                {formatMoney(data?.total_expenses || 0, defaultCurrency)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl border border-[var(--brand-ring)] bg-brand-soft">
              <div className="text-xs font-medium text-brand-soft opacity-90">Net Income</div>
              <div className="text-base xl:text-lg font-bold tracking-[-0.02em] leading-tight tabular-nums text-brand-soft mt-1 break-words">
                {formatMoney(data?.total_net_income || 0, defaultCurrency)}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Recent Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800/90 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold tracking-[-0.01em] text-slate-900 dark:text-white">
              Due Invoices
            </h3>
            <Link to="/admin/invoices" className="text-xs font-semibold text-brand hover:underline shrink-0">
              View all
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {(data?.recent_due_invoices || []).length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                No due invoices!
              </div>
            ) : (
              data.recent_due_invoices.map((inv: any) => (
                <Link
                  key={inv.id}
                  to={`/admin/invoices/${inv.id}/view`}
                  className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {inv.customer?.name || 'Customer'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      <span className="font-mono">{inv.invoice_number}</span> · Due {formatDate(inv.due_date)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(inv.due_amount, inv.currency || defaultCurrency)}
                    </div>
                    <StatusBadge status={inv.paid_status} />
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800/90 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold tracking-[-0.01em] text-slate-900 dark:text-white">
              Recent Estimates
            </h3>
            <Link to="/admin/estimates" className="text-xs font-semibold text-brand hover:underline shrink-0">
              View all
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {(data?.recent_estimates || []).length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-slate-400 dark:text-slate-500">
                No estimates yet.
              </div>
            ) : (
              data.recent_estimates.map((est: any) => (
                <Link
                  key={est.id}
                  to={`/admin/estimates/${est.id}/view`}
                  className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors duration-150"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {est.customer?.name || 'Customer'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      <span className="font-mono">{est.estimate_number}</span> · {formatDate(est.estimate_date)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(est.total, est.currency || defaultCurrency)}
                    </div>
                    <StatusBadge status={est.status} />
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}
