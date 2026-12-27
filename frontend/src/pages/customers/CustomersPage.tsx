import React, { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Search, Trash2, Eye, Pencil } from 'lucide-react'
import { api } from '../../api/client'
import { Customer } from '../../types'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader } from '../../components/ui/Primitives'
import { formatMoney } from '../../utils/format'

export function CustomersPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [customers, setCustomers] = useState<Customer[]>([])
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const [loading, setLoading] = useState(true)

  const load = () => {
    setLoading(true)
    api
      .get('/customers', { params: { search } })
      .then((res) => setCustomers(res.data.data || []))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const handleBulkDelete = async () => {
    if (selected.length === 0 || !confirm(`Delete ${selected.length} selected customer(s)?`)) return
    await api.post('/customers/delete', { ids: selected })
    setSelected([])
    toast.success('Customers deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        subtitle="Manage clients, contacts, additional recipients, and portal access"
        actions={
          <>
            {selected.length > 0 && (
              <Button variant="danger" size="sm" onClick={handleBulkDelete}>
                <Trash2 className="w-4 h-4" /> Delete ({selected.length})
              </Button>
            )}
            <Link to="/admin/customers/create">
              <Button>
                <Plus className="w-4 h-4" /> New Customer
              </Button>
            </Link>
          </>
        }
      />

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="Search customers..."
              className="w-full min-h-[38px] pl-9 pr-3 py-2 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-slate-50/80 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
            />
          </div>
          <Button variant="outline" size="sm" onClick={load}>
            Filter
          </Button>
        </div>

        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all customers"
                    checked={customers.length > 0 && selected.length === customers.length}
                    onChange={(e) =>
                      setSelected(e.target.checked ? customers.map((c) => c.id) : [])
                    }
                  />
                </th>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3">Contact</th>
                <th className="py-3 px-3">Email</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Amount Due</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-400">
                    Loading customers...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-400">
                    No customers found.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150"
                  >
                    <td className="py-3.5 px-4 sm:px-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${c.name}`}
                        checked={selected.includes(c.id)}
                        onChange={(e) =>
                          setSelected((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)
                          )
                        }
                      />
                    </td>
                    <td
                      onClick={() => navigate(`/admin/customers/${c.id}/view`)}
                      className="py-3.5 px-3 font-semibold text-slate-900 dark:text-white cursor-pointer hover:text-brand transition-colors max-w-[220px] truncate"
                    >
                      {c.name}
                    </td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 max-w-[160px] truncate">{c.contact_name || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 max-w-[220px] truncate">{c.email || '—'}</td>
                    <td className="py-3.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                      {formatMoney(c.due_amount || 0, defaultCurrency)}
                    </td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <Link
                          to={`/admin/customers/${c.id}/view`}
                          title="View customer"
                          aria-label={`View ${c.name}`}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                        >
                          <Eye className="w-4 h-4" />
                        </Link>
                        <Link
                          to={`/admin/customers/${c.id}/edit`}
                          title="Edit customer"
                          aria-label={`Edit ${c.name}`}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                        >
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
