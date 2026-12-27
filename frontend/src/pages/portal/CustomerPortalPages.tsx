import React, { useEffect, useState } from 'react'
import { Link, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import axios from 'axios'
import { FileText, FileCheck, CreditCard, LayoutDashboard, LogOut, FileDown } from 'lucide-react'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'
import { WorkxLogo } from '../../components/WorkxLogo'

function portalApi() {
  const token = localStorage.getItem('cashtrack_customer_token')
  return axios.create({
    baseURL: '/api/v1',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

export function CustomerPortalLogin() {
  const { company } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const res = await axios.post(`/api/v1/${company}/customer/login`, { email, password })
      localStorage.setItem('cashtrack_customer_token', res.data.token)
      navigate(`/${company}/customer/dashboard`)
    } catch (err: any) {
      toast.error('Portal login failed', err?.response?.data?.message || 'Invalid credentials')
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center bg-app-canvas p-4 sm:p-6">
      <Card className="max-w-md w-full overflow-hidden shadow-xl shadow-slate-950/10">
        <div aria-hidden="true" className="h-[3px] w-full workx-ribbon-bar" />
        <div className="p-6 sm:p-8 space-y-5">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white">Customer Portal</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">Sign in to view your invoices, quotes, and payment receipts.</p>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label="Password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button type="submit" className="w-full">Sign In</Button>
          </form>
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <span>Powered by</span>
            <WorkxLogo className="h-4 w-auto opacity-85" alt="workx" />
          </div>
        </div>
      </Card>
    </div>
  )
}

export function CustomerPortalLayout() {
  const { company } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [boot, setBoot] = useState<any>(null)

  useEffect(() => {
    portalApi()
      .get(`/${company}/customer/bootstrap`)
      .then((res) => setBoot(res.data))
      .catch(() => navigate(`/${company}/customer/login`))
  }, [company])

  const logout = () => {
    localStorage.removeItem('cashtrack_customer_token')
    navigate(`/${company}/customer/login`)
  }

  if (!boot) return <div className="min-h-dvh flex items-center justify-center bg-app-canvas p-8 text-center text-sm text-slate-400">Loading portal...</div>

  const navLinks = [
    { to: `/${company}/customer/dashboard`, label: 'Dashboard', icon: LayoutDashboard },
    { to: `/${company}/customer/invoices`, label: 'Invoices', icon: FileText },
    { to: `/${company}/customer/estimates`, label: 'Estimates', icon: FileCheck },
    { to: `/${company}/customer/payments`, label: 'Payments', icon: CreditCard },
  ]

  return (
    <div className="min-h-dvh bg-app-canvas text-[var(--text-primary)]">
      <header className="sticky top-0 z-30 pt-safe border-b border-slate-200/80 dark:border-slate-800/90 bg-nav-header px-4 sm:px-6 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="font-bold text-sm sm:text-base tracking-[-0.015em] text-slate-900 dark:text-white truncate">
            {boot.company?.name} — Client Portal
          </div>
          <button
            type="button"
            onClick={logout}
            className="md:hidden text-xs font-semibold text-rose-500 hover:text-rose-600 cursor-pointer inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" /> Logout
          </button>
        </div>
        <nav className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar text-xs sm:text-sm">
          {navLinks.map((item) => {
            const Icon = item.icon
            const active = location.pathname.startsWith(item.to)
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-brand-soft text-brand-soft font-semibold shadow-[inset_0_0_0_1px_var(--brand-ring)]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-brand hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" /> {item.label}
              </Link>
            )
          })}
          <button
            type="button"
            onClick={logout}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 font-medium transition-colors cursor-pointer shrink-0 ml-1"
          >
            <LogOut className="w-4 h-4" /> Logout
          </button>
        </nav>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-5 sm:p-6">
        <Outlet context={boot} />
      </main>
    </div>
  )
}

export function CustomerPortalDashboard() {
  const { company } = useParams()
  const [data, setData] = useState<any>(null)
  useEffect(() => {
    portalApi().get(`/${company}/customer/dashboard`).then((res) => setData(res.data))
  }, [company])
  if (!data) return null
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5"><div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Amount Due</div><div className="text-xl font-bold tabular-nums mt-1.5">{data.balances?.length ? data.balances.map((b:any)=><p key={b.currency.code}>{formatMoney(b.due,b.currency)}</p>) : '0'}</div></Card>
        <Card className="p-5"><div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Invoices</div><div className="text-xl font-bold tabular-nums mt-1.5">{data.invoice_count}</div></Card>
        <Card className="p-5"><div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Estimates</div><div className="text-xl font-bold tabular-nums mt-1.5">{data.estimate_count}</div></Card>
        <Card className="p-5"><div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Payments</div><div className="text-xl font-bold tabular-nums mt-1.5">{data.payment_count}</div></Card>
      </div>
    </div>
  )
}

export function CustomerPortalDocs({ type }: { type: 'invoices' | 'estimates' | 'payments' }) {
  const { company } = useParams()
  const toast = useToast()
  const [rows, setRows] = useState<any[]>([])

  const load = () => {
    portalApi().get(`/${company}/customer/${type}`).then((res) => setRows(res.data.data || []))
  }
  useEffect(load, [company, type])

  const actEstimate = async (id: number, status: 'ACCEPTED' | 'REJECTED') => {
    await portalApi().post(`/${company}/customer/estimate/${id}/status`, { status })
    toast.success(`Estimate ${status.toLowerCase()}`)
    load()
  }

  return (
    <Card className="p-4 sm:p-5">
      <div className="-mx-4 sm:mx-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              <th className="py-3 px-4 sm:px-3 whitespace-nowrap">Number</th>
              <th className="py-3 px-3 whitespace-nowrap">Date</th>
              <th className="py-3 px-3 whitespace-nowrap">Status</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">Amount</th>
              <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-sm text-slate-400">
                  No {type} found.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                  <td className="py-3.5 px-4 sm:px-3 font-semibold font-mono text-[13px] whitespace-nowrap">{r.invoice_number || r.estimate_number || r.payment_number}</td>
                  <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(r.invoice_date || r.estimate_date || r.payment_date)}</td>
                  <td className="py-3.5 px-3 whitespace-nowrap"><StatusBadge status={r.paid_status || r.status || 'PAID'} /></td>
                  <td className="py-3.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                    {formatMoney(r.total ?? r.amount, r.currency)}
                    {type==='invoices'&&<div className="text-xs font-medium text-slate-500 dark:text-slate-400">Due {formatMoney(r.due_amount,r.currency)}</div>}
                  </td>
                  <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                    <div className="inline-flex flex-wrap items-center justify-end gap-2">
                      {r.payment_url && <a className="px-2.5 py-1 rounded-lg bg-brand-soft text-brand-soft text-xs font-semibold hover:underline" href={r.payment_url}>Pay now</a>}
                      {r.payment_paused && <span className="text-xs text-slate-500">Paystack paused</span>}
                      <a href={`/${type}/pdf/${r.unique_hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand text-xs font-semibold hover:underline">
                        <FileDown className="w-3.5 h-3.5" /> PDF
                      </a>
                      {type === 'estimates' && ['SENT','VIEWED'].includes(r.status) && (
                        <>
                          <Button size="sm" onClick={() => actEstimate(r.id, 'ACCEPTED')}>Accept</Button>
                          <Button size="sm" variant="outline" onClick={() => actEstimate(r.id, 'REJECTED')}>Reject</Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
