import React, { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Plus, Trash2, Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select, Textarea } from '../../components/ui/Primitives'
import { RichTextEditor } from '../../components/ui/RichTextEditor'
import { ProjectLinkSelect } from '../../components/ProjectLinkSelect'
import {
  DocumentAttachmentsPanel,
  flushPendingAttachments,
  PendingAttachmentsState,
} from '../../components/DocumentAttachmentsPanel'
import { centsToDecimal, decimalToCents, formatMoney } from '../../utils/format'

export function EstimateFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency } = useAuth()

  const [customers, setCustomers] = useState<any[]>([])
  const [catalogItems, setCatalogItems] = useState<any[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const [notesTemplates, setNotesTemplates] = useState<any[]>([])

  const [form, setForm] = useState<any>({
    customer_id: searchParams.get('customer_id') || '',
    project_id: searchParams.get('project_id') || '',
    colab_project_slug: searchParams.get('colab_project_slug') || '',
    colab_project_name: searchParams.get('colab_project_name') || '',
    estimate_date: new Date().toISOString().slice(0, 10),
    expiry_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    estimate_number: '',
    reference_number: '',
    template_name: '',
    notes: '',
    has_options: false,
    option1_title: 'Option 1',
    option1_description: '',
    option2_title: 'Option 2',
    option2_description: '',
  })

  const [items, setItems] = useState<any[]>([
    { item_id: null, name: '', description: '', quantity: 1, priceDecimal: '0.00', unit_name: '', option_type: 'both' },
  ])
  const [attachments, setAttachments] = useState<any[]>([])
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachmentsState>({
    uploads: [],
    colabFiles: [],
  })
  const [saving, setSaving] = useState(false)

  const reloadAttachments = () => {
    if (!id) return
    api.get(`/estimates/${id}/attachments`).then((res) => setAttachments(res.data.data || [])).catch(() => {})
  }

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    api.get('/items').then((res) => setCatalogItems(res.data.data || []))
    api.get('/notes', { params: { type: 'Estimate' } }).then((res) => setNotesTemplates(res.data.data || [])).catch(() => {})
    api.get('/estimates/templates').then((res) => {
      const t = res.data.templates || []
      setTemplates(t)
      if (!isEdit && t[0]) setForm((f: any) => ({ ...f, template_name: f.template_name || t[0].name }))
    })

    if (isEdit) {
      api.get(`/estimates/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          customer_id: String(d.customer_id || ''),
          project_id: d.project_id ? String(d.project_id) : '',
          colab_project_slug: d.colab_project_slug || '',
          colab_project_name: d.colab_project_name || '',
          estimate_date: (d.estimate_date || '').slice(0, 10),
          expiry_date: (d.expiry_date || '').slice(0, 10),
          estimate_number: d.estimate_number || '',
          reference_number: d.reference_number || '',
          template_name: d.template_name || '',
          notes: d.notes || '',
          has_options: Boolean(d.has_options),
          option1_title: d.option1_title || 'Option 1',
          option1_description: d.option1_description || '',
          option2_title: d.option2_title || 'Option 2',
          option2_description: d.option2_description || '',
        })
        if (d.items?.length) {
          setItems(
            d.items.map((it: any) => ({
              item_id: it.item_id,
              name: it.name,
              description: it.description || '',
              quantity: Number(it.quantity),
              priceDecimal: centsToDecimal(it.price),
              unit_name: it.unit_name || '',
              option_type: it.option_type || 'both',
            }))
          )
        }
        setAttachments(d.attachments || [])
      })
    } else {
      api.get('/next-number', { params: { key: 'estimate' } }).then((res) => {
        setForm((f: any) => ({ ...f, estimate_number: res.data.nextNumber }))
      })
    }
  }, [id, isEdit])

  const calcTotal = (filterOpt?: string) =>
    items
      .filter((it) => !filterOpt || it.option_type === 'both' || it.option_type === filterOpt)
      .reduce((s, it) => s + Math.round(decimalToCents(it.priceDecimal) * Number(it.quantity || 0)), 0)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.customer_id) {
      toast.error('Please select a customer')
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        customer_id: Number(form.customer_id),
        project_id: form.colab_project_slug ? null : form.project_id ? Number(form.project_id) : null,
        colab_project_slug: form.colab_project_slug || null,
        colab_project_name: form.colab_project_slug ? form.colab_project_name || form.colab_project_slug : null,
        items: items.map((it) => ({
          item_id: it.item_id,
          name: it.name,
          description: it.description,
          quantity: Number(it.quantity || 1),
          price: decimalToCents(it.priceDecimal),
          unit_name: it.unit_name,
          option_type: form.has_options ? it.option_type || 'both' : 'both',
          discount_type: 'fixed',
          discount: 0,
        })),
      }
      if (isEdit) {
        await api.put(`/estimates/${id}`, payload)
        toast.success('Estimate updated')
        navigate(`/admin/estimates/${id}/view`)
      } else {
        const res = await api.post('/estimates', payload)
        const newId = res.data.data.id
        if (pendingAttachments.uploads.length > 0 || pendingAttachments.colabFiles.length > 0) {
          await flushPendingAttachments('estimates', newId, pendingAttachments)
        }
        toast.success('Estimate created')
        navigate(`/admin/estimates/${newId}/view`)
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
        title={isEdit ? 'Edit Estimate' : 'New Estimate'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/estimates')}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Estimate'}
            </Button>
          </>
        }
      />

      <Card className="p-5 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Select
            label="Customer *"
            required
            value={form.customer_id}
            onChange={(e) => setForm({ ...form, customer_id: e.target.value, project_id: '' })}
          >
            <option value="">Select a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Input
            label="Estimate Number *"
            required
            value={form.estimate_number}
            onChange={(e) => setForm({ ...form, estimate_number: e.target.value })}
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
            label="Estimate Date *"
            type="date"
            required
            value={form.estimate_date}
            onChange={(e) => setForm({ ...form, estimate_date: e.target.value })}
          />
          <Input
            label="Expiry Date"
            type="date"
            value={form.expiry_date}
            onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
          />
          <Select
            label="PDF Template"
            value={form.template_name}
            onChange={(e) => setForm({ ...form, template_name: e.target.value })}
          >
            {templates.map((t) => (
              <option key={t.name} value={t.name}>{t.name}</option>
            ))}
          </Select>
        </div>

        {/* Dual-Option Quote Toggle */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <label className="flex items-center gap-2.5 text-sm font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={form.has_options}
              onChange={(e) => setForm({ ...form, has_options: e.target.checked })}
            />
            Enable Dual-Option Interactive Quote (Client picks Option 1 or Option 2 directly from PDF)
          </label>

          {form.has_options && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                <Input
                  label="Option 1 Title"
                  value={form.option1_title}
                  onChange={(e) => setForm({ ...form, option1_title: e.target.value })}
                />
                <Textarea
                  label="Option 1 Description"
                  rows={2}
                  value={form.option1_description}
                  onChange={(e) => setForm({ ...form, option1_description: e.target.value })}
                />
                <div className="text-xs font-bold text-brand">
                  Option 1 Total: {formatMoney(calcTotal('option_1'), defaultCurrency)}
                </div>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
                <Input
                  label="Option 2 Title"
                  value={form.option2_title}
                  onChange={(e) => setForm({ ...form, option2_title: e.target.value })}
                />
                <Textarea
                  label="Option 2 Description"
                  rows={2}
                  value={form.option2_description}
                  onChange={(e) => setForm({ ...form, option2_description: e.target.value })}
                />
                <div className="text-xs font-bold text-brand">
                  Option 2 Total: {formatMoney(calcTotal('option_2'), defaultCurrency)}
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Items */}
      <Card className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Estimate Items</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setItems((prev) => [
                ...prev,
                { item_id: null, name: '', description: '', quantity: 1, priceDecimal: '0.00', unit_name: '', option_type: 'both' },
              ])
            }
          >
            <Plus className="w-4 h-4" /> Add Item
          </Button>
        </div>

        <div className="space-y-3">
          {items.map((it, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/45"
            >
              <div className="md:col-span-4 space-y-2">
                <select
                  value={it.item_id || ''}
                  onChange={(e) => {
                    const found = catalogItems.find((c) => String(c.id) === e.target.value)
                    if (!found) return
                    setItems((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, item_id: found.id, name: found.name, description: found.description || '', priceDecimal: centsToDecimal(found.price), unit_name: found.unit_name || '' }
                          : r
                      )
                    )
                  }}
                  className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
                >
                  <option value="">Pick from catalog...</option>
                  {catalogItems.map((ci) => (
                    <option key={ci.id} value={ci.id}>{ci.name}</option>
                  ))}
                </select>
                <Input
                  placeholder="Item title *"
                  required
                  value={it.name}
                  onChange={(e) =>
                    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                  }
                />
                <input
                  placeholder="Description"
                  value={it.description}
                  onChange={(e) =>
                    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)))
                  }
                  className="w-full min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
                />
              </div>

              {form.has_options && (
                <div className="md:col-span-2">
                  <Select
                    label="Option Group"
                    value={it.option_type || 'both'}
                    onChange={(e) =>
                      setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, option_type: e.target.value } : r)))
                    }
                  >
                    <option value="both">Both Options</option>
                    <option value="option_1">Option 1 Only</option>
                    <option value="option_2">Option 2 Only</option>
                  </Select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 md:contents">
                <div className={form.has_options ? 'md:col-span-2' : 'md:col-span-3'}>
                  <Input
                    label="Qty"
                    type="number"
                    step="0.01"
                    required
                    value={it.quantity}
                    onChange={(e) =>
                      setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))
                    }
                  />
                </div>
                <div className={form.has_options ? 'md:col-span-2' : 'md:col-span-3'}>
                  <Input
                    label="Price"
                    type="number"
                    step="0.01"
                    required
                    value={it.priceDecimal}
                    onChange={(e) =>
                      setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, priceDecimal: e.target.value } : r)))
                    }
                  />
                </div>
              </div>
              <div className="md:col-span-2 flex items-center justify-between md:justify-end gap-2 pt-1 md:pt-0 border-t md:border-t-0 border-slate-200/70 dark:border-slate-800">
                <span className="font-bold text-sm tabular-nums text-slate-900 dark:text-white">
                  {formatMoney(Math.round(decimalToCents(it.priceDecimal) * Number(it.quantity || 0)), defaultCurrency)}
                </span>
                {items.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove item"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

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
              <option key={nt.id} value={nt.id}>{nt.name}</option>
            ))}
          </Select>
        )}
        <RichTextEditor
          label="Notes & Terms"
          value={form.notes}
          onChange={(html) => setForm({ ...form, notes: html })}
        />
      </Card>

      <DocumentAttachmentsPanel
        docType="estimates"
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
