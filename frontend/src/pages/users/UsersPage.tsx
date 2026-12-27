import React, { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, Modal, PageHeader, Select } from '../../components/ui/Primitives'

export function UsersPage() {
  const { currentCompany,user } = useAuth()
  const toast = useToast()
  const [users, setUsers] = useState<any[]>([])
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState({ name: '', email: '', phone: '', role: 'billing', password: '' })

  const load = () => {
    api.get('/users').then((res) => setUsers(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const openCreate = () => {
    setEditing(null)
    setForm({ name: '', email: '', phone: '', role: 'billing', password: '' })
    setOpen(true)
  }

  const openEdit = (u: any) => {
    setEditing(u)
    setForm({ name: u.name, email: u.email, phone: u.phone || '', role: u.role==='pending'?'billing':u.role, password: '' })
    setOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (editing) {
      await api.put(`/users/${editing.id}`, form)
      toast.success('User updated')
    } else {
      await api.post('/users', form)
      toast.success('User added')
    }
    setOpen(false)
    load()
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Remove this user from the company?')) return
    try {
      await api.delete(`/users/${id}`)
      toast.success('User removed')
      load()
    } catch (err: any) {
      toast.error('Cannot remove', err?.response?.data?.message || err.message)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Users"
        subtitle="Manage users with access to this company"
        actions={<Button onClick={openCreate}><Plus className="w-4 h-4" /> Add User</Button>}
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[540px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3">Name</th>
                <th className="py-3 px-3">Email</th>
                <th className="py-3 px-3 whitespace-nowrap">Role</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {users.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-sm text-slate-400">
                    No team users found.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 font-semibold text-slate-900 dark:text-white">{u.name}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400">{u.email}</td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-semibold uppercase tracking-[0.04em] text-slate-600 dark:text-slate-300">
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      {u.id!==user?.id && u.role!=='super admin' && (u.role!=='company admin'||user?.role==='super admin') && (
                        <div className="inline-flex items-center gap-0.5">
                          <button type="button" title="Edit user" aria-label={`Edit ${u.name}`} onClick={() => openEdit(u)} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors cursor-pointer">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" title="Remove user" aria-label={`Remove ${u.name}`} onClick={() => handleDelete(u.id)} className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit User' : 'New User'}>
        <form onSubmit={handleSave} className="space-y-4">
          {!editing&&<>
            <Input label="Name for new account" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/>
            <Input label="Email" required type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
            <Input label="Password for new account" type="password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/>
            <p className="text-xs text-slate-500 dark:text-slate-400">For existing accounts, enter only the email address.</p>
          </>}
          <Select label="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {user?.role==='super admin'&&<option value="company admin">Company admin</option>}
            <option value="billing">Billing staff</option>
            <option value="project">Project staff</option>
          </Select>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Save User</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
