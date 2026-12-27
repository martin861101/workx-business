import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Plus, Trash2, Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'
import { RichTextEditor } from '../../components/ui/RichTextEditor'
import { centsToDecimal, decimalToCents, formatMoney } from '../../utils/format'

export function RecurringInvoiceFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency } = useAuth()

  const [customers, setCustomers] = useState<any[]>([])
  const [frequencies, setFrequencies] = useState<any[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const [form, setForm] = useState<any>({
    customer_id: '',
    starts_at: new Date().toISOString().slice(0, 10),
    frequency: '0 0 1 * *',
    status: 'ACTIVE',
    limit_by: 'NONE',
    limit_count: '',
    limit_date: '',
    send_automatically: false,
    template_name: '',
    notes: '',
  })
  const [items, setItems] = useState<any[]>([
    { name: '', description: '', quantity: 1, priceDecimal: '0.00' },
  ])

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    api.get('/recurring-invoice-frequency').then((res) => setFrequencies(res.data.frequencies || []))
    api.get('/invoices/templates').then((res) => {
      const t = res.data.templates || []
      setTemplates(t)
      if (!isEdit && t[0]) setForm((f: any) => ({ ...f, template_name: t[0].name }))
    })
    if (isEdit) {
      api.get(`/recurring-invoices/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          customer_id: String(d.customer_id || ''),
          starts_at: (d.starts_at || '').slice(0, 10),
          frequency: d.frequency || '0 0 1 * *',
          status: d.status || 'ACTIVE',
          limit_by: d.limit_by || 'NONE',
          limit_count: d.limit_count ? String(d.limit_count) : '',
          limit_date: d.limit_date ? String(d.limit_date).slice(0, 10) : '',
          send_automatically: Boolean(d.send_automatically),
          template_name: d.template_name || '',
          notes: d.notes || '',
        })
        if (d.items?.length) {
          setItems(
            d.items.map((it: any) => ({
              name: it.name,
              description: it.description || '',
              quantity: Number(it.quantity),
              priceDecimal: centsToDecimal(it.price),
            }))
          )
        }
      })
    }
  }, [id, isEdit])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = {
      ...form,
      customer_id: Number(form.customer_id),
      limit_count: form.limit_count ? Number(form.limit_count) : null,
      limit_date: form.limit_date || null,
      items: items.map((it) => ({
        name: it.name,
        description: it.description,
        quantity: Number(it.quantity || 1),
        price: decimalToCents(it.priceDecimal),
      })),
    }
    if (isEdit) {
      await api.put(`/recurring-invoices/${id}`, payload)
      toast.success('Recurring schedule updated')
    } else {
      await api.post('/recurring-invoices', payload)
      toast.success('Recurring schedule created')
    }
    navigate('/admin/recurring-invoices')
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Recurring Invoice' : 'New Recurring Invoice'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/recurring-invoices')}>
              Cancel
            </Button>
            <Button type="submit">
              <Save className="w-4 h-4" /> Save Schedule
            </Button>
          </>
        }
      />

      <Card className="p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Select label="Customer *" required value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
            <option value="">Select customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Input label="Start Date *" type="date" required value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
          <Select label="Frequency" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
            {frequencies.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </Select>
          <Select label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="ACTIVE">ACTIVE</option>
            <option value="ON_HOLD">ON HOLD</option>
            <option value="COMPLETED">COMPLETED</option>
          </Select>
          <Select label="Limit By" value={form.limit_by} onChange={(e) => setForm({ ...form, limit_by: e.target.value })}>
            <option value="NONE">No Limit</option>
            <option value="COUNT">Max Invoice Count</option>
            <option value="DATE">End Date</option>
          </Select>
          <Select label="Invoice Template" value={form.template_name} onChange={(e) => setForm({ ...form, template_name: e.target.value })}>
            {templates.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
          </Select>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
          <input type="checkbox" checked={form.send_automatically} onChange={(e) => setForm({ ...form, send_automatically: e.target.checked })} />
          Automatically send generated invoices by email
        </label>
      </Card>

      <Card className="p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Items</h3>
          <Button type="button" variant="outline" size="sm" onClick={() => setItems((p) => [...p, { name: '', description: '', quantity: 1, priceDecimal: '0.00' }])}>
            <Plus className="w-4 h-4" /> Add Item
          </Button>
        </div>
        <div className="space-y-3">
          {items.map((it, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3.5 sm:p-0 rounded-xl sm:rounded-none border sm:border-0 border-slate-200/80 dark:border-slate-800 bg-slate-50/50 sm:bg-transparent dark:bg-slate-950/40 sm:dark:bg-transparent items-end">
              <div className="sm:col-span-5">
                <Input label="Item *" required value={it.name} onChange={(e) => setItems((p) => p.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))} />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:contents">
                <div className="sm:col-span-2">
                  <Input label="Qty" type="number" step="0.01" value={it.quantity} onChange={(e) => setItems((p) => p.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))} />
                </div>
                <div className="sm:col-span-3">
                  <Input label="Price" type="number" step="0.01" value={it.priceDecimal} onChange={(e) => setItems((p) => p.map((r, i) => (i === idx ? { ...r, priceDecimal: e.target.value } : r)))} />
                </div>
              </div>
              <div className="sm:col-span-2 flex items-center justify-between sm:justify-end gap-2 font-bold text-sm tabular-nums sm:pb-2">
                <span>{formatMoney(Math.round(decimalToCents(it.priceDecimal) * Number(it.quantity || 0)), defaultCurrency)}</span>
                {items.length > 1 && (
                  <button type="button" aria-label="Remove item" onClick={() => setItems((p) => p.filter((_, i) => i !== idx))} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 cursor-pointer">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <RichTextEditor label="Notes" value={form.notes} onChange={(html) => setForm({ ...form, notes: html })} minHeight="90px" />
      </Card>
    </form>
  )
}
