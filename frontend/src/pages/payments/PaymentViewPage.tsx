import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Send, FileDown, Pencil } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { Button, Card, PageHeader } from '../../components/ui/Primitives'
import { SendDocumentModal } from '../../components/SendDocumentModal'
import { formatDate, formatMoney } from '../../utils/format'

export function PaymentViewPage() {
  const { id } = useParams()
  const { user,defaultCurrency } = useAuth()
  const [payment, setPayment] = useState<any>(null)
  const [sendOpen, setSendOpen] = useState(false)

  const load = () => {
    api.get(`/payments/${id}`).then((res) => setPayment(res.data.data))
  }

  useEffect(() => {
    load()
  }, [id])

  if (!payment) return <div className="p-8 text-center text-slate-400">Loading payment...</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={payment.payment_number}
        subtitle={`${payment.customer?.name || ''} · ${formatDate(payment.payment_date)}`}
        actions={
          <>
            <Button size="sm" onClick={() => setSendOpen(true)}><Send className="w-4 h-4" /> Email Receipt</Button>
            <a href={`/payments/pdf/${payment.unique_hash}`} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm"><FileDown className="w-4 h-4" /> PDF</Button>
            </a>
            {user?.role!=='billing'&&!payment.provider_reference&&<Link to={`/admin/payments/${payment.id}/edit`}>
              <Button variant="outline" size="sm"><Pencil className="w-4 h-4" /> Edit</Button>
            </Link>}
          </>
        }
      />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-8 overflow-hidden h-[58vh] sm:h-[68vh] lg:h-[75vh]">
          <iframe src={`/payments/pdf/${payment.unique_hash}`} title={payment.payment_number} className="w-full h-full border-0" />
        </Card>
        <Card className="lg:col-span-4 p-5 sm:p-6 space-y-3 text-sm h-fit">
          <h3 className="font-bold text-slate-900 dark:text-white">Payment Details</h3>
          <div className="flex justify-between gap-3"><span className="text-slate-500 dark:text-slate-400">Amount</span><span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatMoney(payment.amount, payment.currency || defaultCurrency)}</span></div>
          <div className="flex justify-between gap-3"><span className="text-slate-500 dark:text-slate-400">Method</span><span className="text-slate-700 dark:text-slate-200">{payment.payment_mode || '—'}</span></div>
          <div className="flex justify-between gap-3"><span className="text-slate-500 dark:text-slate-400">Invoice</span><span className="font-mono text-xs text-slate-700 dark:text-slate-200">{payment.invoice_number || '—'}</span></div>
        </Card>
      </div>
      <SendDocumentModal open={sendOpen} onClose={() => setSendOpen(false)} type="payments" documentId={Number(id)} onSent={load} />
    </div>
  )
}
