import React, { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, XCircle, Eye, EyeOff, Plus, Trash2, Key, Shield } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select, StatusBadge } from '../../components/ui/Primitives'
import { formatDuration } from '../../utils/format'

export function ProjectTelemetryPage() {
  const { id } = useParams()
  const toast = useToast()
  const [report, setReport] = useState<any>(null)
  const [tab, setTab] = useState<'review' | 'evidence' | 'nodes' | 'client'>('review')
  const [nodeName, setNodeName] = useState('')
  const [nodePlatform, setNodePlatform] = useState('linux')
  const [newNodeToken, setNewNodeToken] = useState<string | null>(null)

  const load = () => {
    api.get(`/projects/${id}/telemetry/report`).then((res) => setReport(res.data))
  }

  useEffect(() => {
    load()
  }, [id])

  const updateSession = async (sessionId: number, patch: any) => {
    try {
      await api.patch(`/projects/${id}/telemetry/sessions/${sessionId}`, patch)
      toast.success('Session updated')
      load()
    } catch (err: any) {
      toast.error('Update blocked', err?.response?.data?.message || err.message)
    }
  }

  const updateArtifact = async (artifactId: number, patch: any) => {
    try {
      await api.patch(`/projects/${id}/telemetry/artifacts/${artifactId}`, patch)
      toast.success('Artifact updated')
      load()
    } catch (err: any) {
      toast.error('Update blocked', err?.response?.data?.message || err.message)
    }
  }

  const createNode = async (e: React.FormEvent) => {
    e.preventDefault()
    const res = await api.post('/telemetry/nodes', { name: nodeName, platform: nodePlatform })
    setNewNodeToken(res.data.token)
    setNodeName('')
    toast.success('Telemetry node created', 'Copy the one-time token now.')
    load()
  }

  const revokeNode = async (nodeId: number) => {
    if (!confirm('Revoke this telemetry node token?')) return
    await api.delete(`/telemetry/nodes/${nodeId}`)
    toast.success('Node revoked')
    load()
  }

  if (!report) return <div className="p-8 text-center text-slate-400">Loading telemetry...</div>

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${report.project.name} — Activity & Telemetry`}
        subtitle={`Range: ${report.range.from} to ${report.range.to} · Private-by-default review workflow`}
      />

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Approved Time</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums mt-1.5 text-slate-900 dark:text-white">{formatDuration(report.metrics.approved_seconds)}</div>
        </Card>
        <Card className="p-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Pending Review</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-amber-600 dark:text-amber-400 mt-1.5">{report.metrics.pending_count}</div>
        </Card>
        <Card className="p-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Client Visible</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-emerald-600 dark:text-emerald-400 mt-1.5">{formatDuration(report.metrics.client_visible_seconds)}</div>
        </Card>
        <Card className="p-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">Active Nodes</div>
          <div className="text-2xl font-bold tracking-[-0.02em] tabular-nums text-brand mt-1.5">{report.metrics.active_nodes}</div>
        </Card>
      </div>

      {/* Daily Activity Chart + Focus Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-6">
          <h3 className="text-sm font-bold mb-4">Daily Approved Hours</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(report.daily_distribution || []).map((d: any) => ({ date: d.date.slice(5), hours: +(d.seconds / 3600).toFixed(2) }))}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="hours" fill="var(--brand-primary)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-5 p-6 space-y-3 text-xs">
          <h3 className="text-sm font-bold">Focus Summary</h3>
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
            <div className="font-bold text-emerald-700 dark:text-emerald-300 uppercase mb-1">Completed</div>
            {(report.focus.completed || []).slice(0, 3).map((c: any, idx: number) => (
              <div key={idx} className="truncate">• {c.title}</div>
            ))}
            {(report.focus.completed || []).length === 0 && <div className="text-slate-400">None approved yet</div>}
          </div>
          <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30">
            <div className="font-bold text-sky-700 dark:text-sky-300 uppercase mb-1">Next Steps</div>
            {(report.focus.next || []).slice(0, 3).map((n: string, idx: number) => <div key={idx}>• {n}</div>)}
            {(report.focus.next || []).length === 0 && <div className="text-slate-400">No next steps recorded</div>}
          </div>
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30">
            <div className="font-bold text-rose-700 dark:text-rose-300 uppercase mb-1">Blocked</div>
            {(report.focus.blocked || []).slice(0, 3).map((b: string, idx: number) => <div key={idx}>• {b}</div>)}
            {(report.focus.blocked || []).length === 0 && <div className="text-slate-400">No blockers</div>}
          </div>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
        {[
          { id: 'review', label: `Work Sessions (${report.sessions.length})` },
          { id: 'evidence', label: `Proof Artifacts (${report.artifacts.length})` },
          { id: 'nodes', label: `Nodes (${report.nodes.length})` },
          { id: 'client', label: 'Client-Safe Preview' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              tab === t.id ? 'bg-brand text-white shadow-xs' : 'surface-card border border-slate-200/85 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'review' && (
        <Card className="p-4 sm:p-5 space-y-3">
          {report.sessions.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">No work sessions captured in this range.</p>
          ) : (
            report.sessions.map((s: any) => (
              <div key={s.id} className="p-4 rounded-xl border border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{s.title}</span>
                    <StatusBadge status={s.review_status} />
                    {s.client_visible && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">Client Visible</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400 mt-1 tabular-nums">
                    {s.node || 'Node'} · {formatDuration(s.duration_seconds)} · {new Date(s.start_time).toLocaleString()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button size="sm" variant="outline" onClick={() => updateSession(s.id, { review_status: 'APPROVED' })}>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Approve
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => updateSession(s.id, { review_status: 'REJECTED' })}>
                    <XCircle className="w-3.5 h-3.5 text-rose-500" /> Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateSession(s.id, { client_visible: !s.client_visible })}
                  >
                    {s.client_visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {s.client_visible ? 'Hide' : 'Client Visible'}
                  </Button>
                </div>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'evidence' && (
        <Card className="p-4 sm:p-5 space-y-3">
          {report.artifacts.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">No proof artifacts uploaded.</p>
          ) : (
            report.artifacts.map((a: any) => (
              <div key={a.id} className="p-4 rounded-xl border border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm flex flex-wrap items-center gap-2">
                    <Shield className="w-4 h-4 text-brand shrink-0" /> <span className="break-all">{a.original_name}</span> <StatusBadge status={a.review_status} />
                  </div>
                  <div className="text-xs text-slate-400 tabular-nums mt-0.5">{a.kind} · {Math.round(a.size_bytes / 1024)} KB</div>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <Button size="sm" variant="outline" onClick={() => updateArtifact(a.id, { review_status: 'APPROVED' })}>Approve</Button>
                  <Button size="sm" variant="outline" onClick={() => updateArtifact(a.id, { client_visible: !a.client_visible })}>
                    {a.client_visible ? 'Hide' : 'Show Client'}
                  </Button>
                </div>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'nodes' && (
        <div className="space-y-4">
          <Card className="p-6">
            <h3 className="text-sm font-bold mb-3 flex items-center gap-2"><Key className="w-4 h-4 text-brand" /> Provision Telemetry Node</h3>
            <form onSubmit={createNode} className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[200px]">
                <Input label="Node Name" required value={nodeName} onChange={(e) => setNodeName(e.target.value)} placeholder="Dev Laptop" />
              </div>
              <Select label="Platform" value={nodePlatform} onChange={(e) => setNodePlatform(e.target.value)}>
                <option value="linux">Linux</option>
                <option value="macos">macOS</option>
                <option value="windows">Windows</option>
                <option value="other">Other</option>
              </Select>
              <Button type="submit"><Plus className="w-4 h-4" /> Create Node</Button>
            </form>
            {newNodeToken && (
              <div className="mt-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs">
                <div className="font-bold text-amber-800 dark:text-amber-200">One-Time Node Token (save now):</div>
                <code className="block mt-1 font-mono break-all select-all">{newNodeToken}</code>
              </div>
            )}
          </Card>

          <Card className="p-4">
            {report.nodes.map((n: any) => (
              <div key={n.id} className="flex items-center justify-between py-3 border-b last:border-0 border-slate-100 dark:border-slate-800 text-sm">
                <div>
                  <span className="font-semibold">{n.name}</span>
                  <span className="ml-2 text-xs text-slate-400">({n.platform})</span>
                  {n.revoked_at && <span className="ml-2 text-xs text-rose-500 font-semibold">REVOKED</span>}
                </div>
                {!n.revoked_at && (
                  <Button size="sm" variant="danger" onClick={() => revokeNode(n.id)}>
                    <Trash2 className="w-3.5 h-3.5" /> Revoke
                  </Button>
                )}
              </div>
            ))}
          </Card>
        </div>
      )}

      {tab === 'client' && (
        <Card className="p-6 space-y-3">
          <h3 className="text-sm font-bold">Client-Safe Report Preview</h3>
          <p className="text-xs text-slate-500">Only APPROVED sessions explicitly marked client-visible appear here.</p>
          <div className="text-lg font-bold">Approved Client Hours: {formatDuration(report.client_preview.approved_seconds)}</div>
          {report.client_preview.sessions.map((s: any) => (
            <div key={s.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-sm">
              <div className="font-semibold">{s.title}</div>
              <div className="text-xs text-slate-400">{formatDuration(s.duration_seconds)}</div>
            </div>
          ))}
        </Card>
      )}
    </div>
  )
}
