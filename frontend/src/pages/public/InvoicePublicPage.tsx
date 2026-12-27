import React, { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import axios from 'axios'
import { Download } from 'lucide-react'
import { formatMoney } from '../../utils/format'

export function InvoicePublicPage({
  docType = 'invoice',
}: {
  docType?: 'invoice' | 'estimate' | 'payment'
}) {
  const { hash } = useParams()
  const [doc, setDoc] = useState<any>(null)
  const [error, setError] = useState('')

  const plural = docType === 'invoice' ? 'invoices' : docType === 'estimate' ? 'estimates' : 'payments'

  useEffect(() => {
    axios
      .get(`/customer/${plural}/${hash}`)
      .then((res) => setDoc(res.data.data))
      .catch(() => setError(`This ${docType} link is invalid or has expired.`))
  }, [hash, plural, docType])

  if (error) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-app-canvas p-4">
        <div className="surface-card rounded-2xl p-6 sm:p-8 text-center max-w-md w-full border border-slate-200/85">
          <h1 className="text-lg font-bold text-slate-900 capitalize">{docType} Unavailable</h1>
          <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">{error}</p>
        </div>
      </div>
    )
  }

  if (!doc) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-app-canvas text-sm text-slate-500">
        Loading {docType}...
      </div>
    )
  }

  const styling = doc.styling || {}
  const preset: string = styling.public_link_template || 'crater_classic'
  const accent: string = styling.public_link_accent_color || '#5851D8'
  const bgColor: string = styling.public_link_bg_color || '#f8fafc'
  const showLogo = styling.public_link_show_logo !== 'NO'
  const showNotes = styling.public_link_show_notes !== 'NO'
  const showFooter = styling.public_link_show_footer !== 'NO'
  const footerText = styling.public_link_footer_text || 'Hookitup Solutions'
  const footerUrl = styling.public_link_footer_url

  const docNumber = doc.invoice_number || doc.estimate_number || doc.payment_number || ''
  const pdfDownloadUrl = `/customer/${plural}/view/${hash}?pdf=1`
  const itemDiscount = (doc.items || []).reduce(
    (sum: number, item: any) => sum + Number(item.discount_val ?? 0),
    0
  )
  const discountAmount = itemDiscount + Number(doc.discount_val ?? 0)
  const statusLabel = docType === 'invoice' ? doc.paid_status : docType === 'estimate' ? doc.status : 'PAID'
  const totalAmount = docType === 'payment' ? doc.amount : doc.total
  const infoTitle =
    docType === 'invoice'
      ? 'Invoice Information'
      : docType === 'estimate'
      ? 'Estimate Information'
      : 'Payment Information'

  const statusBadgeClass =
    statusLabel === 'PAID' || statusLabel === 'ACCEPTED' || statusLabel === 'COMPLETED'
      ? 'bg-emerald-100 text-emerald-800'
      : statusLabel === 'PARTIALLY_PAID'
      ? 'bg-amber-100 text-amber-800'
      : 'bg-rose-100 text-rose-800'

  const infoCard = (
    <div
      className={`bg-white overflow-hidden mt-6 ${
        preset === 'modern_card'
          ? 'rounded-2xl shadow-xl border border-slate-200/80'
          : 'rounded-lg shadow'
      }`}
    >
      <div className="px-4 py-5 sm:px-6 flex items-center justify-between">
        <h3 className="text-lg leading-6 font-medium text-gray-900">{infoTitle}</h3>
        {showLogo && doc.company?.logo_url && (
          <img src={doc.company.logo_url} alt={doc.company.name} className="h-8 w-auto" />
        )}
      </div>
      <div className="border-t border-gray-200 px-4 py-5 sm:p-0">
        <dl className="sm:divide-y sm:divide-gray-200">
          <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
            <dt className="text-sm font-medium text-gray-500">From</dt>
            <dd className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2">
              {doc.company?.name}
            </dd>
          </div>
          <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
            <dt className="text-sm font-medium text-gray-500">To</dt>
            <dd className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2">
              {doc.customer?.name}
            </dd>
          </div>
          <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
            <dt className="text-sm font-medium text-gray-500">
              {docType === 'invoice' ? 'Paid status' : 'Status'}
            </dt>
            <dd className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2">
              <span
                className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${statusBadgeClass}`}
              >
                {statusLabel}
              </span>
            </dd>
          </div>
          {docType==='invoice'&&(
            <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
              <dt className="text-sm font-medium text-gray-500">Balance due</dt>
              <dd className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2 space-y-2.5">
                <div className="font-bold tabular-nums text-base">{formatMoney(doc.due_amount,doc.currency)}</div>
                {doc.payment_url && (
                  <div>
                    <a
                      className="inline-flex items-center justify-center px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90"
                      style={{ backgroundColor: accent }}
                      href={doc.payment_url}
                    >
                      Pay now with Paystack
                    </a>
                  </div>
                )}
                {doc.payment_paused && <div className="text-xs text-slate-600">Online payments via Paystack are paused.</div>}
                {Object.keys(doc.banking_snapshot||{}).length>0&&(
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 space-y-1 text-xs">
                    {Object.entries(doc.banking_snapshot||{}).map(([k,v])=>
                      <div key={k} className="flex flex-wrap justify-between gap-2">
                        <strong className="text-slate-600">{doc.bank_labels?.[k]||k}</strong>
                        <span className="font-mono text-slate-900 break-all">{String(v)}</span>
                      </div>)}
                  </div>
                )}
              </dd>
            </div>
          )}
          {discountAmount > 0 && (
            <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
              <dt className="text-sm font-medium text-gray-500">
                Discount{' '}
                {itemDiscount === 0 && doc.discount_type === 'percentage' && doc.discount > 0
                  ? `(${doc.discount}%)`
                  : ''}
              </dt>
              <dd className="mt-1 text-sm tabular-nums text-gray-900 sm:mt-0 sm:col-span-2">
                {formatMoney(-discountAmount, doc.currency)}
              </dd>
            </div>
          )}
          <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
            <dt className="text-sm font-medium text-gray-500">
              {docType === 'payment' ? 'Amount' : 'Total'}
            </dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-gray-900 sm:mt-0 sm:col-span-2">
              {formatMoney(totalAmount, doc.currency)}
            </dd>
          </div>
          {showNotes && doc.formatted_notes && (
            <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
              <dt className="text-sm font-medium text-gray-500">Notes</dt>
              <dd
                className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2 rich-notes"
                dangerouslySetInnerHTML={{ __html: doc.formatted_notes }}
              />
            </div>
          )}
          {Array.isArray(doc.attachments) && doc.attachments.length > 0 && (
            <div className="py-4 sm:py-5 sm:grid sm:grid-cols-3 sm:gap-4 sm:px-6">
              <dt className="text-sm font-medium text-gray-500">Attached Files</dt>
              <dd className="mt-1 text-sm text-gray-900 sm:mt-0 sm:col-span-2 space-y-1.5">
                {doc.attachments.map((att: any) => (
                  <div key={att.id} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{att.title}</span>
                    <a
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold hover:underline shrink-0"
                      style={{ color: accent }}
                    >
                      View / Download
                    </a>
                  </div>
                ))}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  )

  return (
    <div
      className="min-h-dvh overflow-y-auto"
      style={{
        backgroundColor: bgColor,
        backgroundImage: 'radial-gradient(circle, rgba(15, 23, 42, 0.055) 1px, transparent 1px)',
        backgroundSize: '22px 22px',
      }}
    >
      {preset === 'branded_hero' ? (
        <div className="py-8 px-4 text-white" style={{ backgroundColor: accent }}>
          <div className="max-w-xl mx-auto flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {showLogo && doc.company?.logo_url && (
                <img
                  src={doc.company.logo_url}
                  alt={doc.company.name}
                  className="h-10 w-auto bg-white rounded-lg p-1"
                />
              )}
              <div>
                <div className="text-xs uppercase tracking-wider opacity-80">{doc.company?.name}</div>
                <h1 className="text-2xl font-bold">{docNumber}</h1>
              </div>
            </div>
            <a
              href={pdfDownloadUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-slate-900 text-sm font-semibold shadow-sm hover:bg-slate-50"
            >
              <Download className="w-4 h-4" /> Download PDF
            </a>
          </div>
        </div>
      ) : (
        <div className="h-5" style={{ backgroundColor: accent }} />
      )}

      <div className="relative p-6 pb-28 px-4 md:px-6 w-full md:max-w-xl mx-auto">
        {preset !== 'branded_hero' && (
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <h1 className="text-2xl font-bold text-gray-900">{docNumber}</h1>
            <a href={pdfDownloadUrl} target="_blank" rel="noreferrer" className="block w-full md:w-auto">
              <button
                type="button"
                className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md border text-sm font-medium bg-white hover:bg-gray-50 transition cursor-pointer"
                style={{ borderColor: accent, color: accent }}
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
            </a>
          </div>
        )}

        {infoCard}

        {showFooter && (
          <footer className="flex items-center justify-center gap-2 mt-6 text-sm text-gray-600">
            <span>Powered by</span>
            <a
              href={footerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 font-semibold hover:underline"
              style={{ color: accent }}
            >
              {footerText.toLowerCase().includes('hookitup') ? (
                <img src="/assets/img/PDF/logo.png" alt={footerText} className="h-12 w-auto" />
              ) : (
                footerText
              )}
            </a>
          </footer>
        )}
      </div>
    </div>
  )
}
