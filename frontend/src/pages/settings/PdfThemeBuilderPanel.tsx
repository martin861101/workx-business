import React, { useEffect, useState } from 'react'
import {
  FileText,
  FileCheck,
  CreditCard,
  Palette,
  Type,
  SlidersHorizontal,
  Plus,
  Trash2,
  RotateCcw,
  FileDown,
  Save,
  Loader2,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, Select, Textarea } from '../../components/ui/Primitives'

type PdfDocKind = 'invoice' | 'estimate' | 'payment'
type PdfFooterStyle = 'simple' | 'branded_dark'
type PdfCustomFieldSection = 'company' | 'details' | 'footer_info'
type BuilderSection = 'colors' | 'text' | 'fields'

interface PdfCustomField {
  id: string
  label: string
  value: string
  section: PdfCustomFieldSection
  docs: PdfDocKind[]
}

interface PdfThemeColors {
  ink: string
  muted: string
  accent: string
  strip: string
  rule: string
  panel: string
  highlight: string
  tableHead: string
}

interface PdfThemeConfig {
  colors: PdfThemeColors
  header_kicker: string
  footer_style: PdfFooterStyle
  footer_text: string
  footer_heading: string
  footer_thanks: string
  footer_tagline: string
  shared_fields: {
    show_logo: boolean
    show_header_kicker: boolean
    show_document_number_badge: boolean
    show_brand_strip: boolean
    show_company_address: boolean
    show_footer: boolean
    show_footer_legal_links: boolean
  }
  invoice: {
    title: string
    from_label: string
    bill_to_label: string
    ship_to_label: string
    details_label: string
    number_label: string
    date_label: string
    due_date_label: string
    status_label: string
    reference_label: string
    bank_label: string
    bank_ref_label: string
    notes_label: string
    default_notes: string
    fields: {
      show_due_date: boolean
      show_status: boolean
      show_reference_number: boolean
      show_shipping_address: boolean
      show_customer_ids: boolean
      show_customer_attention: boolean
      show_item_numbers: boolean
      show_item_descriptions: boolean
      show_paid_and_balance: boolean
      show_project_card: boolean
      show_attachments_card: boolean
      show_paystack_card: boolean
      show_bank_details: boolean
      show_notes: boolean
      show_document_custom_fields: boolean
    }
  }
  estimate: {
    title: string
    from_label: string
    to_label: string
    details_label: string
    number_label: string
    date_label: string
    expiry_date_label: string
    status_label: string
    reference_label: string
    notes_label: string
    default_notes: string
    fields: {
      show_expiry_date: boolean
      show_status: boolean
      show_reference_number: boolean
      show_item_numbers: boolean
      show_item_descriptions: boolean
      show_project_card: boolean
      show_attachments_card: boolean
      show_notes: boolean
      show_document_custom_fields: boolean
    }
  }
  payment: {
    title: string
    received_by_label: string
    received_from_label: string
    amount_banner_label: string
    number_label: string
    date_label: string
    method_label: string
    invoice_number_label: string
    notes_label: string
    fields: {
      show_received_by: boolean
      show_received_from: boolean
      show_amount_banner: boolean
      show_payment_method: boolean
      show_invoice_number: boolean
      show_notes: boolean
    }
  }
  custom_fields: PdfCustomField[]
}

interface ColorPreset {
  id: string
  name: string
  description: string
  colors: PdfThemeColors
}

const COLOR_FIELDS: Array<{ key: keyof PdfThemeColors; label: string; hint: string }> = [
  { key: 'ink', label: 'Primary Ink & Headings', hint: 'Main text, titles & dark footer' },
  { key: 'accent', label: 'Accent & Labels', hint: 'Section eyebrows, badges & links' },
  { key: 'strip', label: 'Top Accent Strip', hint: 'Header divider bar' },
  { key: 'tableHead', label: 'Table Header Fill', hint: 'Items table header background' },
  { key: 'muted', label: 'Secondary / Muted Text', hint: 'Labels, captions & metadata keys' },
  { key: 'panel', label: 'Panel & Row Fill', hint: 'Info cards, header & striped rows' },
  { key: 'highlight', label: 'Highlight Box Fill', hint: 'Details box & amount banner' },
  { key: 'rule', label: 'Borders & Lines', hint: 'Card outlines & table dividers' },
]

