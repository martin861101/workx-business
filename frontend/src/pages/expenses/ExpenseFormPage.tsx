import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'
import { RichTextEditor } from '../../components/ui/RichTextEditor'
import { centsToDecimal, decimalToCents } from '../../utils/format'

export function ExpenseFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency } = useAuth()

  const [categories, setCategories] = useState<any[]>([])
  const [customers, setCustomers] = useState<any[]>([])
  const [methods, setMethods] = useState<any[]>([])
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [form, setForm] = useState({
    expense_category_id: '',
    expense_date: new Date().toISOString().slice(0, 10),
    amountDecimal: '0.00',
    customer_id: '',
    payment_method_id: '',
    notes: '',
  })

  useEffect(() => {
    api.get('/categories').then((res) => setCategories(res.data.data || []))
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    api.get('/payment-methods').then((res) => setMethods(res.data.data || []))
    if (isEdit) {
      api.get(`/expenses/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          expense_category_id: String(d.expense_category_id || ''),
          expense_date: (d.expense_date || '').slice(0, 10),
          amountDecimal: centsToDecimal(d.amount),
          customer_id: d.customer_id ? String(d.customer_id) : '',
          payment_method_id: d.payment_method_id ? String(d.payment_method_id) : '',
          notes: d.notes || '',
        })
      })
    }
  }, [id, isEdit])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = {
      expense_category_id: Number(form.expense_category_id),
      expense_date: form.expense_date,
      amount: decimalToCents(form.amountDecimal),
      customer_id: form.customer_id ? Number(form.customer_id) : null,
      payment_method_id: form.payment_method_id ? Number(form.payment_method_id) : null,
      notes: form.notes,
      currency_id: defaultCurrency?.id || 4,
    }
    let expId = id
    if (isEdit) {
      await api.put(`/expenses/${id}`, payload)
      toast.success('Expense updated')
    } else {
      const res = await api.post('/expenses', payload)
      expId = res.data.data.id
      toast.success('Expense created')
    }
    if (receiptFile && expId) {
      const fd = new FormData()
      fd.append('attachment_receipt', receiptFile)
      await api.post(`/expenses/${expId}/upload/receipts`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
    }
    navigate('/admin/expenses')
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Expense' : 'New Expense'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/expenses')}>Cancel</Button>
            <Button type="submit"><Save className="w-4 h-4" /> Save Expense</Button>
          </>
        }
      />
      <Card className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select label="Category *" required value={form.expense_category_id} onChange={(e) => setForm({ ...form, expense_category_id: e.target.value })}>
            <option value="">Select category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Input label="Expense Date *" type="date" required value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} />
          <Input label="Amount *" type="number" step="0.01" required value={form.amountDecimal} onChange={(e) => setForm({ ...form, amountDecimal: e.target.value })} />
          <Select label="Customer (Optional)" value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
            <option value="">None</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label="Payment Method" value={form.payment_method_id} onChange={(e) => setForm({ ...form, payment_method_id: e.target.value })}>
            <option value="">Select method</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Receipt Attachment</label>
            <input type="file" accept="image/*,application/pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} className="block w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-brand-soft file:text-brand-soft hover:file:opacity-90 cursor-pointer" />
          </div>
          <div className="md:col-span-2">
            <RichTextEditor label="Notes" value={form.notes} onChange={(html) => setForm({ ...form, notes: html })} />
          </div>
        </div>
      </Card>
    </form>
  )
}
