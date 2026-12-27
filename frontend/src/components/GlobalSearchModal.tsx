import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Users, FileText, FileCheck, CreditCard, FolderKanban, Package, Video, Layers } from 'lucide-react'
import { api } from '../api/client'
import { Modal } from './ui/Primitives'

export function GlobalSearchModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<any>(null)

  useEffect(() => {
    if (!open || q.trim().length < 2) {
      setResults(null)
      return
    }
    const timer = setTimeout(() => {
      api.get('/search', { params: { search: q } }).then((res) => setResults(res.data)).catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [q, open])

  const go = (path: string) => {
    navigate(path)
    onClose()
    setQ('')
  }

  const hasAnyResults = Boolean(
    results &&
      ((results.customers?.length || 0) > 0 ||
        (results.invoices?.length || 0) > 0 ||
        (results.estimates?.length || 0) > 0 ||
        (results.colab_projects?.length || 0) > 0 ||
        (results.zoom_meetings?.length || 0) > 0 ||
        (results.zoom_hub_items?.length || 0) > 0 ||
        (results.projects?.length || 0) > 0 ||
        (results.payments?.length || 0) > 0 ||
        (results.items?.length || 0) > 0)
  )

  return (
    <Modal open={open} onClose={onClose} title="Quick Search" maxWidth="max-w-xl">
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search customers, invoices, estimates, payments, projects, items..."
            className="w-full min-h-[42px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
          />
        </div>

        {!results && q.trim().length < 2 && (
          <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-4">
            Type at least 2 characters to jump directly to a customer, invoice, quote, payment, or project.
          </p>
        )}

        {results && !hasAnyResults && (
          <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-6">
            No matching records found for “{q.trim()}”.
          </p>
        )}

        {results && hasAnyResults && (
          <div className="space-y-4 max-h-96 overflow-y-auto overscroll-contain text-sm pr-0.5">
            {results.customers?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" /> Customers
                </div>
                <div className="space-y-0.5">
                  {results.customers.map((c: any) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => go(`/admin/customers/${c.id}/view`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{c.name}</span>
                      <span className="text-xs text-slate-400 truncate max-w-[45%] shrink-0">{c.email}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.invoices?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" /> Invoices
                </div>
                <div className="space-y-0.5">
                  {results.invoices.map((i: any) => (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => go(`/admin/invoices/${i.id}/view`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-brand truncate">{i.invoice_number}</span>
                      <span className="text-xs text-slate-400 shrink-0">{i.paid_status}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.estimates?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <FileCheck className="w-3.5 h-3.5" /> Estimates
                </div>
                <div className="space-y-0.5">
                  {results.estimates.map((e: any) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => go(`/admin/estimates/${e.id}/view`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-brand truncate">{e.estimate_number}</span>
                      <span className="text-xs text-slate-400 shrink-0">{e.status}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.colab_projects?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <FolderKanban className="w-3.5 h-3.5" /> Colab Projects
                </div>
                <div className="space-y-0.5">
                  {results.colab_projects.map((p: any) => (
                    <button
                      key={p.slug}
                      type="button"
                      onClick={() => go(`/admin/colab/workspace/${p.slug}`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{p.name}</span>
                      <span className="text-xs text-slate-400 truncate max-w-[45%] shrink-0">
                        {p.businessName || p.status}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.zoom_meetings?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5" /> Zoom Meets
                </div>
                <div className="space-y-0.5">
                  {results.zoom_meetings.map((m: any) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => go(`/admin/meets/${m.id}`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{m.topic}</span>
                      <span className="text-xs text-slate-400 shrink-0 tabular-nums">
                        {m.start_time ? new Date(m.start_time).toLocaleDateString() : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.zoom_hub_items?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> Zoom Canvas &amp; Hub
                </div>
                <div className="space-y-0.5">
                  {results.zoom_hub_items.map((h: any) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => go(`/admin/meets?tab=hub&hubItemId=${h.id}`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{h.title}</span>
                      <span className="text-xs text-slate-400 uppercase shrink-0">
                        {h.item_kind}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.projects?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <FolderKanban className="w-3.5 h-3.5" /> Local Projects
                </div>
                <div className="space-y-0.5">
                  {results.projects.map((p: any) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => go(`/admin/colab/local/${p.id}/edit`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{p.name}</span>
                      <span className="text-xs text-slate-400 shrink-0">{p.status}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.payments?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5" /> Payments
                </div>
                <div className="space-y-0.5">
                  {results.payments.map((p: any) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => go(`/admin/payments/${p.id}/view`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-brand truncate">{p.payment_number}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {results.items?.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400 mb-1.5 px-2 flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5" /> Items
                </div>
                <div className="space-y-0.5">
                  {results.items.map((it: any) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => go(`/admin/items/${it.id}/edit`)}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100/90 dark:hover:bg-slate-800 flex items-center justify-between gap-3 transition-colors duration-150 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{it.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
