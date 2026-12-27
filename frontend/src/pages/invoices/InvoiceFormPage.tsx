import React, { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'
import { RichTextEditor } from '../../components/ui/RichTextEditor'
import { ProjectLinkSelect } from '../../components/ProjectLinkSelect'
import {
  DocumentAttachmentsPanel,
  flushPendingAttachments,
  PendingAttachmentsState,
} from '../../components/DocumentAttachmentsPanel'
import { centsToDecimal, decimalToCents, formatMoney } from '../../utils/format'

export function InvoiceFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency:baseCurrency,currencies, companySettings } = useAuth()

  const [customers, setCustomers] = useState<any[]>([])
  const [catalogItems, setCatalogItems] = useState<any[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const [taxTypes, setTaxTypes] = useState<any[]>([])
  const [notesTemplates, setNotesTemplates] = useState<any[]>([])

  const [form, setForm] = useState<any>({
    customer_id: searchParams.get('customer_id') || '',
    project_id: searchParams.get('project_id') || '',
    colab_project_slug: searchParams.get('colab_project_slug') || '',
    colab_project_name: searchParams.get('colab_project_name') || '',
    invoice_date: new Date().toISOString().slice(0, 10),
    due_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    invoice_number: '',
    reference_number: '',
    status: 'DRAFT',
    discount_type: 'fixed',
    discount: 0,
    template_name: '',
    notes: '',
    selectedTaxIds: [] as number[],
  })

  const customer=customers.find(c=>String(c.id)===form.customer_id)
  const defaultCurrency=currencies.find(c=>c.id===Number(form.currency_id||customer?.currency_id))||baseCurrency
  const foreign=defaultCurrency?.id!==baseCurrency?.id
  const [items, setItems] = useState<any[]>([
    { item_id: null, name: '', description: '', quantity: 1, priceDecimal: '0.00', unit_name: '' },
  ])
  const [attachments, setAttachments] = useState<any[]>([])
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachmentsState>({
    uploads: [],
    colabFiles: [],
  })
  const [saving, setSaving] = useState(false)
  const [chargesChanged, setChargesChanged] = useState(false)
  const issued = isEdit && form.status !== 'DRAFT'
  const locked = Boolean(form.has_payment_history)

  const reloadAttachments = () => {
    if (!id) return
    api.get(`/invoices/${id}/attachments`).then((res) => setAttachments(res.data.data || [])).catch(() => {})
  }

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    api.get('/items').then((res) => setCatalogItems(res.data.data || []))
    api.get('/invoices/templates').then((res) => {
      const t = res.data.templates || []
      setTemplates(t)
      if (!isEdit && t[0]) setForm((f: any) => ({ ...f, template_name: f.template_name || t[0].name }))
    })
    api.get('/tax-types').then((res) => setTaxTypes(res.data.data || []))
    api.get('/notes', { params: { type: 'Invoice' } }).then((res) => setNotesTemplates(res.data.data || []))

    if (isEdit) {
      api.get(`/invoices/${id}`).then((res) => {
        const d = res.data.data
        setChargesChanged(false)
        setForm({
          id: d.id,
          has_payment_history: d.has_payment_history,
          tax_per_item: d.tax_per_item,
          discount_per_item: d.discount_per_item,
          total: d.total,
          currency_id:d.currency_id,exchange_rate:d.exchange_rate,
          customer_id: String(d.customer_id || ''),
          project_id: d.project_id ? String(d.project_id) : '',
          colab_project_slug: d.colab_project_slug || '',
          colab_project_name: d.colab_project_name || '',
          invoice_date: (d.invoice_date || '').slice(0, 10),
          due_date: (d.due_date || '').slice(0, 10),
          invoice_number: d.invoice_number || '',
          reference_number: d.reference_number || '',
          status: d.status || 'DRAFT',
          discount_type: d.discount_type || 'fixed',
          discount: d.discount_type === 'percentage' ? Number(d.discount || 0) : Number(d.discount || 0) / 100,
          template_name: d.template_name || '',
          notes: d.notes || '',
          selectedTaxIds: (d.taxes || []).map((t: any) => t.tax_type_id),
        })
        if (d.items?.length) {
          setItems(
            d.items.map((it: any) => ({
              item_id: it.item_id,
              name: it.name,
              description: it.description || '',
              quantity: Number(it.quantity),
              priceDecimal: centsToDecimal(it.price),
              discount_type: it.discount_type,
              discount: it.discount,
              taxes: it.taxes,
              unit_name: it.unit_name || '',
            }))
          )
        }
        setAttachments(d.attachments || [])
      })
    } else {
      api.get('/next-number', { params: { key: 'invoice' } }).then((res) => {
        setForm((f: any) => ({ ...f, invoice_number: res.data.nextNumber }))
      })
    }
  }, [id, isEdit])

  const subTotalCents = items.reduce(
    (s, it) => s + Math.round(decimalToCents(it.priceDecimal) * Number(it.quantity || 0)),
    0
  )
  const discountValCents =
    form.discount_type === 'percentage'
      ? Math.round((subTotalCents * Number(form.discount || 0)) / 100)
      : decimalToCents(form.discount || 0)
  const afterDiscount = Math.max(0, subTotalCents - discountValCents)
  const selectedTaxes = taxTypes.filter((t) => form.selectedTaxIds.includes(t.id))
  const taxCents = selectedTaxes.reduce(
    (s, t) => s + Math.round((afterDiscount * Number(t.percent)) / 100),
    0
  )
  const grandTotalCents = afterDiscount + taxCents

  const handleCatalogPick = (idx: number, itemIdStr: string) => {
    const found = catalogItems.find((c) => String(c.id) === itemIdStr)
    if (!found) return
    setItems((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              item_id: found.id,
              name: found.name,
              description: found.description || '',
              priceDecimal: centsToDecimal(found.price),
              unit_name: found.unit_name || '',
            }
          : row
      )
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.customer_id) {
      toast.error('Please select a customer')
      return
    }
    setSaving(true)
    try {
      const details = {
        project_id: form.colab_project_slug ? null : form.project_id ? Number(form.project_id) : null,
        colab_project_slug: form.colab_project_slug || null,
        colab_project_name: form.colab_project_slug ? form.colab_project_name || form.colab_project_slug : null,
        invoice_date: form.invoice_date,
        due_date: form.due_date || null,
        invoice_number: form.invoice_number,
        reference_number: form.reference_number || null,
        template_name: form.template_name,
        notes: form.notes,
      }
      const payload = issued && (locked || !chargesChanged) ? details : {
        ...details,
        customer_id: Number(form.customer_id),
        currency_id: issued ? form.currency_id : defaultCurrency?.id,
        exchange_rate: issued ? form.exchange_rate : foreign ? Number(form.exchange_rate) : 1,
        status: isEdit ? form.status : 'DRAFT',
        discount_type: form.discount_type,
        discount:
          form.discount_type === 'percentage'
            ? Number(form.discount || 0)
            : decimalToCents(form.discount || 0),
        tax_per_item: form.tax_per_item || companySettings.tax_per_item || 'NO',
        discount_per_item: form.discount_per_item || 'NO',
        taxes: selectedTaxes.map((t) => ({
          tax_type_id: t.id,
          name: t.name,
          percent: Number(t.percent),
          compound_tax: t.compound_tax || 0,
        })),
        items: items.map((it) => ({
          item_id: it.item_id,
          name: it.name,
          description: it.description,
          quantity: Number(it.quantity || 1),
          price: decimalToCents(it.priceDecimal),
          unit_name: it.unit_name,
          discount_type: it.discount_type || 'fixed',
          discount: it.discount || 0,
          taxes: it.taxes,
        })),
      }
      if (isEdit) {
        await api.put(`/invoices/${id}`, payload)
        toast.success('Invoice updated')
        navigate(`/admin/invoices/${id}/view`)
      } else {
        const res = await api.post('/invoices', payload)
        const newId = res.data.data.id
        if (pendingAttachments.uploads.length > 0 || pendingAttachments.colabFiles.length > 0) {
          await flushPendingAttachments('invoices', newId, pendingAttachments)
        }
        toast.success('Draft saved. No email sent.')
        navigate(`/admin/invoices/${newId}/view`)
      }
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Invoice' : 'New Invoice'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/invoices')}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || (isEdit && String(form.id) !== id)}>
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Save draft'}
            </Button>
          </>
        }
      />

      {!isEdit && (
        <div className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white/80 dark:bg-slate-900/75 px-4 py-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          You can review the draft before sending it to the customer.
          {companySettings.paystack_ready === 'YES' && ' Paystack activates when you issue or send the invoice.'}
        </div>
      )}
      {issued && (
        <div className="rounded-xl border border-amber-200/85 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
          The customer, currency and exchange rate are fixed after issue.
          {locked && ' Payment or checkout history also locks the line items and total.'}
        </div>
      )}
      <Card className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Select
            label="Customer *"
            disabled={issued}
            required
            value={form.customer_id}
            onChange={(e) => setForm({ ...form, customer_id: e.target.value, project_id: '', currency_id:'',exchange_rate:'' })}
          >
            <option value="">Select a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select disabled={issued} label="Invoice currency" value={defaultCurrency?.id||''} onChange={e=>setForm({...form,currency_id:e.target.value,exchange_rate:''})}>
            {currencies.map(c=><option key={c.id} value={c.id}>{c.code}</option>)}
          </Select>
          {foreign&&<Input disabled={issued} label={`${baseCurrency?.code} per ${defaultCurrency?.code}`} required type="number" min="0.000001" step="any"
            value={form.exchange_rate||''} onChange={e=>setForm({...form,exchange_rate:e.target.value})}/>}
          <Input
            label="Invoice Number *"
            required
            value={form.invoice_number}
            onChange={(e) => setForm({ ...form, invoice_number: e.target.value })}
          />
          <ProjectLinkSelect
            customerId={form.customer_id}
            value={{
              project_id: form.project_id ? Number(form.project_id) : null,
              colab_project_slug: form.colab_project_slug || null,
              colab_project_name: form.colab_project_name || null,
            }}
            onChange={(next) =>
              setForm({
                ...form,
                project_id: next.project_id ? String(next.project_id) : '',
                colab_project_slug: next.colab_project_slug || '',
                colab_project_name: next.colab_project_name || '',
              })
            }
          />
          <Input
            label="Reference Number"
            value={form.reference_number}
            onChange={(e) => setForm({ ...form, reference_number: e.target.value })}
          />
          <Input
            label="Invoice Date *"
            type="date"
            required
            value={form.invoice_date}
            onChange={(e) => setForm({ ...form, invoice_date: e.target.value })}
          />
          <Input
            label="Due Date"
            type="date"
            value={form.due_date}
            onChange={(e) => setForm({ ...form, due_date: e.target.value })}
          />
          <Select
            label="PDF Template"
            value={form.template_name}
            onChange={(e) => setForm({ ...form, template_name: e.target.value })}
          >
            {templates.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {/* Line Items */}
      <fieldset disabled={locked} onChange={() => setChargesChanged(true)} onClick={event => {
        if ((event.target as Element).closest('button')) setChargesChanged(true)
      }}>
      <Card className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Line Items</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setItems((prev) => [
                ...prev,
                { item_id: null, name: '', description: '', quantity: 1, priceDecimal: '0.00', unit_name: '' },
              ])
            }
          >
            <Plus className="w-4 h-4" /> Add Line Item
          </Button>
        </div>

        <div className="space-y-3">
          {items.map((it, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45"
            >
              <div className="md:col-span-5 space-y-2">
                <select
                  value={it.item_id || ''}
                  onChange={(e) => handleCatalogPick(idx, e.target.value)}
                  className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
                >
                  <option value="">Pick from catalog (optional)...</option>
                  {catalogItems.map((ci) => (
                    <option key={ci.id} value={ci.id}>
                      {ci.name} ({formatMoney(ci.price, defaultCurrency)})
                    </option>
                  ))}
                </select>
                <Input
                  placeholder="Item title *"
                  required
                  value={it.name}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                    )
                  }
                />
                <input
                  placeholder="Description"
                  value={it.description}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                    )
                  }
                  className="w-full min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 md:contents">
                <div className="md:col-span-2">
                  <Input
                    label="Qty"
                    type="number"
                    step="0.01"
                    required
                    value={it.quantity}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r))
                      )
                    }
                  />
                </div>
                <div className="md:col-span-2">
                  <Input
                    label="Price"
                    type="number"
                    step="0.01"
                    required
                    value={it.priceDecimal}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, priceDecimal: e.target.value } : r))
                      )
                    }
                  />
                </div>
              </div>
              <div className="md:col-span-2 flex md:flex-col items-center md:items-end justify-between md:justify-center text-right pt-1 md:pt-0 border-t md:border-t-0 border-slate-200/70 dark:border-slate-800">
                <span className="text-[11px] font-medium text-slate-400">Line Total</span>
                <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {formatMoney(
                    Math.round(decimalToCents(it.priceDecimal) * Number(it.quantity || 0)),
                    defaultCurrency
                  )}
                </span>
              </div>
              <div className="md:col-span-1 flex items-center justify-end">
                {items.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove line item"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      </fieldset>

      {/* Summary & Notes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-6 space-y-4">
          {notesTemplates.length > 0 && (
            <Select
              label="Insert Saved Note"
              value=""
              onChange={(e) => {
                const n = notesTemplates.find((nt) => String(nt.id) === e.target.value)
                if (n) setForm({ ...form, notes: n.notes })
              }}
            >
              <option value="">Choose a note template...</option>
              {notesTemplates.map((nt) => (
                <option key={nt.id} value={nt.id}>
                  {nt.name}
                </option>
              ))}
            </Select>
          )}
          <RichTextEditor
            label="Notes"
            value={form.notes}
            onChange={(html) => setForm({ ...form, notes: html })}
          />
        </Card>

        <Card className="p-5 sm:p-6 space-y-4">
          <div className="flex justify-between text-sm">
            <span className="text-slate-500 dark:text-slate-400">Subtotal</span>
            <span className="font-semibold tabular-nums">{formatMoney(subTotalCents, defaultCurrency)}</span>
          </div>
          <fieldset disabled={locked} className="space-y-4" onChange={() => setChargesChanged(true)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-slate-500 dark:text-slate-400">Discount</span>
            <div className="flex items-center gap-2">
              <select
                value={form.discount_type}
                onChange={(e) => setForm({ ...form, discount_type: e.target.value })}
                className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 ring-brand focus:border-brand"
              >
                <option value="fixed">Fixed</option>
                <option value="percentage">%</option>
              </select>
              <input
                type="number"
                step="0.01"
                value={form.discount}
                onChange={(e) => setForm({ ...form, discount: e.target.value })}
                className="w-24 min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-right tabular-nums focus:outline-none focus:ring-2 ring-brand focus:border-brand"
              />
            </div>
          </div>
          {taxTypes.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Taxes</div>
              <div className="flex flex-wrap gap-2">
                {taxTypes.map((t) => {
                  const active = form.selectedTaxIds.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setChargesChanged(true)
                        setForm({
                          ...form,
                          selectedTaxIds: active
                            ? form.selectedTaxIds.filter((x: number) => x !== t.id)
                            : [...form.selectedTaxIds, t.id],
                        })
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        active
                          ? 'bg-brand-soft text-brand-soft border-brand'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {t.name} ({t.percent}%)
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          </fieldset>
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center gap-3">
            <span className="font-bold text-base">Total</span>
            <span className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-brand">
              {formatMoney(issued && !chargesChanged ? form.total : grandTotalCents, defaultCurrency)}
            </span>
          </div>
        </Card>
      </div>

      <DocumentAttachmentsPanel
        docType="invoices"
        documentId={isEdit ? Number(id) : undefined}
        colabProjectSlug={form.colab_project_slug || null}
        attachments={attachments}
        onChanged={reloadAttachments}
        pending={pendingAttachments}
        onPendingChange={setPendingAttachments}
      />
    </form>
  )
}
