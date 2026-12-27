import React, { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Save } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select, Textarea } from '../../components/ui/Primitives'
import { ProjectZoomPanel } from '../meets/ProjectZoomPanel'

export function ProjectFormPage() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const toast = useToast()
  const { user, colabStatus } = useAuth()
  const isManager = user?.role === 'super admin' || user?.role === 'company admin'
  const backPath = colabStatus.connected ? '/admin/colab?view=local' : '/admin/colab'

  const [customers, setCustomers] = useState<any[]>([])
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [form, setForm] = useState<any>({
    name: '',
    customer_id: '',
    status: 'ACTIVE',
    description: '',
    scope: '',
    deliverables: '',
    timeline: '',
    terms: '',
    telemetry_enabled: false,
    capture_proofs_enabled: false,
    repository_identifier: '',
    hourly_rate: '',
    uploaded_pdf_name: '',
  })

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data.data || []))
    if (isEdit) {
      api.get(`/projects/${id}`).then((res) => {
        const d = res.data.data
        setForm({
          name: d.name || '',
          customer_id: d.customer_id ? String(d.customer_id) : '',
          status: d.status || 'DRAFT',
          description: d.description || '',
          scope: d.scope || '',
          deliverables: d.deliverables || '',
          timeline: d.timeline || '',
          terms: d.terms || '',
          telemetry_enabled: Boolean(d.telemetry_enabled),
          capture_proofs_enabled: Boolean(d.capture_proofs_enabled),
          repository_identifier: d.repository_identifier || '',
          hourly_rate: d.hourly_rate ? String(d.hourly_rate) : '',
          uploaded_pdf_name: d.uploaded_pdf_name || '',
        })
      })
    }
  }, [id, isEdit])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const fd = new FormData()
      Object.entries(form).forEach(([k, v]) => {
        if (k === 'uploaded_pdf_name') return
        if (v !== null && v !== undefined) fd.append(k, String(v))
      })
      if (pdfFile) fd.append('pdf', pdfFile)

      if (isEdit) {
        await api.put(`/projects/${id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
        toast.success('Project updated')
      } else {
        await api.post('/projects', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
        toast.success('Project created')
      }
      navigate(backPath)
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    }
  }

  return (
    <div className="space-y-6">
    <form onSubmit={handleSubmit} className="space-y-6">
      <PageHeader
        title={isEdit ? 'Edit Project' : 'New Project'}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => navigate(backPath)}>Cancel</Button>
            <Button type="submit"><Save className="w-4 h-4" /> Save Project</Button>
          </>
        }
      />

      <Card className="p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Input label="Project Name *" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Select label="Customer" value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
            <option value="">Select customer (optional)</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="DRAFT">DRAFT</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="COMPLETED">COMPLETED</option>
          </Select>
        </div>

        <Textarea label="Overview / Quote Motivation" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <Textarea label="Scope" rows={3} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} />
        <Textarea label="Deliverables" rows={4} value={form.deliverables} onChange={(e) => setForm({ ...form, deliverables: e.target.value })} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Textarea label="Timeline" rows={3} value={form.timeline} onChange={(e) => setForm({ ...form, timeline: e.target.value })} />
          <Textarea label="Terms & Additional Info" rows={3} value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} />
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Optional Pre-Created PDF (PDF only, max 10MB — overrides generated details PDF)
          </label>
          {form.uploaded_pdf_name && (
            <div className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">Current PDF: {form.uploaded_pdf_name}</div>
          )}
          <input type="file" accept="application/pdf" onChange={(e) => setPdfFile(e.target.files?.[0] || null)} className="block w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-brand-soft file:text-brand-soft hover:file:opacity-90 cursor-pointer" />
        </div>
      </Card>

      <Card className="p-5 sm:p-6 space-y-4">
        <h3 className="text-sm font-bold">Telemetry & Proof-of-Work Settings</h3>
        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input type="checkbox" checked={form.telemetry_enabled} onChange={(e) => setForm({ ...form, telemetry_enabled: e.target.checked })} />
            Enable Telemetry Ingestion
          </label>
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input type="checkbox" checked={form.capture_proofs_enabled} onChange={(e) => setForm({ ...form, capture_proofs_enabled: e.target.checked })} />
            Allow Encrypted Proof Uploads
          </label>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input label="Repository Identifier" placeholder="org/repo" value={form.repository_identifier} onChange={(e) => setForm({ ...form, repository_identifier: e.target.value })} />
          <Input label="Target Hourly Rate" type="number" step="0.01" value={form.hourly_rate} onChange={(e) => setForm({ ...form, hourly_rate: e.target.value })} />
        </div>
      </Card>
    </form>

    {isEdit && isManager && id && (
      <Card className="p-5 sm:p-6">
        <ProjectZoomPanel
          localProjectId={Number(id)}
          colabProjectName={form.name || undefined}
          customerId={form.customer_id ? Number(form.customer_id) : null}
        />
      </Card>
    )}
    </div>
  )
}
