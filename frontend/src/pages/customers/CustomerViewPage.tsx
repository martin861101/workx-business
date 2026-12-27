import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Pencil, FileText, CreditCard, Video, Layers } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'

export function CustomerViewPage() {
  const { id } = useParams()
  const { user, defaultCurrency } = useAuth()
  const isManager = user?.role === 'super admin' || user?.role === 'company admin'
  const [customer, setCustomer] = useState<any>(null)
  const [stats, setStats] = useState<any>(null)
  const [invoices, setInvoices] = useState<any[]>([])
  const [payments, setPayments] = useState<any[]>([])
  const [meetings, setMeetings] = useState<any[]>([])
  const [hubItems, setHubItems] = useState<any[]>([])

  useEffect(() => {
    api.get(`/customers/${id}`).then((res) => setCustomer(res.data.data))
    api.get(`/customers/${id}/stats`).then((res) => setStats(res.data))
    api.get('/invoices', { params: { customer_id: id } }).then((res) => setInvoices(res.data.data || []))
    api.get('/payments', { params: { customer_id: id } }).then((res) => setPayments(res.data.data || []))
    if (isManager) {
      api
        .get('/zoom/meetings', { params: { customer_id: id, limit: 10 } })
        .then((res) => setMeetings(res.data.data || []))
        .catch(() => setMeetings([]))
      api
        .get('/zoom/hub/items', { params: { customer_id: id, limit: 10 } })
        .then((res) => setHubItems(res.data.data || []))
        .catch(() => setHubItems([]))
    }
  }, [id, isManager])

  if (!customer) return <div className="p-8 text-center text-slate-400">Loading customer...</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={customer.name}
        subtitle={customer.email || customer.contact_name || ''}
        actions={
          <>
            <Link to={`/admin/invoices/create?customer_id=${id}`}>
              <Button variant="outline">
                <FileText className="w-4 h-4" /> New Invoice
              </Button>
            </Link>
            <Link to={`/admin/customers/${id}/edit`}>
              <Button>
                <Pencil className="w-4 h-4" /> Edit Customer
              </Button>
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-5">
          <div className="text-[11px] font-bold tracking-[0.07em] text-slate-500 dark:text-slate-400 uppercase">Total Invoiced</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-slate-900 dark:text-white mt-1.5">
            {formatMoney(stats?.total_invoiced || 0, customer.currency || defaultCurrency)}
          </div>
        </Card>
        <Card className="p-5">
          <div className="text-[11px] font-bold tracking-[0.07em] text-slate-500 dark:text-slate-400 uppercase">Total Paid</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatMoney(stats?.total_paid || 0, customer.currency || defaultCurrency)}
          </div>
        </Card>
        <Card className="p-5">
          <div className="text-[11px] font-bold tracking-[0.07em] text-slate-500 dark:text-slate-400 uppercase">Balance Due</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-rose-600 dark:text-rose-400 mt-1.5">
            {formatMoney(stats?.total_due || 0, customer.currency || defaultCurrency)}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 sm:p-6 space-y-3 text-sm h-fit">
          <h3 className="font-bold text-slate-900 dark:text-white">Customer Details</h3>
          <div className="break-words"><span className="text-slate-500 dark:text-slate-400">Contact:</span> {customer.contact_name || '—'}</div>
          <div className="break-all"><span className="text-slate-500 dark:text-slate-400">Email:</span> {customer.email || '—'}</div>
          <div className="break-words"><span className="text-slate-500 dark:text-slate-400">Phone:</span> {customer.phone || '—'}</div>
          {Array.isArray(customer.additional_email_recipients) && customer.additional_email_recipients.length > 0 && (
            <div className="break-all">
              <span className="text-slate-500 dark:text-slate-400">CC Recipients:</span>{' '}
              {customer.additional_email_recipients.join(', ')}
            </div>
          )}
          {(customer.fields || []).map((f: any) => (
            <div key={f.id} className="break-words">
              <span className="text-slate-500 dark:text-slate-400">{f.label || f.name}:</span> {f.defaultAnswer || '—'}
            </div>
          ))}
        </Card>

        <Card className="lg:col-span-2 p-5 sm:p-6 space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-white">Invoices</h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {invoices.length === 0 ? (
              <p className="text-sm text-slate-400 py-4">No invoices for this customer.</p>
            ) : (
              invoices.map((inv) => (
                <Link
                  key={inv.id}
                  to={`/admin/invoices/${inv.id}/view`}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 py-3 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 px-2.5 -mx-2.5 rounded-xl transition-colors"
                >
                  <div className="min-w-0">
                    <span className="font-semibold font-mono text-[13px] text-brand">{inv.invoice_number}</span>
                    <span className="text-xs text-slate-400 ml-2 tabular-nums">{formatDate(inv.invoice_date)}</span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <StatusBadge status={inv.paid_status} />
                    <span className="font-bold text-sm tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(inv.total, inv.currency || defaultCurrency)}
                    </span>
                  </div>
                </Link>
              ))
            )}
          </div>

          <h3 className="font-bold text-slate-900 dark:text-white pt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-brand" /> Payments
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {payments.length === 0 ? (
              <p className="text-sm text-slate-400 py-4">No payments recorded.</p>
            ) : (
              payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <span className="font-semibold font-mono text-[13px]">{p.payment_number}</span>
                    <span className="text-xs text-slate-400 ml-2 tabular-nums">{formatDate(p.payment_date)}</span>
                  </div>
                  <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                    {formatMoney(p.amount, p.currency || defaultCurrency)}
                  </span>
                </div>
              ))
            )}
          </div>

          {isManager && meetings.length > 0 && (
            <>
              <h3 className="font-bold text-slate-900 dark:text-white pt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
                <Video className="w-4 h-4 text-brand" /> Linked Zoom Meets
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {meetings.map((m) => (
                  <Link
                    key={m.id}
                    to={`/admin/meets/${m.id}`}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 py-2.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 px-2.5 -mx-2.5 rounded-xl transition-colors text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white truncate block">
                        {m.topic}
                      </span>
                      <span className="text-xs text-slate-400 tabular-nums">
                        {m.start_time ? new Date(m.start_time).toLocaleString() : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.has_ai_summary && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-soft text-brand-soft">
                          AI Summary
                        </span>
                      )}
                      {m.has_transcript && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                          Transcript
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}

          {isManager && hubItems.length > 0 && (
            <>
              <h3 className="font-bold text-slate-900 dark:text-white pt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand" /> Linked Zoom Canvas &amp; Hub
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {hubItems.map((h) => (
                  <Link
                    key={h.id}
                    to={`/admin/meets?tab=hub&hubItemId=${h.id}`}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 py-2.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/45 px-2.5 -mx-2.5 rounded-xl transition-colors text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white truncate block">
                        {h.title}
                      </span>
                      <span className="text-xs text-slate-400">
                        {h.folder_path || h.source_api}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-brand-soft text-brand-soft shrink-0">
                      {h.item_kind}
                    </span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
