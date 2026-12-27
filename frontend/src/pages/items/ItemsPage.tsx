import React, { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, Modal, PageHeader, Select, Textarea } from '../../components/ui/Primitives'
import { centsToDecimal, decimalToCents, formatMoney } from '../../utils/format'

export function ItemsPage() {
  const { defaultCurrency, currentCompany } = useAuth()
  const toast = useToast()
  const [items, setItems] = useState<any[]>([])
  const [units, setUnits] = useState<any[]>([])
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState({ name: '', description: '', price: '0.00', unit_id: '' })

  const load = () => {
    api.get('/items').then((res) => setItems(res.data.data || []))
    api.get('/units').then((res) => setUnits(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const openCreate = () => {
    setEditing(null)
    setForm({ name: '', description: '', price: '0.00', unit_id: '' })
    setModalOpen(true)
  }

  const openEdit = (item: any) => {
    setEditing(item)
    setForm({
      name: item.name || '',
      description: item.description || '',
      price: centsToDecimal(item.price),
      unit_id: item.unit_id ? String(item.unit_id) : '',
    })
    setModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const payload = {
      name: form.name,
      description: form.description,
      price: decimalToCents(form.price),
      unit_id: form.unit_id ? Number(form.unit_id) : null,
      currency_id: defaultCurrency?.id || 4,
    }
    if (editing) {
      await api.put(`/items/${editing.id}`, payload)
      toast.success('Item updated')
    } else {
      await api.post('/items', payload)
      toast.success('Item created')
    }
    setModalOpen(false)
    load()
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this item?')) return
    await api.delete(`/items/${id}`)
    toast.success('Item deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Items & Services"
        subtitle="Manage reusable line items and pricing"
        actions={
          <Button onClick={openCreate}>
            <Plus className="w-4 h-4" /> Add Item
          </Button>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[580px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3">Name</th>
                <th className="py-3 px-3">Description</th>
                <th className="py-3 px-3 whitespace-nowrap">Unit</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Price</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-400">
                    No catalog items yet. Add one to reuse on quotes and invoices.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 font-semibold text-slate-900 dark:text-white">{item.name}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 max-w-md truncate">{item.description || '—'}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{item.unit_name || '—'}</td>
                    <td className="py-3.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">{formatMoney(item.price, defaultCurrency)}</td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button type="button" title="Edit item" aria-label={`Edit ${item.name}`} onClick={() => openEdit(item)} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors cursor-pointer">
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button type="button" title="Delete item" aria-label={`Delete ${item.name}`} onClick={() => handleDelete(item.id)} className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Item' : 'New Item'}>
        <form onSubmit={handleSave} className="space-y-4">
          <Input label="Item Name *" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Price" type="number" step="0.01" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            <Select label="Unit" value={form.unit_id} onChange={(e) => setForm({ ...form, unit_id: e.target.value })}>
              <option value="">None</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </Select>
          </div>
          <Textarea label="Description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit">Save Item</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
