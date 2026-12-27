import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Play, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'

export function RecurringInvoicesPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState<any[]>([])

  const load = () => {
    api.get('/recurring-invoices').then((res) => setRows(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const handleGenerateNow = async (id: number) => {
    try {
      const res = await api.post(`/recurring-invoices/${id}/generate`)
      toast.success('Invoice generated', res.data.data?.invoice_number)
      load()
    } catch (err: any) {
      toast.error('Generate failed', err?.response?.data?.message || err.message)
    }
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Delete recurring schedule?')) return
    await api.delete(`/recurring-invoices/${id}`)
    toast.success('Deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring Invoices"
        subtitle="Automated invoice billing schedules"
        actions={
          <Link to="/admin/recurring-invoices/create">
            <Button>
              <Plus className="w-4 h-4" /> New Schedule
            </Button>
          </Link>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3">Customer</th>
                <th className="py-3 px-3 whitespace-nowrap">Frequency</th>
                <th className="py-3 px-3 whitespace-nowrap">Next Invoice</th>
                <th className="py-3 px-3 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Amount</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-400">
                    No recurring schedules yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 font-semibold text-slate-900 dark:text-white">{r.customer?.name || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 font-mono text-xs whitespace-nowrap">{r.frequency}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(r.next_invoice_at)}</td>
                    <td className="py-3.5 px-3 whitespace-nowrap"><StatusBadge status={r.status} /></td>
                    <td className="py-3.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">{formatMoney(r.total, r.currency || defaultCurrency)}</td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        {r.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() => handleGenerateNow(r.id)}
                            title="Generate Invoice Now"
                            aria-label="Generate invoice now"
                            className="p-2 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/35 text-emerald-600 dark:text-emerald-400 transition-colors cursor-pointer"
                          >
                            <Play className="w-4 h-4" />
                          </button>
                        )}
                        <Link to={`/admin/recurring-invoices/${r.id}/edit`} title="Edit schedule" aria-label="Edit schedule" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Pencil className="w-4 h-4" />
                        </Link>
                        <button type="button" title="Delete schedule" aria-label="Delete schedule" onClick={() => handleDelete(r.id)} className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer">
                          <Trash2 className="w-4 h-4" />
                        </button>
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
