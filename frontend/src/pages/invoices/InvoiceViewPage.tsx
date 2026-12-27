import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Send, Pencil, CreditCard, Copy, FileDown, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { SendDocumentModal } from '../../components/SendDocumentModal'
import { DocumentAttachmentsPanel } from '../../components/DocumentAttachmentsPanel'
import { formatDate, formatMoney } from '../../utils/format'

export function InvoiceViewPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { user, defaultCurrency } = useAuth()
  const isSuperAdmin = user?.role === 'super admin'
  const [invoice, setInvoice] = useState<any>(null)
  const [sendOpen, setSendOpen] = useState(false)

  const load = () => {
    api.get(`/invoices/${id}`).then((res) => setInvoice(res.data.data))
  }

  useEffect(() => {
    load()
  }, [id])

  const handleClone = async () => {
    const res = await api.post(`/invoices/${id}/clone`)
    toast.success('Invoice cloned')
    navigate(`/admin/invoices/${res.data.data.id}/edit`)
  }

  const handleMarkSent = async () => {
    try {
      await api.post(`/invoices/${id}/status`, { status: 'SENT' })
      toast.success(invoice.payment_preview_url ? 'Invoice issued. No email sent.' : 'Marked as sent')
      load()
    } catch (err: any) {
      toast.error('Could not issue invoice', err.response?.data?.message || err.message)
    }
  }

  const handleDelete = async () => {
    const msg = invoice?.has_payment_history
      ? 'This invoice has payment or checkout history. Permanently delete this invoice and its linked payment/checkout records? This cannot be undone.'
      : 'Delete this invoice?'
    if (!confirm(msg)) return
    try {
      await api.delete(`/invoices/${id}`)
      toast.success('Invoice deleted')
      navigate('/admin/invoices')
    } catch (err: any) {
      toast.error('Deletion failed', err.response?.data?.message || err.message)
    }
  }

  if (!invoice) return <div className="p-8 text-center text-slate-400">Loading invoice...</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={invoice.invoice_number}
        subtitle={`${invoice.customer?.name || ''} · Invoice Date ${formatDate(invoice.invoice_date)}`}
        actions={
          <>
            <StatusBadge status={invoice.status} />
            <StatusBadge status={invoice.paid_status} />
            {invoice.payment_url && (
              <a
                className="inline-flex items-center px-3 py-1.5 rounded-xl bg-brand-soft text-brand-soft text-xs font-semibold hover:underline"
                href={invoice.payment_url}
              >
                Pay now with Paystack
              </a>
            )}
            {invoice.payment_paused && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/80 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Paystack paused
              </span>
            )}
            {['SENT','VIEWED','OVERDUE'].includes(invoice.status)&&invoice.due_amount > 0 && (
              <Link to={`/admin/payments/create?invoice_id=${invoice.id}`}>
                <Button variant="outline" size="sm">
                  <CreditCard className="w-4 h-4" /> Record Payment
                </Button>
              </Link>
            )}
            <Button variant="outline" size="sm" onClick={handleClone}>
              <Copy className="w-4 h-4" /> Clone
            </Button>
            {invoice.status === 'DRAFT' && (
              <Button variant={invoice.payment_preview_url ? 'primary' : 'outline'} size="sm" onClick={handleMarkSent}>
                {invoice.payment_preview_url ? 'Issue invoice' : 'Mark Sent'}
              </Button>
            )}
            <Button size="sm" onClick={() => setSendOpen(true)}>
              <Send className="w-4 h-4" /> Send Email
            </Button>
            <a href={`/invoices/pdf/${invoice.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm">
                <FileDown className="w-4 h-4" /> PDF
              </Button>
            </a>
            <Link to={`/admin/invoices/${invoice.id}/edit`}>
              <Button variant="outline" size="sm">
                <Pencil className="w-4 h-4" /> Edit
              </Button>
            </Link>
            <Button
              variant="danger"
              size="sm"
              onClick={handleDelete}
              disabled={!isSuperAdmin && invoice.has_payment_history}
              aria-label="Delete invoice"
              title={!isSuperAdmin && invoice.has_payment_history ? 'Payment or checkout history prevents deletion' : 'Delete invoice'}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </>
        }
      />

      {invoice.payment_preview_url && (
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/70 px-4 py-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          The Pay now button is a preview. Choose <strong className="text-slate-900 dark:text-white">Issue invoice</strong> to activate Paystack without sending an email.
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-8 overflow-hidden h-[58vh] sm:h-[68vh] lg:h-[75vh]">
          <iframe
            key={invoice.status}
            src={`/invoices/pdf/${invoice.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`}
            title={invoice.invoice_number}
            className="w-full h-full border-0"
          />
        </Card>

        <div className="lg:col-span-4 space-y-6">
          <Card className="p-5 sm:p-6 space-y-3 text-sm">
            <h3 className="font-bold text-slate-900 dark:text-white">Summary</h3>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Total</span>
              <span className="font-bold tabular-nums text-slate-900 dark:text-white">{formatMoney(invoice.total, invoice.currency || defaultCurrency)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Balance Due</span>
              <span className="font-bold tabular-nums text-rose-600 dark:text-rose-400">{formatMoney(invoice.due_amount, invoice.currency || defaultCurrency)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Template</span>
              <span className="text-slate-700 dark:text-slate-200">{invoice.template_name}</span>
            </div>
            {invoice.colab_project && (
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-400">Colab Project</span>
                <Link to={`/admin/colab/workspace/${invoice.colab_project.slug}`} className="text-brand font-semibold hover:underline truncate">
                  {invoice.colab_project.name}
                </Link>
              </div>
            )}
            {invoice.project && (
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-400">Attached Project</span>
                <a href={`/projects/pdf/${invoice.project.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`} target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline truncate">
                  {invoice.project.name}
                </a>
              </div>
            )}
          </Card>

          <DocumentAttachmentsPanel
            docType="invoices"
            documentId={invoice.id}
            colabProjectSlug={invoice.colab_project_slug}
            attachments={invoice.attachments || []}
            onChanged={load}
            compact
          />

          <Card className="p-5 sm:p-6 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Email History</h3>
            {(invoice.email_logs || []).length === 0 ? (
              <p className="text-xs text-slate-400">Not emailed yet.</p>
            ) : (
              <div className="space-y-2.5">
                {invoice.email_logs.map((log: any) => (
                  <div key={log.id} className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/85 dark:bg-slate-800/50 text-xs">
                    <div className="font-semibold text-slate-800 dark:text-slate-200 break-words">{log.subject}</div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 break-all">To: {log.to}</div>
                    <div className="text-slate-400 tabular-nums mt-0.5">{formatDate(log.created_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <SendDocumentModal
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        type="invoices"
        documentId={Number(id)}
        onSent={load}
      />
    </div>
  )
}
