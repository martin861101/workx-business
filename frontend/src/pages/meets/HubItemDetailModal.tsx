import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderKanban,
  Link2,
  ListChecks,
  Paperclip,
  PenTool,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  UploadCloud,
  Video,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomHubItem } from '../../types'
import { Button, Card, Modal, Select, StatusBadge, Textarea } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'
import { formatBytes } from '../colab/colabUtils'

type DetailTab = 'content' | 'notes' | 'insights'

export const HUB_KIND_META: Record<
  string,
  { label: string; badgeClass: string; icon: any }
> = {
  canvas: {
    label: 'Canvas Doc',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
    icon: FileSpreadsheet,
  },
  note: {
    label: 'Note / Summary',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
    icon: StickyNote,
  },
  file: {
    label: 'File',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
    icon: Paperclip,
  },
  recording: {
    label: 'Recording',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
    icon: Video,
  },
  transcript: {
    label: 'Transcript',
    badgeClass:
      'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800',
    icon: FileText,
  },
  whiteboard: {
    label: 'Whiteboard',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800',
    icon: PenTool,
  },
  folder: {
    label: 'Folder',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    icon: Folder,
  },
}

export function HubItemDetailModal({
  hubItemId,
  customers,
  onClose,
  onUpdated,
  onSelectMeeting,
}: {
  hubItemId: number | null
  customers: Customer[]
  onClose: () => void
  onUpdated: () => void
  onSelectMeeting?: (meetingId: number) => void
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()

  const [item, setItem] = useState<ZoomHubItem | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<DetailTab>('content')
  const [refreshing, setRefreshing] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [savingLinks, setSavingLinks] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const [customerId, setCustomerId] = useState('')
  const [linkedProject, setLinkedProject] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })
  const [notesDraft, setNotesDraft] = useState('')
  const [contentQuery, setContentQuery] = useState('')

  const loadItem = async (id: number) => {
    setLoading(true)
    try {
      const res = await api.get(`/zoom/hub/items/${id}`)
      const d: ZoomHubItem = res.data.data
      setItem(d)
      setCustomerId(d.customer_id ? String(d.customer_id) : '')
      setLinkedProject({
        project_id: d.project_id ?? null,
        colab_project_slug: d.colab_project_slug ?? null,
        colab_project_name: d.colab_project_name ?? null,
      })
      setNotesDraft(d.user_notes || '')
    } catch (err: any) {
      toast.error('Failed to load Hub item', err?.response?.data?.message || err.message)
      onClose()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (hubItemId) {
      setTab('content')
      setContentQuery('')
      void loadItem(hubItemId)
    } else {
      setItem(null)
    }
  }, [hubItemId])

  const handleSaveLinks = async (override?: {
    customer_id?: number | null
    project_id?: number | null
    colab_project_slug?: string | null
    colab_project_name?: string | null
  }) => {
    if (!item) return
    setSavingLinks(true)
    try {
      const payload = override || {
        customer_id: customerId ? Number(customerId) : null,
        project_id: linkedProject.project_id,
        colab_project_slug: linkedProject.colab_project_slug,
        colab_project_name: linkedProject.colab_project_name,
      }
      await api.patch(`/zoom/hub/items/${item.id}`, payload)
      toast.success('Associations saved')
      await loadItem(item.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSavingLinks(false)
    }
  }

  const handleSaveNotes = async () => {
    if (!item) return
    setSavingNotes(true)
    try {
      await api.patch(`/zoom/hub/items/${item.id}`, { user_notes: notesDraft })
      toast.success('Workx notes saved')
      await loadItem(item.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Failed to save notes', err?.response?.data?.message || err.message)
    } finally {
      setSavingNotes(false)
    }
  }

  const handleRefreshContent = async () => {
    if (!item) return
    setRefreshing(true)
    try {
      const res = await api.post(`/zoom/hub/items/${item.id}/fetch-content`)
      if (res.data?.warning) {
        toast.notify({ type: 'info', title: 'Content refresh notice', message: res.data.warning })
      } else {
        toast.success('Content refreshed from Zoom')
      }
      await loadItem(item.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Refresh failed', err?.response?.data?.message || err.message)
    } finally {
      setRefreshing(false)
    }
  }

  const handleAnalyze = async () => {
    if (!item) return
    setAnalyzing(true)
    try {
      const res = await api.post(`/zoom/hub/items/${item.id}/analyze`)
      const out = res.data?.data
      if (out?.status === 'completed') {
        toast.success('AI analysis complete')
        setTab('insights')
      } else {
        toast.notify({
          type: 'info',
          title: 'AI analysis notice',
          message: out?.error || 'Could not analyze item',
        })
      }
      await loadItem(item.id)
      onUpdated()
    } catch (err: any) {
      toast.error('AI analysis failed', err?.response?.data?.message || err.message)
    } finally {
      setAnalyzing(false)
    }
  }

  const handlePushToColab = async () => {
    if (!item) return
    const targetSlug = linkedProject.colab_project_slug || item.colab_project_slug
    if (!targetSlug) {
      toast.error('Select a Colab project above first before pushing to Colab Files')
      return
    }
    setPushing(true)
    try {
      await api.post(`/zoom/hub/items/${item.id}/push-to-colab`, {
        colab_project_slug: targetSlug,
      })
      toast.success(`Attached to Colab project "${linkedProject.colab_project_name || targetSlug}" Files!`)
      await loadItem(item.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Push to Colab failed', err?.response?.data?.message || err.message)
    } finally {
      setPushing(false)
    }
  }

  const handleDownload = async () => {
    if (!item) return
    setDownloading(true)
    try {
      const res = await api.get(`/zoom/hub/items/${item.id}/download`, { responseType: 'blob' })
      const disp = String(res.headers['content-disposition'] || '')
      const match = disp.match(/filename="([^"]+)"/)
      const filename = match?.[1] || `${item.title || 'zoom-hub-item'}.${item.file_extension || 'md'}`
      const blobUrl = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(blobUrl)
    } catch (err: any) {
      toast.error('Download failed', err?.response?.data?.message || err.message)
    } finally {
      setDownloading(false)
    }
  }

  const handleDelete = async () => {
    if (!item) return
    if (!confirm(`Remove "${item.title}" from Workx Zoom Hub?`)) return
    try {
      await api.delete(`/zoom/hub/items/${item.id}`)
      toast.success('Removed from Hub')
      onUpdated()
      onClose()
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const handleBuildProject = () => {
    if (!item) return
    const qs = new URLSearchParams({ hubItemIds: String(item.id) })
    const targetSlug = linkedProject.colab_project_slug || item.colab_project_slug
    if (targetSlug) {
      qs.set('mode', 'edit')
      qs.set('slug', targetSlug)
    }
    onClose()
    navigate(`/admin/colab/ai?${qs.toString()}`)
  }

  const filteredContentLines = useMemo(() => {
    const raw = String(item?.content_text || '')
    if (!raw) return []
    const lines = raw.split('\n')
    const q = contentQuery.trim().toLowerCase()
    if (!q) return lines
    return lines.filter((l) => l.toLowerCase().includes(q))
  }, [item?.content_text, contentQuery])

  const meta = item ? HUB_KIND_META[item.item_kind] || HUB_KIND_META.file : HUB_KIND_META.file
  const KindIcon = meta.icon
  const suggestedCustomers = item?.suggested_links_json?.customers || []
  const suggestedProjects = item?.suggested_links_json?.projects || []
  const analysis = item?.ai_analysis_json || null
  const canDownload = Boolean(item?.has_content || item?.has_local_file || item?.download_url)

  return (
    <Modal
      open={Boolean(hubItemId)}
      onClose={onClose}
      title={item?.title || 'Zoom Canvas & Hub Item'}
      maxWidth="max-w-5xl"
    >
      {loading || !item ? (
        <div className="py-12 text-center text-sm text-slate-400">Loading Hub item...</div>
      ) : (
        <div className="space-y-5">
          {/* Top Metadata & Primary Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.badgeClass}`}
              >
                <KindIcon className="w-3 h-3" /> {meta.label}
              </span>
              {item.sub_type && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px]">
                  {item.sub_type}
                </span>
              )}
              {item.folder_path && <span>· {item.folder_path}</span>}
              {item.file_size > 0 && <span>· {formatBytes(item.file_size)}</span>}
              {item.owner_name && <span>· {item.owner_name}</span>}
              {item.zoom_modified_at && (
                <span className="tabular-nums">
                  · {new Date(item.zoom_modified_at).toLocaleString()}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {item.web_url && (
                <a href={item.web_url} target="_blank" rel="noopener noreferrer">
                  <Button size="sm" variant="outline">
                    <ExternalLink className="w-3.5 h-3.5" /> Open in Zoom
                  </Button>
                </a>
              )}
              {canDownload && (
                <Button size="sm" variant="outline" onClick={handleDownload} disabled={downloading}>
                  <Download className="w-3.5 h-3.5" /> {downloading ? '...' : 'Download'}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={handleRefreshContent} disabled={refreshing}>
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button size="sm" variant="outline" onClick={handleAnalyze} disabled={analyzing}>
                <Sparkles className={`w-3.5 h-3.5 text-brand ${analyzing ? 'animate-pulse' : ''}`} />
                {analyzing ? 'Analyzing...' : 'AI Extract'}
              </Button>
              {colabStatus.connected && (
                <Button size="sm" onClick={handleBuildProject}>
                  <Sparkles className="w-3.5 h-3.5" />
                  {item.colab_project_slug ? 'Add to Project' : 'Build AI Project'}
                </Button>
              )}
            </div>
          </div>

          {/* Client & Project Association Card */}
          <Card className="p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-brand" /> Client &amp; Project Association
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {item.synced_to_colab_file_id && item.colab_project_slug && (
                  <Link
                    to={`/admin/colab/workspace/${item.colab_project_slug}`}
                    onClick={onClose}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> In Colab Files
                  </Link>
                )}
                {colabStatus.connected && (linkedProject.colab_project_slug || item.colab_project_slug) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pushing}
                    onClick={handlePushToColab}
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-brand" />
                    {pushing ? 'Pushing...' : 'Push to Colab Files'}
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <Select
                  label="Workx Client"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  <option value="">No client linked</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-5">
                <ProjectLinkSelect
                  label="Workx / Colab Project"
                  customerId={customerId || null}
                  value={linkedProject}
                  onChange={setLinkedProject}
                />
              </div>
              <div className="md:col-span-2">
                <Button
                  type="button"
                  size="sm"
                  className="w-full min-h-[40px]"
                  disabled={savingLinks}
                  onClick={() => handleSaveLinks()}
                >
                  {savingLinks ? 'Saving...' : 'Save Link'}
                </Button>
              </div>
            </div>

            {(suggestedCustomers.length > 0 || suggestedProjects.length > 0) && (
              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Suggested Associations:
                </div>
                <div className="flex flex-wrap gap-2">
                  {suggestedCustomers
                    .filter((sc) => sc.id !== item.customer_id)
                    .map((sc) => (
                      <button
                        key={`sc-${sc.id}`}
                        type="button"
                        onClick={() =>
                          handleSaveLinks({
                            customer_id: sc.id,
                            project_id: linkedProject.project_id,
                            colab_project_slug: linkedProject.colab_project_slug,
                            colab_project_name: linkedProject.colab_project_name,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-brand/30 bg-brand-soft/60 text-xs font-medium text-brand-soft hover:bg-brand-soft transition cursor-pointer"
                        title={sc.reasons.join(' · ')}
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>Link Client: {sc.name}</span>
                        <span className="text-[10px] opacity-80">({sc.confidence}%)</span>
                      </button>
                    ))}
                  {suggestedProjects
                    .filter((sp) =>
                      sp.kind === 'colab'
                        ? sp.slug !== item.colab_project_slug
                        : sp.id !== item.project_id
                    )
                    .map((sp) => (
                      <button
                        key={`sp-${sp.kind}-${sp.slug || sp.id}`}
                        type="button"
                        onClick={() =>
                          handleSaveLinks({
                            customer_id: customerId ? Number(customerId) : sp.customer_id || null,
                            project_id: sp.kind === 'local' ? sp.id || null : null,
                            colab_project_slug: sp.kind === 'colab' ? sp.slug || null : null,
                            colab_project_name: sp.kind === 'colab' ? sp.name : null,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-300/70 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/35 text-xs font-medium text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 transition cursor-pointer"
                        title={sp.reasons.join(' · ')}
                      >
                        <FolderKanban className="w-3.5 h-3.5" />
                        <span>
                          Link {sp.kind === 'colab' ? 'Colab' : 'Project'}: {sp.name}
                        </span>
                        <span className="text-[10px] opacity-80">({sp.confidence}%)</span>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </Card>

          {/* Sub-tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'content', label: `Content${item.has_content ? '' : ' (None)'}`, icon: FileText },
                  { id: 'notes', label: 'Notes & Metadata', icon: StickyNote },
                  { id: 'insights', label: 'AI Insights', icon: ListChecks },
                ] as Array<{ id: DetailTab; label: string; icon: any }>
              ).map((t) => {
                const Icon = t.icon
                const active = tab === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-brand text-white shadow-xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              onClick={handleDelete}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-500 hover:text-rose-600 px-2 py-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove
            </button>
          </div>

          {/* TAB 1: CONTENT PREVIEW */}
          {tab === 'content' && (
            <div className="space-y-3">
              {item.content_error && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{item.content_error}</span>
                </div>
              )}

              {item.content_text ? (
                <Card className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={contentQuery}
                        onChange={(e) => setContentQuery(e.target.value)}
                        placeholder="Filter lines in document..."
                        className="w-full min-h-[34px] pl-8 pr-3 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(item.content_text || '')
                        toast.success('Content copied')
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </Button>
                  </div>
                  <pre className="max-h-[420px] overflow-y-auto p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
                    {filteredContentLines.join('\n') || 'No lines match your filter.'}
                  </pre>
                </Card>
              ) : (
                <Card className="p-6 text-center space-y-3">
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    {item.item_kind === 'recording'
                      ? 'Video / Audio Recording Asset'
                      : item.item_kind === 'whiteboard'
                      ? 'Zoom Whiteboard Asset'
                      : item.content_format === 'binary'
                      ? `Binary File (${(item.file_extension || 'FILE').toUpperCase()})`
                      : 'No extracted text content cached yet'}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    {item.content_format === 'binary' && ['pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp'].includes(String(item.file_extension || '').toLowerCase())
                      ? 'This file can be sent directly to Gemini in the AI Project Builder as a binary document, pushed to Colab Files, or downloaded.'
                      : 'Open it in Zoom, click Refresh to export text content (requires Hub/Docs content scopes), or add Workx notes in the Notes tab to feed into AI project builds.'}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {item.web_url && (
                      <a href={item.web_url} target="_blank" rel="noopener noreferrer">
                        <Button size="sm" variant="outline">
                          <ExternalLink className="w-3.5 h-3.5" /> Open in Zoom
                        </Button>
                      </a>
                    )}
                    <Button size="sm" variant="outline" onClick={handleRefreshContent} disabled={refreshing}>
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                      Fetch Content from Zoom
                    </Button>
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* TAB 2: NOTES & METADATA */}
          {tab === 'notes' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Textarea
                  label="Workx Notes (automatically included in AI Project Builds)"
                  rows={5}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Add context, client decisions, scope notes, or annotations for this Canvas doc, file, or recording..."
                />
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" disabled={savingNotes} onClick={handleSaveNotes}>
                    {savingNotes ? 'Saving...' : 'Save Notes'}
                  </Button>
                </div>
              </div>

              <Card className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-400 font-semibold">Source</div>
                  <div className="font-mono mt-0.5">{item.source_api}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-semibold">Zoom External ID</div>
                  <div className="font-mono mt-0.5 break-all">{item.zoom_external_id}</div>
                </div>
                {item.meeting && (
                  <div className="sm:col-span-2">
                    <div className="text-slate-400 font-semibold">Source Meeting</div>
                    {onSelectMeeting ? (
                      <button
                        type="button"
                        onClick={() => {
                          onClose()
                          onSelectMeeting(item.meeting!.id)
                        }}
                        className="text-brand font-semibold hover:underline mt-0.5 cursor-pointer"
                      >
                        {item.meeting.topic} →
                      </button>
                    ) : (
                      <Link
                        to={`/admin/meets/${item.meeting.id}`}
                        onClick={onClose}
                        className="text-brand font-semibold hover:underline mt-0.5 inline-block"
                      >
                        {item.meeting.topic} →
                      </Link>
                    )}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* TAB 3: AI INSIGHTS */}
          {tab === 'insights' && (
            <div className="space-y-4">
              {item.ai_analysis_error && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{item.ai_analysis_error}</span>
                </div>
              )}

              {!analysis ? (
                <Card className="p-8 text-center space-y-3">
                  <div className="text-xs text-slate-500">
                    No AI extraction run for this Hub item yet. Click <strong>AI Extract</strong> to extract decisions, requirements, deliverables, and action items via Colab Gemini, or jump straight into the AI Project Builder.
                  </div>
                  <div className="flex justify-center gap-2">
                    <Button size="sm" variant="outline" onClick={handleAnalyze} disabled={analyzing}>
                      <Sparkles className="w-3.5 h-3.5 text-brand" /> Run AI Extract
                    </Button>
                    {colabStatus.connected && (
                      <Button size="sm" onClick={handleBuildProject}>
                        <Sparkles className="w-3.5 h-3.5" /> Build AI Project
                      </Button>
                    )}
                  </div>
                </Card>
              ) : (
                <div className="space-y-3">
                  <Card className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {analysis.suggested_project_name || item.title}
                      </div>
                      <StatusBadge status={item.ai_analysis_status} />
                    </div>
                    {analysis.executive_summary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {analysis.executive_summary}
                      </p>
                    )}
                  </Card>

                  {(
                    [
                      ['Decisions', analysis.decisions],
                      ['Requirements', analysis.requirements],
                      ['Deliverables', analysis.deliverables],
                      ['Scope Changes', analysis.scope_changes],
                      ['Action Items', analysis.action_items],
                    ] as Array<[string, any[]]>
                  )
                    .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
                    .map(([heading, arr]) => (
                      <Card key={heading} className="p-4 space-y-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-brand">
                          {heading} ({arr.length})
                        </div>
                        <ul className="space-y-1.5 text-xs">
                          {arr.map((entry: any, idx: number) => (
                            <li
                              key={idx}
                              className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-0.5"
                            >
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {entry.title}
                              </div>
                              {entry.detail && (
                                <div className="text-slate-500 dark:text-slate-400">
                                  {entry.detail}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      </Card>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
