import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Trash2, Eye, Pencil, FileDown } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'

export function EstimatesPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [estimates, setEstimates] = useState<any[]>([])
  const [status, setStatus] = useState('ALL')
  const [selected, setSelected] = useState<number[]>([])

  const load = () => {
    api.get('/estimates', { params: { status } }).then((res) => setEstimates(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [status, currentCompany?.id])

  const handleBulkDelete = async () => {
    if (selected.length === 0 || !confirm(`Delete ${selected.length} estimate(s)?`)) return
    await api.post('/estimates/delete', { ids: selected })
    setSelected([])
    toast.success('Estimates deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Estimates & Quotes"
        subtitle="Create quotes, attach project details, and offer dual-option proposals"
        actions={
          <>
            {selected.length > 0 && (
              <Button variant="danger" size="sm" onClick={handleBulkDelete}>
                <Trash2 className="w-4 h-4" /> Delete ({selected.length})
              </Button>
            )}
            <Link to="/admin/estimates/create">
              <Button>
                <Plus className="w-4 h-4" /> New Estimate
              </Button>
            </Link>
          </>
        }
      />

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
          {['ALL', 'DRAFT', 'SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED'].map((tab) => (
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
              {tab}
            </button>
          ))}
        </div>

        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[700px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all estimates"
                    checked={estimates.length > 0 && selected.length === estimates.length}
                    onChange={(e) => setSelected(e.target.checked ? estimates.map((x) => x.id) : [])}
                  />
                </th>
                <th className="py-3 px-3 whitespace-nowrap">Date</th>
                <th className="py-3 px-3 whitespace-nowrap">Number</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Project / Options</th>
                <th className="py-3 px-3 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Total</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {estimates.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                    No estimates found.
                  </td>
                </tr>
              ) : (
                estimates.map((est) => (
                  <tr key={est.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${est.estimate_number}`}
                        checked={selected.includes(est.id)}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked ? [...prev, est.id] : prev.filter((x) => x !== est.id)
                          )
                        }
                      />
                    </td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(est.estimate_date)}</td>
                    <td
                      onClick={() => navigate(`/admin/estimates/${est.id}/view`)}
                      className="py-3.5 px-3 font-semibold font-mono text-[13px] text-brand cursor-pointer hover:underline whitespace-nowrap"
                    >
                      {est.estimate_number}
                    </td>
                    <td className="py-3.5 px-3 font-medium text-slate-900 dark:text-white max-w-[200px] truncate">{est.customer?.name || '—'}</td>
                    <td className="py-3.5 px-3 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {est.colab_project && (
                          <Link
                            to={`/admin/colab/workspace/${est.colab_project.slug}`}
                            className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold hover:underline whitespace-nowrap"
                          >
                            Colab: {est.colab_project.name}
                          </Link>
                        )}
                        {est.project && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {est.project.name}
                          </span>
                        )}
                        {est.has_options && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-brand-soft text-brand-soft font-semibold whitespace-nowrap">
                            {est.selected_option ? `Selected: ${est.selected_option.replace('_', ' ')}` : '2 Options'}
                          </span>
                        )}
                        {!est.colab_project && !est.project && !est.has_options && (
                          <span className="text-slate-400">—</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap"><StatusBadge status={est.status} /></td>
                    <td className="py-3.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                      {formatMoney(est.total, est.currency || defaultCurrency)}
                    </td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <a href={`/estimates/pdf/${est.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`} target="_blank" rel="noreferrer" title="PDF" aria-label={`Download PDF ${est.estimate_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <FileDown className="w-4 h-4" />
                        </a>
                        <Link to={`/admin/estimates/${est.id}/view`} title="View estimate" aria-label={`View ${est.estimate_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Eye className="w-4 h-4" />
                        </Link>
                        <Link to={`/admin/estimates/${est.id}/edit`} title="Edit estimate" aria-label={`Edit ${est.estimate_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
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
