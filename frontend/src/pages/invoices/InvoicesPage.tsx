import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Search, Trash2, Eye, Pencil, FileDown } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'

const STATUS_TABS = ['ALL', 'DRAFT', 'SENT', 'VIEWED', 'UNPAID', 'PARTIALLY_PAID', 'PAID', 'COMPLETED']

export function InvoicesPage() {
  const { user, defaultCurrency, currentCompany, companySettings } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [invoices, setInvoices] = useState<any[]>([])
  const [status, setStatus] = useState('ALL')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const [loading, setLoading] = useState(true)

  const isSuperAdmin = user?.role === 'super admin'
  const deletable = isSuperAdmin ? invoices : invoices.filter(inv => !inv.has_payment_history)
  const hasProtectedSelected = invoices.some(inv => selected.includes(inv.id) && inv.has_payment_history)
  const protectedSelection = !isSuperAdmin && hasProtectedSelected

  const load = () => {
    setSelected([])
    setLoading(true)
    api
      .get('/invoices', { params: { status, search } })
      .then((res) => setInvoices(res.data.data || []))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [status, currentCompany?.id])

  const handleBulkDelete = async () => {
    if (!selected.length || protectedSelection) return
    const msg =
      isSuperAdmin && hasProtectedSelected
        ? `Delete ${selected.length} selected invoice(s)? This includes invoices with payment or checkout history — linked payment and checkout records will also be permanently deleted. This cannot be undone.`
        : `Delete ${selected.length} selected invoice(s)? This cannot be undone.`
    if (!confirm(msg)) return
    try {
      await api.post('/invoices/delete', { ids: selected })
      toast.success('Invoices deleted')
      load()
    } catch (err: any) {
      toast.error('Deletion failed', err.response?.data?.message || err.message)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoices"
        subtitle="Create, send, track payments, and download branded PDFs"
        actions={
          <>
            {selected.length === 1 && (
              <Link to={`/admin/invoices/${selected[0]}/edit`}>
                <Button variant="outline" size="sm"><Pencil className="w-4 h-4" /> Edit</Button>
              </Link>
            )}
            {selected.length > 0 && (
              <Button variant="danger" size="sm" disabled={protectedSelection} onClick={handleBulkDelete}>
                <Trash2 className="w-4 h-4" /> Delete ({selected.length})
              </Button>
            )}
            <Link to="/admin/invoices/create">
              <Button>
                <Plus className="w-4 h-4" /> New Invoice
              </Button>
            </Link>
          </>
        }
      />

      {companySettings.banking_configured==='false'&&(
        <div role="status" className="rounded-xl border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/85 dark:bg-amber-950/35 px-4 py-3 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200">
          Bank transfer details are missing. Ask a company administrator to set them in Settings.
        </div>
      )}
      {protectedSelection && (
        <div role="status" className="rounded-xl border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/85 dark:bg-amber-950/35 px-4 py-3 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200">
          You can edit invoice details. Deselect invoices with payment or checkout history to delete the others.
        </div>
      )}
      {isSuperAdmin && hasProtectedSelected && (
        <div role="status" className="rounded-xl border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/85 dark:bg-amber-950/35 px-4 py-3 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200">
          Selection includes invoices with payment or checkout history. Deleting as Super Admin will also remove linked payment and checkout records.
        </div>
      )}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatus(tab)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-[background-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${
                  status === tab
                    ? 'bg-brand text-white shadow-xs'
                    : 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                }`}
              >
                {tab.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 w-full lg:w-auto">
            <div className="relative flex-1 lg:w-60">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && load()}
                placeholder="Search invoice # or customer..."
                className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-slate-50/80 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
              />
            </div>
            <Button variant="outline" size="sm" onClick={load}>
              Search
            </Button>
          </div>
        </div>

        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-[13px] min-w-[780px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400">
                <th className="py-3 pl-4 pr-2 sm:px-2.5 w-8">
                  <input
                    type="checkbox"
                    aria-label={isSuperAdmin ? 'Select all invoices' : 'Select all deletable invoices'}
                    title={isSuperAdmin ? 'Select all invoices' : 'Select all invoices without payment or checkout history'}
                    disabled={loading || !deletable.length}
                    checked={deletable.length > 0 && deletable.every(inv => selected.includes(inv.id))}
                    onChange={e => setSelected(e.target.checked ? deletable.map(inv => inv.id) : [])}
                  />
                </th>
                <th className="py-3 px-2 whitespace-nowrap">Date</th>
                <th className="py-3 px-2 whitespace-nowrap">Number</th>
                <th className="py-3 px-2">Customer</th>
                <th className="py-3 px-2">Project</th>
                <th className="py-3 px-2 whitespace-nowrap">Status</th>
                <th className="py-3 px-2 whitespace-nowrap">Paid Status</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Due</th>
                <th className="py-3 px-2 text-right whitespace-nowrap">Total</th>
                <th className="py-3 pl-2 pr-4 sm:px-2.5 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {loading ? (
                <tr><td colSpan={10} className="py-10 text-center text-sm text-slate-400">Loading invoices...</td></tr>
              ) : invoices.length === 0 ? (
                <tr><td colSpan={10} className="py-10 text-center text-sm text-slate-400">No invoices found.</td></tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3 pl-4 pr-2 sm:px-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${inv.invoice_number}`}
                        checked={selected.includes(inv.id)}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked ? [...prev, inv.id] : prev.filter((x) => x !== inv.id)
                          )
                        }
                      />
                    </td>
                    <td className="py-3 px-2 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(inv.invoice_date)}</td>
                    <td
                      onClick={() => navigate(`/admin/invoices/${inv.id}/view`)}
                      className="py-3 px-2 font-semibold font-mono text-xs text-brand cursor-pointer hover:underline whitespace-nowrap"
                    >
                      {inv.invoice_number}
                    </td>
                    <td className="py-3 px-2 font-medium text-slate-900 dark:text-white max-w-[155px] truncate" title={inv.customer?.name || ''}>
                      {inv.customer?.name || '—'}
                    </td>
                    <td className="py-3 px-2 text-xs max-w-[135px]">
                      {inv.colab_project ? (
                        <Link
                          to={`/admin/colab/workspace/${inv.colab_project.slug}`}
                          title={`Colab: ${inv.colab_project.name}`}
                          className="inline-flex items-center max-w-full px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold hover:underline truncate"
                        >
                          <span className="truncate">Colab: {inv.colab_project.name}</span>
                        </Link>
                      ) : inv.project ? (
                        <span title={inv.project.name} className="inline-flex items-center max-w-full px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 truncate">
                          <span className="truncate">{inv.project.name}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-2 whitespace-nowrap"><StatusBadge status={inv.status} /></td>
                    <td className="py-3 px-2 whitespace-nowrap"><StatusBadge status={inv.paid_status} /></td>
                    <td className="py-3 px-2 text-right font-medium tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                      {formatMoney(inv.due_amount, inv.currency || defaultCurrency)}
                    </td>
                    <td className="py-3 px-2 text-right font-bold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                      {formatMoney(inv.total, inv.currency || defaultCurrency)}
                    </td>
                    <td className="py-3 pl-2 pr-4 sm:px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <a href={`/invoices/pdf/${inv.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`} target="_blank" rel="noreferrer" aria-label={`Download PDF ${inv.invoice_number}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors" title="PDF">
                          <FileDown className="w-4 h-4" />
                        </a>
                        <Link to={`/admin/invoices/${inv.id}/view`} title="View invoice" aria-label={`View ${inv.invoice_number}`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Eye className="w-4 h-4" />
                        </Link>
                        <Link title="Edit invoice" aria-label={`Edit ${inv.invoice_number}`} to={`/admin/invoices/${inv.id}/edit`} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Pencil className="w-4 h-4" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
