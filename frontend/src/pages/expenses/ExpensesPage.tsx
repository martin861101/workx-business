import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'

export function ExpensesPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const [expenses, setExpenses] = useState<any[]>([])

  const load = () => {
    api.get('/expenses').then((res) => setExpenses(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this expense?')) return
    await api.delete(`/expenses/${id}`)
    toast.success('Expense deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        subtitle="Track business costs, categories, and receipts"
        actions={
          <Link to="/admin/expenses/create">
            <Button><Plus className="w-4 h-4" /> New Expense</Button>
          </Link>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3 whitespace-nowrap">Date</th>
                <th className="py-3 px-3">Category</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Notes</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Amount</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {expenses.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">No expenses recorded yet.</td></tr>
              ) : (
                expenses.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(ex.expense_date)}</td>
                    <td className="py-3.5 px-3 font-semibold text-slate-900 dark:text-white">{ex.category?.name || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 max-w-[180px] truncate">{ex.customer?.name || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 max-w-xs truncate">
                      {String(ex.notes || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || '—'}
                    </td>
                    <td className="py-3.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-rose-600 dark:text-rose-400">{formatMoney(ex.amount, ex.currency || defaultCurrency)}</td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <Link to={`/admin/expenses/${ex.id}/edit`} title="Edit expense" aria-label="Edit expense" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Pencil className="w-4 h-4" />
                        </Link>
                        <button type="button" title="Delete expense" aria-label="Delete expense" onClick={() => handleDelete(ex.id)} className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer">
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
