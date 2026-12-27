import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Save, X, Plus } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select } from '../../components/ui/Primitives'

export function CustomerFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const toast = useToast()
  const { currencies, defaultCurrency } = useAuth()
  const [countries, setCountries] = useState<any[]>([])
  const [customFieldDefs, setCustomFieldDefs] = useState<any[]>([])
  const [customFieldVals, setCustomFieldVals] = useState<Record<number, any>>({})

  const [form, setForm] = useState<any>({
    name: '',
    contact_name: '',
    email: '',
    phone: '',
    website: '',
    prefix: '',
    currency_id: defaultCurrency?.id || 4,
    enable_portal: false,
    password: '',
    additional_email_recipients: [] as string[],
    billing: { name: '', address_street_1: '', address_street_2: '', city: '', state: '', zip: '', country_id: 202, phone: '' },
    shipping: { name: '', address_street_1: '', address_street_2: '', city: '', state: '', zip: '', country_id: 202, phone: '' },
  })
  const [newRecipient, setNewRecipient] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get('/countries').then((res) => setCountries(res.data.countries || []))
    api.get('/custom-fields', { params: { type: 'Customer' } }).then((res) => {
      setCustomFieldDefs(res.data.data || [])
    })
    if (isEdit) {
      api.get(`/customers/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          name: d.name || '',
          contact_name: d.contact_name || '',
          email: d.email || '',
          phone: d.phone || '',
          website: d.website || '',
          prefix: d.prefix || '',
          currency_id: d.currency_id || defaultCurrency?.id || 4,
          enable_portal: Boolean(d.enable_portal),
          password: '',
          additional_email_recipients: Array.isArray(d.additional_email_recipients)
            ? d.additional_email_recipients
            : [],
          billing: d.billing || { name: '', address_street_1: '', address_street_2: '', city: '', state: '', zip: '', country_id: 202, phone: '' },
          shipping: d.shipping || { name: '', address_street_1: '', address_street_2: '', city: '', state: '', zip: '', country_id: 202, phone: '' },
        })
        const map: Record<number, any> = {}
        for (const f of d.fields || []) {
          map[f.custom_field_id] = f.defaultAnswer ?? ''
        }
        setCustomFieldVals(map)
      })
    }
  }, [id, isEdit])

  const addRecipient = () => {
    const email = newRecipient.trim()
    if (!email) return
    if (!form.additional_email_recipients.includes(email)) {
      setForm({
        ...form,
        additional_email_recipients: [...form.additional_email_recipients, email],
      })
    }
    setNewRecipient('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...form,
        customFields: customFieldDefs.map((cf) => ({
          id: cf.id,
          type: cf.type,
          value: customFieldVals[cf.id] ?? null,
        })),
      }
      if (isEdit) {
        await api.put(`/customers/${id}`, payload)
        toast.success('Customer updated')
      } else {
        await api.post('/customers', payload)
        toast.success('Customer created')
      }
      navigate('/admin/customers')
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Customer' : 'New Customer'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate('/admin/customers')}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Customer'}
            </Button>
          </>
        }
      />

      <Card className="p-5 sm:p-6 space-y-5">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Basic Information</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="Display Name *"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            label="Primary Contact Name"
            value={form.contact_name}
            onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
          />
          <Input
            label="Email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <Input
            label="Phone"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <Select
            label="Primary Currency"
            value={form.currency_id}
            onChange={(e) => setForm({ ...form, currency_id: Number(e.target.value) })}
          >
            {currencies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name} ({c.symbol})
              </option>
            ))}
          </Select>
          <Input
            label="Website"
            value={form.website}
            onChange={(e) => setForm({ ...form, website: e.target.value })}
          />
        </div>

        {/* Additional Email Recipients */}
        <div className="pt-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Additional Email Recipients (CC on Invoices & Quotes)
          </label>
          <div className="flex flex-wrap gap-2 mb-2">
            {form.additional_email_recipients.map((em: string) => (
              <span
                key={em}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-soft text-brand-soft text-xs font-medium"
              >
                {em}
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      additional_email_recipients: form.additional_email_recipients.filter(
                        (x: string) => x !== em
                      ),
                    })
                  }
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row gap-2 max-w-md">
            <input
              type="email"
              value={newRecipient}
              onChange={(e) => setNewRecipient(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addRecipient())}
              placeholder="accounts@client.com"
              className="flex-1 min-h-[40px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
            />
            <Button type="button" variant="outline" size="sm" onClick={addRecipient}>
              <Plus className="w-4 h-4" /> Add
            </Button>
          </div>
        </div>

        {/* Portal Access */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-4">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={form.enable_portal}
              onChange={(e) => setForm({ ...form, enable_portal: e.target.checked })}
            />
            Enable Customer Portal Access
          </label>
          {form.enable_portal && (
            <div className="flex-1 max-w-xs">
              <Input
                label={isEdit ? 'New Portal Password (optional)' : 'Portal Password'}
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
          )}
        </div>
      </Card>

      {/* Custom Fields (e.g. Company Registration & VAT Number) */}
      {customFieldDefs.length > 0 && (
        <Card className="p-6 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Custom Fields</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {customFieldDefs.map((cf) => (
              <Input
                key={cf.id}
                label={cf.label || cf.name}
                placeholder={cf.placeholder || ''}
                value={customFieldVals[cf.id] ?? ''}
                onChange={(e) =>
                  setCustomFieldVals({ ...customFieldVals, [cf.id]: e.target.value })
                }
              />
            ))}
          </div>
        </Card>
      )}

      {/* Addresses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {(['billing', 'shipping'] as const).map((kind) => (
          <Card key={kind} className="p-6 space-y-4">
            <h3 className="text-sm font-bold capitalize text-slate-900 dark:text-white">
              {kind} Address
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Address Name"
                value={form[kind]?.name || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], name: e.target.value } })
                }
              />
              <Input
                label="Phone"
                value={form[kind]?.phone || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], phone: e.target.value } })
                }
              />
              <Input
                label="Street 1"
                value={form[kind]?.address_street_1 || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], address_street_1: e.target.value } })
                }
              />
              <Input
                label="Street 2"
                value={form[kind]?.address_street_2 || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], address_street_2: e.target.value } })
                }
              />
              <Input
                label="City"
                value={form[kind]?.city || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], city: e.target.value } })
                }
              />
              <Input
                label="State / Province"
                value={form[kind]?.state || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], state: e.target.value } })
                }
              />
              <Input
                label="Zip / Postal Code"
                value={form[kind]?.zip || ''}
                onChange={(e) =>
                  setForm({ ...form, [kind]: { ...form[kind], zip: e.target.value } })
                }
              />
              <Select
                label="Country"
                value={form[kind]?.country_id || ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    [kind]: { ...form[kind], country_id: Number(e.target.value) || null },
                  })
                }
              >
                <option value="">Select country</option>
                {countries.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
          </Card>
        ))}
      </div>
    </form>
  )
}
