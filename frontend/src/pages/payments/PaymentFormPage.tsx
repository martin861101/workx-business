import React, { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'
import { RichTextEditor } from '../../components/ui/RichTextEditor'
import { centsToDecimal, decimalToCents, formatMoney } from '../../utils/format'

export function PaymentFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { defaultCurrency,currencies } = useAuth()

  const [customers, setCustomers] = useState<any[]>([])
  const [invoices, setInvoices] = useState<any[]>([])
  const [methods, setMethods] = useState<any[]>([])
  const [form, setForm] = useState<any>({
    customer_id: '',
    invoice_id: searchParams.get('invoice_id') || '',
    payment_number: '',
    payment_date: new Date().toISOString().slice(0, 10),
    amountDecimal: '0.00',
    payment_method_id: '',
    notes: '',
  })

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    api.get('/invoices').then((res) => setInvoices(res.data.data || []))
    api.get('/payment-methods').then((res) => setMethods(res.data.data || []))

    if (isEdit) {
      api.get(`/payments/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          currency_id:d.currency_id, conversion_rate:d.conversion_rate,
          customer_id: String(d.customer_id || ''),
          invoice_id: d.invoice_id ? String(d.invoice_id) : '',
          payment_number: d.payment_number || '',
          payment_date: (d.payment_date || '').slice(0, 10),
          amountDecimal: centsToDecimal(d.amount),
          payment_method_id: d.payment_method_id ? String(d.payment_method_id) : '',
          notes: d.notes || '',
        })
      })
    } else {
      api.get('/next-number', { params: { key: 'payment' } }).then((res) => {
        setForm((f: any) => ({ ...f, payment_number: res.data.nextNumber }))
      })
      const invId = searchParams.get('invoice_id')
      if (invId) {
        api.get(`/invoices/${invId}`).then((res) => {
          const inv = res.data.data
          setForm((f: any) => ({
            ...f,
            customer_id: String(inv.customer_id),
            invoice_id: String(inv.id), currency_id:inv.currency_id,
            amountDecimal: centsToDecimal(inv.due_amount),
          }))
        })
      }
    }
  }, [id, isEdit])

  const customerInvoices = invoices.filter(
    (inv) => !form.customer_id || String(inv.customer_id) === String(form.customer_id)
  )

  const invoice=invoices.find(i=>String(i.id)===String(form.invoice_id))
  const currencyId=Number(form.currency_id || invoice?.currency_id || defaultCurrency?.id)
  const foreign=invoice && currencyId!==invoice.currency_id
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = {
      customer_id: Number(form.customer_id),
      invoice_id: form.invoice_id ? Number(form.invoice_id) : null,
      payment_number: form.payment_number,
      payment_date: form.payment_date,
      amount: decimalToCents(form.amountDecimal),
      payment_method_id: form.payment_method_id ? Number(form.payment_method_id) : null,
      notes: form.notes,
      currency_id: currencyId,conversion_rate:foreign?Number(form.conversion_rate):1,
    }
    try {
      if (isEdit) {
        const res = await api.put(`/payments/${id}`, payload)
        toast.success('Payment updated')
        navigate(`/admin/payments/${res.data.data.id}/view`, { replace: true })
        return
      }
      await api.post('/payments', payload)
      toast.success('Payment recorded')
      navigate('/admin/payments')
    } catch (err:any) { toast.error(err.response?.data?.message||'Payment failed') }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Payment' : 'Record Payment'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/payments')}>Cancel</Button>
            <Button type="submit"><Save className="w-4 h-4" /> Save Payment</Button>
          </>
        }
      />
      <Card className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Select
            label="Customer *"
            required
            value={form.customer_id}
            onChange={(e) => setForm({ ...form, customer_id: e.target.value, invoice_id: '' })}
          >
            <option value="">Select customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select
            label="Invoice (Optional)"
            value={form.invoice_id}
            onChange={(e) => {
              const inv = invoices.find((x) => String(x.id) === e.target.value)
              setForm({
                ...form,
                invoice_id: e.target.value,currency_id:inv?.currency_id,conversion_rate:'',
                amountDecimal: inv ? centsToDecimal(inv.due_amount) : form.amountDecimal,
              })
            }}
          >
            <option value="">Unlinked / Account Credit</option>
            {customerInvoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.invoice_number} (Due: {formatMoney(inv.due_amount, inv.currency || defaultCurrency)})
              </option>
            ))}
          </Select>
          <Select label="Receipt currency" value={String(currencyId)} onChange={e=>setForm({...form,currency_id:e.target.value,conversion_rate:''})}>
            {currencies.map(c=><option key={c.id} value={c.id}>{c.code}</option>)}
          </Select>
          {foreign&&<Input required type="number" step="any" min="0" label={`${invoice.currency?.code} per unit of receipt currency`}
            value={form.conversion_rate||''} onChange={e=>setForm({...form,conversion_rate:e.target.value})}/>}
          <Input label="Payment Number *" required value={form.payment_number} onChange={(e) => setForm({ ...form, payment_number: e.target.value })} />
          <Input label="Payment Date *" type="date" required value={form.payment_date} onChange={(e) => setForm({ ...form, payment_date: e.target.value })} />
          <Input label="Amount *" type="number" step="0.01" required value={form.amountDecimal} onChange={(e) => setForm({ ...form, amountDecimal: e.target.value })} />
          <Select label="Payment Method" value={form.payment_method_id} onChange={(e) => setForm({ ...form, payment_method_id: e.target.value })}>
            <option value="">Select method</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <div className="md:col-span-2">
            <RichTextEditor label="Notes" value={form.notes} onChange={(html) => setForm({ ...form, notes: html })} />
          </div>
        </div>
      </Card>
    </form>
  )
}
