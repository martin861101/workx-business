import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Send, Pencil, FileDown, ArrowRightLeft, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { SendDocumentModal } from '../../components/SendDocumentModal'
import { DocumentAttachmentsPanel } from '../../components/DocumentAttachmentsPanel'
import { formatDate, formatMoney } from '../../utils/format'

export function EstimateViewPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency } = useAuth()
  const [estimate, setEstimate] = useState<any>(null)
  const [sendOpen, setSendOpen] = useState(false)

  const load = () => {
    api.get(`/estimates/${id}`).then((res) => setEstimate(res.data.data))
  }

  useEffect(() => {
    load()
  }, [id])

  const handleConvert = async () => {
    const res = await api.post(`/estimates/${id}/convert-to-invoice`)
    toast.success('Converted to invoice!')
    navigate(`/admin/invoices/${res.data.data.id}/view`)
  }

  const handleDelete = async () => {
    if (!confirm('Delete this estimate?')) return
    await api.delete(`/estimates/${id}`)
    toast.success('Estimate deleted')
    navigate('/admin/estimates')
  }

  if (!estimate) return <div className="p-8 text-center text-slate-400">Loading estimate...</div>

  const pdfParams = new URLSearchParams({ company: localStorage.getItem('cashtrack_company_id') || '' })
  if (estimate.updated_at) pdfParams.set('v', estimate.updated_at)
  const pdfUrl = `/estimates/pdf/${estimate.unique_hash}?${pdfParams}`

  return (
    <div className="space-y-6">
      <PageHeader
        title={estimate.estimate_number}
        subtitle={`${estimate.customer?.name || ''} · ${formatDate(estimate.estimate_date)}`}
        actions={
          <>
            <StatusBadge status={estimate.status} />
            <Button variant="outline" size="sm" onClick={handleConvert}>
              <ArrowRightLeft className="w-4 h-4" />
              {estimate.has_options && estimate.selected_option
                ? `Convert (${estimate.selected_option.replace('_', ' ')}) to Invoice`
                : 'Convert to Invoice'}
            </Button>
            <Button size="sm" onClick={() => setSendOpen(true)}>
              <Send className="w-4 h-4" /> Send Email
            </Button>
            <a href={pdfUrl} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm">
                <FileDown className="w-4 h-4" /> PDF
              </Button>
            </a>
            <Link to={`/admin/estimates/${estimate.id}/edit`}>
              <Button variant="outline" size="sm">
                <Pencil className="w-4 h-4" /> Edit
              </Button>
            </Link>
            <Button variant="danger" size="sm" onClick={handleDelete}>
              <Trash2 className="w-4 h-4" />
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-8 overflow-hidden h-[58vh] sm:h-[68vh] lg:h-[75vh]">
          <iframe
            src={pdfUrl}
            title={estimate.estimate_number}
            className="w-full h-full border-0"
          />
        </Card>

        <div className="lg:col-span-4 space-y-6">
          <Card className="p-5 sm:p-6 space-y-3 text-sm">
            <h3 className="font-bold text-slate-900 dark:text-white">Estimate Summary</h3>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 dark:text-slate-400">Total</span>
              <span className="font-bold tabular-nums text-slate-900 dark:text-white">{formatMoney(estimate.total, estimate.currency || defaultCurrency)}</span>
            </div>
            {estimate.colab_project && (
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Colab Project</span>
                <Link to={`/admin/colab/workspace/${estimate.colab_project.slug}`} className="text-brand font-semibold hover:underline truncate">
                  {estimate.colab_project.name}
                </Link>
              </div>
            )}
            {estimate.project && (
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Attached Project</span>
                <a href={`/projects/pdf/${estimate.project.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`} target="_blank" rel="noreferrer" className="text-brand font-semibold hover:underline truncate">
                  {estimate.project.name}
                </a>
              </div>
            )}
            {estimate.has_options && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">Dual Options</div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300 truncate">{estimate.option1_title}</span>
                  <span className="font-semibold tabular-nums shrink-0">{formatMoney(estimate.option1Total, estimate.currency || defaultCurrency)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300 truncate">{estimate.option2_title}</span>
                  <span className="font-semibold tabular-nums shrink-0">{formatMoney(estimate.option2Total, estimate.currency || defaultCurrency)}</span>
                </div>
                {estimate.selected_option && (
                  <div className="text-emerald-600 dark:text-emerald-400 font-bold pt-1">
                    Client Selected: {estimate.selected_option.replace('_', ' ')}
                  </div>
                )}
              </div>
            )}
          </Card>

          <DocumentAttachmentsPanel
            docType="estimates"
            documentId={estimate.id}
            colabProjectSlug={estimate.colab_project_slug}
            attachments={estimate.attachments || []}
            onChanged={load}
            compact
          />
        </div>
      </div>

      <SendDocumentModal
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        type="estimates"
        documentId={Number(id)}
        onSent={load}
      />
    </div>
  )
}
