import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, FileDown, Pencil, Activity, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'

export function ProjectsPage() {
  const { currentCompany } = useAuth()
  const toast = useToast()
  const [projects, setProjects] = useState<any[]>([])

  const load = () => {
    api.get('/projects').then((res) => setProjects(res.data.data || []))
  }

  useEffect(() => {
    load()
  }, [currentCompany?.id])

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this project? Linked estimates will be preserved.')) return
    await api.delete(`/projects/${id}`)
    toast.success('Project deleted')
    load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        subtitle="Manage project proposals, uploaded PDF specs, and work telemetry"
        actions={
          <Link to="/admin/projects/create">
            <Button><Plus className="w-4 h-4" /> New Project</Button>
          </Link>
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 sm:px-3">Project Name</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 whitespace-nowrap">Telemetry</th>
                <th className="py-3 px-3 whitespace-nowrap">Spec PDF</th>
                <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {projects.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">No projects yet.</td></tr>
              ) : (
                projects.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                    <td className="py-3.5 px-4 sm:px-3 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                    <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400">{p.customer?.name || '—'}</td>
                    <td className="py-3.5 px-3 whitespace-nowrap"><StatusBadge status={p.status} /></td>
                    <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                      {p.telemetry_enabled ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80 font-semibold">
                          Enabled
                        </span>
                      ) : (
                        <span className="text-slate-400">Off</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                      {p.uploaded_pdf_name ? p.uploaded_pdf_name : 'Generated'}
                    </td>
                    <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <Link
                          to={`/admin/projects/${p.id}/activity`}
                          title="Activity & Telemetry"
                          aria-label={`Activity for ${p.name}`}
                          className="p-2 rounded-lg hover:bg-brand-soft text-brand transition-colors"
                        >
                          <Activity className="w-4 h-4" />
                        </Link>
                        <a
                          href={`/projects/pdf/${p.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`}
                          target="_blank"
                          rel="noreferrer"
                          title="View PDF"
                          aria-label={`View PDF for ${p.name}`}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                        >
                          <FileDown className="w-4 h-4" />
                        </a>
                        <Link
                          to={`/admin/projects/${p.id}/edit`}
                          title="Edit project"
                          aria-label={`Edit ${p.name}`}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                        >
                          <Pencil className="w-4 h-4" />
                        </Link>
                        <button
                          type="button"
                          title="Delete project"
                          aria-label={`Delete ${p.name}`}
                          onClick={() => handleDelete(p.id)}
                          className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"
                        >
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
    </div>
  )
}
