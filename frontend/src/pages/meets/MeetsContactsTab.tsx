import React, { useEffect, useState } from 'react'
import { AlertCircle, Building2, Check, Search, Sparkles, Users } from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomCapabilityStatus, ZoomContact } from '../../types'
import { Button, Card } from '../../components/ui/Primitives'

export function MeetsContactsTab({
  customers,
  contactCapability,
}: {
  customers: Customer[]
  contactCapability?: ZoomCapabilityStatus
}) {
  const toast = useToast()
  const [contacts, setContacts] = useState<ZoomContact[]>([])
  const [loading, setLoading] = useState(true)
  const [typeFilter, setTypeFilter] = useState<'all' | 'company' | 'external' | 'participant'>('all')
  const [search, setSearch] = useState('')
  const [unlinkedOnly, setUnlinkedOnly] = useState(false)
  const [savingId, setSavingId] = useState<number | null>(null)

  const loadContacts = async () => {
    setLoading(true)
    try {
      const res = await api.get('/zoom/contacts', {
        params: {
          type: typeFilter,
          search: search.trim() || undefined,
          unlinked_only: unlinkedOnly ? '1' : undefined,
        },
      })
      setContacts(res.data.data || [])
    } catch (err: any) {
      toast.error('Failed to load Zoom contacts', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void loadContacts(), 150)
    return () => clearTimeout(timer)
  }, [typeFilter, search, unlinkedOnly])

  const associateCustomer = async (contactId: number, customerId: number | null) => {
    setSavingId(contactId)
    try {
      await api.patch(`/zoom/contacts/${contactId}`, { customer_id: customerId })
      toast.success(customerId ? 'Contact linked to Workx client' : 'Client link removed')
      await loadContacts()
    } catch (err: any) {
      toast.error('Failed to link contact', err?.response?.data?.message || err.message)
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {contactCapability && !contactCapability.available && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Zoom Contacts directory scope unavailable:</strong> {contactCapability.reason || 'Grant Zoom contact read scopes to sync internal/external directory contacts.'} Meeting participants discovered from synced meetings still appear below.
          </div>
        </div>
      )}

      <Card className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Contacts' },
              { id: 'company', label: 'Internal' },
              { id: 'external', label: 'External' },
              { id: 'participant', label: 'Meeting Participants' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setTypeFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition ${
                typeFilter === f.id
                  ? 'bg-brand text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={unlinkedOnly}
              onChange={(e) => setUnlinkedOnly(e.target.checked)}
              className="w-3.5 h-3.5 rounded"
            />
            Unlinked only
          </label>
          <div className="relative min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search contacts..."
              className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-xs min-w-[680px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/35 text-left uppercase text-[10.5px] font-semibold text-slate-500">
                <th className="py-2.5 px-4 sm:px-3">Contact</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Company / Role</th>
                <th className="py-2.5 px-4 sm:px-3">Associated Workx Client</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && contacts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-slate-400">
                    Loading Zoom contacts...
                  </td>
                </tr>
              ) : contacts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-slate-400">
                    <Users className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                    No Zoom contacts found matching your filter.
                  </td>
                </tr>
              ) : (
                contacts.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/75 dark:hover:bg-slate-800/35 transition-colors"
                  >
                    <td className="py-3 px-4 sm:px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {c.display_name}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">{c.email || '—'}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize border ${
                          c.contact_type === 'company'
                            ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
                            : c.contact_type === 'external'
                            ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800'
                            : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {c.contact_type === 'company' ? 'Internal' : c.contact_type}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {[c.company_name, c.department, c.job_title].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-3 px-4 sm:px-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          disabled={savingId === c.id}
                          value={c.customer_id ? String(c.customer_id) : ''}
                          onChange={(e) =>
                            associateCustomer(c.id, e.target.value ? Number(e.target.value) : null)
                          }
                          className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="">Not associated</option>
                          {customers.map((cust) => (
                            <option key={cust.id} value={String(cust.id)}>
                              {cust.name}
                            </option>
                          ))}
                        </select>

                        {!c.customer_id && c.suggested_customer && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={savingId === c.id}
                            onClick={() => associateCustomer(c.id, c.suggested_customer!.id)}
                            title={c.suggestion_reason || 'Suggested client match'}
                          >
                            <Sparkles className="w-3 h-3 text-brand" />
                            <span>Link {c.suggested_customer.name}</span>
                            <Check className="w-3 h-3 text-emerald-500" />
                          </Button>
                        )}
                        {c.customer && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                            <Building2 className="w-3 h-3" /> Linked
                          </span>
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
    </div>
  )
}