function ColorControl({
  label,
  hint,
  value,
  onChange,
}: {
  label: string
  hint: string
  value: string
  onChange: (next: string) => void
}) {
  const pickerVal = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#1677FF'
  return (
    <div className="space-y-1">
      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={pickerVal}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-9 w-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={7}
          className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
        />
      </div>
      <div className="text-[11px] text-slate-400 dark:text-slate-500">{hint}</div>
    </div>
  )
}

function FieldToggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 rounded shrink-0"
      />
      <span className="leading-snug">{label}</span>
    </label>
  )
}

export function PdfThemeBuilderPanel() {
  const { currentCompany, refreshBootstrap } = useAuth()
  const toast = useToast()

  const [config, setConfig] = useState<PdfThemeConfig | null>(null)
  const [defaults, setDefaults] = useState<PdfThemeConfig | null>(null)
  const [presets, setPresets] = useState<ColorPreset[]>([])
  const [docType, setDocType] = useState<PdfDocKind>('invoice')
  const [section, setSection] = useState<BuilderSection>('colors')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [downloadingPdf, setDownloadingPdf] = useState(false)

  const [previewHtml, setPreviewHtml] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewAttempt, setPreviewAttempt] = useState(0)

  useEffect(() => {
    if (!currentCompany) return
    setLoading(true)
    api
      .get('/company/pdf-theme')
      .then((res) => {
        setConfig(res.data.config)
        setDefaults(res.data.defaults)
        setPresets(res.data.presets || [])
      })
      .catch(() => {
        toast.error('Failed to load PDF theme settings')
      })
      .finally(() => setLoading(false))
  }, [currentCompany?.id])

  useEffect(() => {
    if (!config || !currentCompany) return
    const controller = new AbortController()
    setPreviewLoading(true)
    setPreviewFailed(false)
    const timer = setTimeout(() => {
      api
        .post(
          '/company/pdf-theme/preview',
          { doc_type: docType, config },
          { signal: controller.signal }
        )
        .then(({ data }) => {
          if (controller.signal.aborted) return
          if (typeof data?.html === 'string' && data.html.trim()) {
            setPreviewHtml(data.html)
          } else {
            setPreviewFailed(true)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setPreviewFailed(true)
        })
        .finally(() => {
          if (!controller.signal.aborted) setPreviewLoading(false)
        })
    }, 220)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [config, docType, currentCompany?.id, previewAttempt])

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!config) return
    setSaving(true)
    try {
      const res = await api.put('/company/pdf-theme', { config })
      setConfig(res.data.config)
      await refreshBootstrap()
      toast.success('PDF theme saved', `Applied to ${currentCompany?.name || 'company'} PDFs`)
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    if (!defaults) return
    if (!confirm(`Reset ${currentCompany?.name || 'company'} PDF theme to default colors, labels, and fields?`)) return
    setConfig(JSON.parse(JSON.stringify(defaults)))
    toast.success('Reset to defaults', 'Click Save PDF Theme to persist.')
  }

  const handleDownloadSamplePdf = async () => {
    if (!config) return
    setDownloadingPdf(true)
    try {
      const res = await api.post(
        '/company/pdf-theme/preview-pdf',
        { doc_type: docType, config },
        { responseType: 'blob' }
      )
      const blob = new Blob([res.data], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener,noreferrer')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (err: any) {
      toast.error('Could not generate sample PDF', err?.response?.data?.message || err.message)
    } finally {
      setDownloadingPdf(false)
    }
  }

  const addCustomField = () => {
    if (!config) return
    const next: PdfCustomField = {
      id: `cf_${Date.now().toString(36)}`,
      label: 'VAT Number',
      value: '',
      section: 'company',
      docs: [docType],
    }
    setConfig({ ...config, custom_fields: [...config.custom_fields, next] })
  }

  const updateCustomField = (id: string, patch: Partial<PdfCustomField>) => {
    if (!config) return
    setConfig({
      ...config,
      custom_fields: config.custom_fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    })
  }

  const removeCustomField = (id: string) => {
    if (!config) return
    setConfig({
      ...config,
      custom_fields: config.custom_fields.filter((f) => f.id !== id),
    })
  }

  const toggleCustomFieldDoc = (field: PdfCustomField, targetDoc: PdfDocKind) => {
    const exists = field.docs.includes(targetDoc)
    const nextDocs = exists
      ? field.docs.filter((d) => d !== targetDoc)
      : [...field.docs, targetDoc]
    if (!nextDocs.length) return
    updateCustomField(field.id, { docs: nextDocs })
  }

  if (loading || !config) {
    return (
      <Card className="p-8 text-center text-sm text-slate-400">
        Loading PDF theme builder...
      </Card>
    )
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <Card className="p-5 sm:p-6 space-y-5">
        {/* Header & Primary Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold">
              PDF Theme Builder ({currentCompany?.name})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
              Customize colors, headings, labels, visible sections, and extra fields for Invoice, Estimate, and Payment PDFs while keeping the document layout structure consistent.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleReset}>
              <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloadingPdf}
              onClick={handleDownloadSamplePdf}
            >
              {downloadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              Sample PDF
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {saving ? 'Saving...' : 'Save PDF Theme'}
            </Button>
          </div>
        </div>

        {/* Document Type Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5 pt-3">
            {([
              { id: 'invoice', label: 'Invoice PDF', icon: FileText },
              { id: 'estimate', label: 'Estimate PDF', icon: FileCheck },
              { id: 'payment', label: 'Payment Receipt PDF', icon: CreditCard },
            ] as Array<{ id: PdfDocKind; label: string; icon: any }>).map((d) => {
              const Icon = d.icon
              const active = docType === d.id
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDocType(d.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-brand text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {d.label}
                </button>
              )
            })}
          </div>

          {/* Section Sub-tabs */}
          <div className="flex items-center gap-1.5 pt-3">
            {([
              { id: 'colors', label: 'Colors', icon: Palette },
              { id: 'text', label: 'Text & Labels', icon: Type },
              { id: 'fields', label: 'Fields', icon: SlidersHorizontal },
            ] as Array<{ id: BuilderSection; label: string; icon: any }>).map((s) => {
              const Icon = s.icon
              const active = section === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSection(s.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                    active
                      ? 'border-brand bg-brand-soft text-brand-soft'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {s.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Two-Column Builder + Live Preview */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: Controls */}
          <div className="xl:col-span-6 space-y-5 min-w-0">
            {section === 'colors' && (
              <div className="space-y-5">
                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Quick Color Presets
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {defaults && (
                      <button
                        type="button"
                        onClick={() => setConfig({ ...config, colors: { ...defaults.colors } })}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-brand text-left transition cursor-pointer bg-white/70 dark:bg-slate-900/50"
                      >
                        <div className="flex items-center gap-1.5 mb-1.5">
                          {[defaults.colors.ink, defaults.colors.accent, defaults.colors.strip].map((c, i) => (
                            <span key={i} className="w-3.5 h-3.5 rounded-full border border-black/15" style={{ backgroundColor: c }} />
                          ))}
                        </div>
                        <div className="text-xs font-bold">Company Default</div>
                        <div className="text-[11px] text-slate-500 truncate">Built-in palette</div>
                      </button>
                    )}
                    {presets.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setConfig({ ...config, colors: { ...p.colors } })}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-brand text-left transition cursor-pointer bg-white/70 dark:bg-slate-900/50"
                      >
                        <div className="flex items-center gap-1.5 mb-1.5">
                          {[p.colors.ink, p.colors.accent, p.colors.strip].map((c, i) => (
                            <span key={i} className="w-3.5 h-3.5 rounded-full border border-black/15" style={{ backgroundColor: c }} />
                          ))}
                        </div>
                        <div className="text-xs font-bold">{p.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{p.description}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {COLOR_FIELDS.map((cf) => (
                    <ColorControl
                      key={cf.key}
                      label={cf.label}
                      hint={cf.hint}
                      value={config.colors[cf.key]}
                      onChange={(next) =>
                        setConfig({
                          ...config,
                          colors: { ...config.colors, [cf.key]: next },
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            )}

            {section === 'text' && (
              <div className="space-y-5">
                {/* Shared Header & Footer */}
                <div className="space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Header &amp; Footer Text (All PDFs)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <Input
                      label="Header Eyebrow / Kicker"
                      value={config.header_kicker}
                      onChange={(e) => setConfig({ ...config, header_kicker: e.target.value })}
                    />
                    <Select
                      label="Footer Style"
                      value={config.footer_style}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          footer_style: e.target.value as PdfFooterStyle,
                        })
                      }
                    >
                      <option value="simple">Simple Single-Line Footer</option>
                      <option value="branded_dark">Branded Dark Two-Column Footer</option>
                    </Select>
                  </div>

                  {config.footer_style === 'simple' ? (
                    <Input
                      label="Footer Line Text (supports {COMPANY_NAME})"
                      value={config.footer_text}
                      onChange={(e) => setConfig({ ...config, footer_text: e.target.value })}
                    />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      <Input
                        label="Footer Brand Heading"
                        value={config.footer_heading}
                        onChange={(e) => setConfig({ ...config, footer_heading: e.target.value })}
                      />
                      <Input
                        label="Footer Thanks Headline"
                        value={config.footer_thanks}
                        onChange={(e) => setConfig({ ...config, footer_thanks: e.target.value })}
                      />
                      <Input
                        label="Footer Tagline"
                        value={config.footer_tagline}
                        onChange={(e) => setConfig({ ...config, footer_tagline: e.target.value })}
                      />
                    </div>
                  )}
                </div>

                {/* Per-Document Text & Labels */}
                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 capitalize">
                    {docType} Document Headings &amp; Labels
                  </div>

                  {docType === 'invoice' && (
                    <div className="space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <Input
                          label="Document Title"
                          value={config.invoice.title}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, title: e.target.value } })
                          }
                        />
                        <Input
                          label="Details Box Heading"
                          value={config.invoice.details_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, details_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Company Column Label"
                          value={config.invoice.from_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, from_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Customer Column Label"
                          value={config.invoice.bill_to_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, bill_to_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Shipping Section Label"
                          value={config.invoice.ship_to_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, ship_to_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Invoice Number Label"
                          value={config.invoice.number_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, number_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Date Label"
                          value={config.invoice.date_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, date_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Due Date Label"
                          value={config.invoice.due_date_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, due_date_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Status Label"
                          value={config.invoice.status_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, status_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Reference # Label"
                          value={config.invoice.reference_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, reference_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Banking Card Heading"
                          value={config.invoice.bank_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, bank_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Payment Reference Label"
                          value={config.invoice.bank_ref_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, bank_ref_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Notes Heading"
                          value={config.invoice.notes_label}
                          onChange={(e) =>
                            setConfig({ ...config, invoice: { ...config.invoice, notes_label: e.target.value } })
                          }
                        />
                      </div>
                      <Textarea
                        label="Default Invoice Notes (used when an invoice has no custom notes)"
                        rows={3}
                        value={config.invoice.default_notes}
                        onChange={(e) =>
                          setConfig({ ...config, invoice: { ...config.invoice, default_notes: e.target.value } })
                        }
                      />
                    </div>
                  )}

                  {docType === 'estimate' && (
                    <div className="space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <Input
                          label="Document Title"
                          value={config.estimate.title}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, title: e.target.value } })
                          }
                        />
                        <Input
                          label="Details Box Heading"
                          value={config.estimate.details_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, details_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Company Column Label"
                          value={config.estimate.from_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, from_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Customer Column Label"
                          value={config.estimate.to_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, to_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Estimate Number Label"
                          value={config.estimate.number_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, number_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Date Label"
                          value={config.estimate.date_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, date_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Expiry Date Label"
                          value={config.estimate.expiry_date_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, expiry_date_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Status Label"
                          value={config.estimate.status_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, status_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Reference # Label"
                          value={config.estimate.reference_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, reference_label: e.target.value } })
                          }
                        />
                        <Input
                          label="Notes Heading"
                          value={config.estimate.notes_label}
                          onChange={(e) =>
                            setConfig({ ...config, estimate: { ...config.estimate, notes_label: e.target.value } })
                          }
                        />
                      </div>
                      <Textarea
                        label="Default Estimate Notes (used when an estimate has no custom notes)"
                        rows={3}
                        value={config.estimate.default_notes}
                        onChange={(e) =>
                          setConfig({ ...config, estimate: { ...config.estimate, default_notes: e.target.value } })
                        }
                      />
                    </div>
                  )}

                  {docType === 'payment' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <Input
                        label="Document Title"
                        value={config.payment.title}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, title: e.target.value } })
                        }
                      />
                      <Input
                        label="Amount Banner Label"
                        value={config.payment.amount_banner_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, amount_banner_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Received By Label"
                        value={config.payment.received_by_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, received_by_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Received From Label"
                        value={config.payment.received_from_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, received_from_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Payment Number Label"
                        value={config.payment.number_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, number_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Payment Date Label"
                        value={config.payment.date_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, date_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Payment Method Label"
                        value={config.payment.method_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, method_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Invoice Number Label"
                        value={config.payment.invoice_number_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, invoice_number_label: e.target.value } })
                        }
                      />
                      <Input
                        label="Notes Label"
                        value={config.payment.notes_label}
                        onChange={(e) =>
                          setConfig({ ...config, payment: { ...config.payment, notes_label: e.target.value } })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'fields' && (
              <div className="space-y-5">
                {/* Shared Header / Footer Visibility */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Header &amp; Footer Visibility (All PDFs)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <FieldToggle
                      label="Show Company Logo"
                      checked={config.shared_fields.show_logo}
                      onChange={(v) =>
                        setConfig({ ...config, shared_fields: { ...config.shared_fields, show_logo: v } })
                      }
                    />
                    <FieldToggle
                      label="Show Header Eyebrow / Kicker"
                      checked={config.shared_fields.show_header_kicker}
                      onChange={(v) =>
                        setConfig({ ...config, shared_fields: { ...config.shared_fields, show_header_kicker: v } })
                      }
                    />
                    <FieldToggle
                      label="Show Document # Badge"
                      checked={config.shared_fields.show_document_number_badge}
                      onChange={(v) =>
                        setConfig({
                          ...config,
                          shared_fields: { ...config.shared_fields, show_document_number_badge: v },
                        })
                      }
                    />
                    <FieldToggle
                      label="Show Top Accent Strip"
                      checked={config.shared_fields.show_brand_strip}
                      onChange={(v) =>
                        setConfig({ ...config, shared_fields: { ...config.shared_fields, show_brand_strip: v } })
                      }
                    />
                    <FieldToggle
                      label="Show Company Address"
                      checked={config.shared_fields.show_company_address}
                      onChange={(v) =>
                        setConfig({ ...config, shared_fields: { ...config.shared_fields, show_company_address: v } })
                      }
                    />
                    <FieldToggle
                      label="Show Footer"
                      checked={config.shared_fields.show_footer}
                      onChange={(v) =>
                        setConfig({ ...config, shared_fields: { ...config.shared_fields, show_footer: v } })
                      }
                    />
                    {config.footer_style === 'branded_dark' && (
                      <FieldToggle
                        label="Show Legal Links in Footer"
                        checked={config.shared_fields.show_footer_legal_links}
                        onChange={(v) =>
                          setConfig({
                            ...config,
                            shared_fields: { ...config.shared_fields, show_footer_legal_links: v },
                          })
                        }
                      />
                    )}
                  </div>
                </div>

                {/* Per-Document Built-in Field Toggles */}
                <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 capitalize">
                    {docType} Fields (Show / Hide)
                  </div>

                  {docType === 'invoice' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {([
                        ['show_due_date', 'Due Date'],
                        ['show_status', 'Paid Status'],
                        ['show_reference_number', 'Reference Number'],
                        ['show_shipping_address', 'Shipping Address'],
                        ['show_customer_ids', 'Customer Reg & VAT IDs'],
                        ['show_customer_attention', 'Customer Contact / Attention'],
                        ['show_item_numbers', 'Line Item # Column'],
                        ['show_item_descriptions', 'Line Item Descriptions'],
                        ['show_paid_and_balance', 'Paid & Balance Due Rows'],
                        ['show_project_card', 'Attached Project Card'],
                        ['show_attachments_card', 'Attached Files Card'],
                        ['show_paystack_card', 'Paystack Online Pay Card'],
                        ['show_bank_details', 'Bank Transfer Details'],
                        ['show_notes', 'Notes Section'],
                        ['show_document_custom_fields', 'Saved Invoice Custom Fields'],
                      ] as Array<[keyof PdfThemeConfig['invoice']['fields'], string]>).map(([k, lbl]) => (
                        <FieldToggle
                          key={k}
                          label={lbl}
                          checked={config.invoice.fields[k]}
                          onChange={(v) =>
                            setConfig({
                              ...config,
                              invoice: { ...config.invoice, fields: { ...config.invoice.fields, [k]: v } },
                            })
                          }
                        />
                      ))}
                    </div>
                  )}

                  {docType === 'estimate' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {([
                        ['show_expiry_date', 'Expiry Date'],
                        ['show_status', 'Estimate Status'],
                        ['show_reference_number', 'Reference Number'],
                        ['show_item_numbers', 'Line Item # Column'],
                        ['show_item_descriptions', 'Line Item Descriptions'],
                        ['show_project_card', 'Attached Project Card'],
                        ['show_attachments_card', 'Attached Files Card'],
                        ['show_notes', 'Notes Section'],
                        ['show_document_custom_fields', 'Saved Estimate Custom Fields'],
                      ] as Array<[keyof PdfThemeConfig['estimate']['fields'], string]>).map(([k, lbl]) => (
                        <FieldToggle
                          key={k}
                          label={lbl}
                          checked={config.estimate.fields[k]}
                          onChange={(v) =>
                            setConfig({
                              ...config,
                              estimate: { ...config.estimate, fields: { ...config.estimate.fields, [k]: v } },
                            })
                          }
                        />
                      ))}
                    </div>
                  )}

                  {docType === 'payment' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {([
                        ['show_received_by', 'Received By (Company)'],
                        ['show_received_from', 'Received From (Customer)'],
                        ['show_amount_banner', 'Amount Received Banner'],
                        ['show_payment_method', 'Payment Method Row'],
                        ['show_invoice_number', 'Linked Invoice Number Row'],
                        ['show_notes', 'Notes Row'],
                      ] as Array<[keyof PdfThemeConfig['payment']['fields'], string]>).map(([k, lbl]) => (
                        <FieldToggle
                          key={k}
                          label={lbl}
                          checked={config.payment.fields[k]}
                          onChange={(v) =>
                            setConfig({
                              ...config,
                              payment: { ...config.payment, fields: { ...config.payment.fields, [k]: v } },
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Custom Added Fields */}
                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Custom Fields ({config.custom_fields.length}/20)
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Add VAT/Reg numbers, payment terms, or company lines. Supports{' '}
                        <code className="font-mono">{'{COMPANY_NAME}'}</code>,{' '}
                        <code className="font-mono">{'{CUSTOMER_NAME}'}</code>,{' '}
                        <code className="font-mono">{'{DOC_NUMBER}'}</code>,{' '}
                        <code className="font-mono">{'{REFERENCE_NUMBER}'}</code>.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={config.custom_fields.length >= 20}
                      onClick={addCustomField}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Field
                    </Button>
                  </div>

                  {config.custom_fields.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-400">
                      No custom fields added yet. Click <strong>Add Field</strong> to add company VAT/Reg numbers, terms, or extra metadata to your PDFs.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {config.custom_fields.map((cf) => (
                        <div
                          key={cf.id}
                          className="p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/55 space-y-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <Input
                              label="Field Label"
                              placeholder="e.g. VAT Number"
                              value={cf.label}
                              onChange={(e) => updateCustomField(cf.id, { label: e.target.value })}
                            />
                            <Input
                              label="Field Value"
                              placeholder="e.g. 4123456789"
                              value={cf.value}
                              onChange={(e) => updateCustomField(cf.id, { value: e.target.value })}
                            />
                          </div>
                          <div className="flex flex-wrap items-end justify-between gap-3">
                            <div className="w-full sm:w-52">
                              <Select
                                label="Placement"
                                value={cf.section}
                                onChange={(e) =>
                                  updateCustomField(cf.id, {
                                    section: e.target.value as PdfCustomFieldSection,
                                  })
                                }
                              >
                                <option value="company">From / Company Box</option>
                                <option value="details">Details Metadata Box</option>
                                <option value="footer_info">Extra Info Box (Bottom)</option>
                              </Select>
                            </div>
                            <div className="flex items-center gap-3 text-xs">
                              {(['invoice', 'estimate', 'payment'] as PdfDocKind[]).map((dt) => (
                                <label key={dt} className="inline-flex items-center gap-1.5 capitalize cursor-pointer text-slate-600 dark:text-slate-300">
                                  <input
                                    type="checkbox"
                                    checked={cf.docs.includes(dt)}
                                    onChange={() => toggleCustomFieldDoc(cf, dt)}
                                  />
                                  {dt}
                                </label>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => removeCustomField(cf.id)}
                              title="Remove field"
                              aria-label={`Remove ${cf.label || 'custom field'}`}
                              className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Live Server-Rendered PDF Document Preview */}
          <div className="xl:col-span-6 xl:sticky xl:top-24 space-y-2 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 capitalize">
                Live {docType} PDF Preview
              </div>
              {previewLoading && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin" /> Updating preview...
                </span>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-200/70 dark:bg-slate-950 h-[660px] sm:h-[740px] shadow-inner">
              {previewHtml ? (
                <iframe
                  title="PDF Theme Preview"
                  sandbox=""
                  srcDoc={previewHtml}
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-sm text-slate-600 dark:text-slate-400">
                  <p role="status">
                    {previewFailed ? 'Couldn’t load the PDF preview.' : 'Loading PDF preview…'}
                  </p>
                  {previewFailed && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setPreviewAttempt((a) => a + 1)}
                    >
                      Retry preview
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </Card>
    </form>
  )
}
