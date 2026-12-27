import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, FileDown, Send, Trash2, Pencil } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader } from '../../components/ui/Primitives'
import { SendDocumentModal } from '../../components/SendDocumentModal'
import { formatDate, formatMoney } from '../../utils/format'

export function PaymentsPage() {
  const { user,defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const [payments, setPayments] = useState<any[]>([])
  const [reviews,setReviews]=useState<any[]>([])
  const [sendId, setSendId] = useState<number | null>(null)

  const load = () => {
    api.get('/payment-reviews').then(res=>setReviews(res.data.data))
    api.get('/payments').then((res) => setPayments(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const handleDelete = async (id: number) => {
    if (!confirm('Approve reversal of this payment? Linked invoice balance will be recalculated.')) return
    await api.delete(`/payments/${id}`)
    toast.success('Payment reversed')
    load()
  }

  return (
    <div className="space-y-6">
      {reviews.length>0&&(
        <Card className="p-4 sm:p-5 space-y-2 border-amber-200/90 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30">
          <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200">Payments needing review</h2>
          <div className="space-y-1">
            {reviews.map((item,index)=>(
              <p key={index} className="text-xs sm:text-sm text-amber-800 dark:text-amber-300 break-words">
                <span className="font-mono font-semibold">{item.reference}</span> · {item.reason}
              </p>
            ))}
          </div>
        </Card>
      )}
      <PageHeader
        title="Payments"
        subtitle="Track received payments and issue branded payment receipts"
        actions={
          <Link to="/admin/payments/create">
            <Button>
              <Plus className="w-4 h-4" /> Record Payment
            </Button>
          </Link>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3 whitespace-nowrap">Date</th>
                <th className="py-3 px-3 whitespace-nowrap">Payment #</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3 whitespace-nowrap">Invoice</th>
                <th className="py-3 px-3 whitespace-nowrap">Method</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Amount</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-400">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">{formatDate(p.payment_date)}</td>
                    <td className="py-3.5 px-3 font-semibold font-mono text-[13px] text-brand whitespace-nowrap">{p.payment_number}</td>
                    <td className="py-3.5 px-3 font-medium text-slate-900 dark:text-white max-w-[200px] truncate">{p.customer?.name || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 font-mono text-xs whitespace-nowrap">{p.invoice_number || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{p.payment_mode || '—'}</td>
                    <td className="py-3.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-emerald-600 dark:text-emerald-400">
                      {formatMoney(p.amount, p.currency || defaultCurrency)}
                    </td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button type="button" onClick={() => setSendId(p.id)} aria-label={`Email receipt ${p.payment_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors cursor-pointer" title="Email Receipt">
                          <Send className="w-4 h-4" />
                        </button>
                        <a href={`/payments/pdf/${p.unique_hash}`} target="_blank" rel="noreferrer" aria-label={`Download receipt PDF ${p.payment_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors" title="Receipt PDF">
                          <FileDown className="w-4 h-4" />
                        </a>
                        {user?.role==='billing'&&<button type="button" className="px-2 py-1 rounded-lg text-xs font-semibold text-brand hover:bg-brand-soft transition-colors cursor-pointer" onClick={async()=>{
                          const reason=prompt('Describe the refund, reversal or correction for the administrator')
                          if (reason?.trim()) {
                            await api.post(`/payment-reviews/${p.id}/refer`,{reason})
                            toast.success('Sent for review')
                            load()
                          }
                        }}>Refer to admin</button>}
                        {user?.role!=='billing'&&<>{!p.provider_reference&&<Link to={`/admin/payments/${p.id}/edit`} title="Edit payment" aria-label={`Edit ${p.payment_number}`} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors">
                          <Pencil className="w-4 h-4" />
                        </Link>}
                        <button type="button" title="Approve reversal" aria-label={`Reverse ${p.payment_number}`} onClick={() => handleDelete(p.id)} className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer">
                          <Trash2 className="w-4 h-4" />
                        </button></>}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <SendDocumentModal
        open={Boolean(sendId)}
        onClose={() => setSendId(null)}
        type="payments"
        documentId={sendId}
        onSent={load}
      />
    </div>
  )
}
