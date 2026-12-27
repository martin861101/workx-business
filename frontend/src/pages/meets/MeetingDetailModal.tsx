import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FolderKanban,
  Link2,
  ListChecks,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  Video,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomActionItem, ZoomMeeting } from '../../types'
import { Button, Card, Input, Modal, Select, StatusBadge, Textarea } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'

type DetailTab = 'summary' | 'insights' | 'transcript' | 'participants' | 'chat'

const ITEM_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  action_item: {
    label: 'Action Item',
    color: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
  },
  decision: {
    label: 'Decision',
    color: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
  },
  requirement: {
    label: 'Requirement',
    color: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800',
  },
  deliverable: {
    label: 'Deliverable',
    color: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800',
  },
  scope_change: {
    label: 'Scope Change',
    color: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
}

export function MeetingDetailModal({
  meetingId,
  customers,
  onClose,
  onUpdated,
}: {
  meetingId: number | null
  customers: Customer[]
  onClose: () => void
  onUpdated: () => void
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()

  const [meeting, setMeeting] = useState<ZoomMeeting | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<DetailTab>('summary')
  const [syncing, setSyncing] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [savingLinks, setSavingLinks] = useState(false)
  const [savingNotes, setSavingNotes] = useState(false)

  // Editable link & notes state
  const [customerId, setCustomerId] = useState('')
  const [linkedProject, setLinkedProject] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })
  const [notesDraft, setNotesDraft] = useState('')

  // Transcript search
  const [transcriptQuery, setTranscriptQuery] = useState('')

  // Action items selection & quick add
  const [selectedItemIds, setSelectedItemIds] = useState<number[]>([])
  const [approvingId, setApprovingId] = useState<number | 'bulk' | null>(null)
  const [newItemTitle, setNewItemTitle] = useState('')
  const [newItemType, setNewItemType] = useState<ZoomActionItem['item_type']>('action_item')
  const [targetProjectForApproval, setTargetProjectForApproval] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })

  const loadMeeting = async (id: number) => {
    setLoading(true)
    try {
      const res = await api.get(`/zoom/meetings/${id}`)
      const m: ZoomMeeting = res.data.data
      setMeeting(m)
      setCustomerId(m.customer_id ? String(m.customer_id) : '')
      const projVal: LinkedProjectValue = {
        project_id: m.project_id ?? null,
        colab_project_slug: m.colab_project_slug ?? null,
        colab_project_name: m.colab_project_name ?? null,
      }
      setLinkedProject(projVal)
      setTargetProjectForApproval(projVal)
      setNotesDraft(m.ai_notes || '')
      setSelectedItemIds([])
    } catch (err: any) {
      toast.error('Failed to load meeting', err?.response?.data?.message || err.message)
      onClose()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (meetingId) {
      setTab('summary')
      void loadMeeting(meetingId)
    } else {
      setMeeting(null)
    }
  }, [meetingId])

  const handleSaveLinks = async (override?: {
    customer_id?: number | null
    project_id?: number | null
    colab_project_slug?: string | null
    colab_project_name?: string | null
  }) => {
    if (!meeting) return
    setSavingLinks(true)
    try {
      const payload = override || {
        customer_id: customerId ? Number(customerId) : null,
        project_id: linkedProject.project_id,
        colab_project_slug: linkedProject.colab_project_slug,
        colab_project_name: linkedProject.colab_project_name,
      }
      await api.patch(`/zoom/meetings/${meeting.id}`, payload)
      toast.success('Meeting associations saved')
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Failed to link meeting', err?.response?.data?.message || err.message)
    } finally {
      setSavingLinks(false)
    }
  }

  const handleSaveNotes = async () => {
    if (!meeting) return
    setSavingNotes(true)
    try {
      await api.patch(`/zoom/meetings/${meeting.id}`, { ai_notes: notesDraft })
      toast.success('Meeting notes saved')
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Failed to save notes', err?.response?.data?.message || err.message)
    } finally {
      setSavingNotes(false)
    }
  }

  const handleSyncOne = async () => {
    if (!meeting) return
    setSyncing(true)
    try {
      const res = await api.post(`/zoom/meetings/${meeting.id}/sync`)
      toast.success('Meeting refreshed from Zoom')
      if (Array.isArray(res.data?.warnings) && res.data.warnings.length > 0) {
        toast.notify({ type: 'info', title: 'Sync notes', message: res.data.warnings[0] })
      }
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Refresh failed', err?.response?.data?.message || err.message)
    } finally {
      setSyncing(false)
    }
  }

  const handleAnalyze = async () => {
    if (!meeting) return
    setAnalyzing(true)
    try {
      const res = await api.post(`/zoom/meetings/${meeting.id}/analyze`)
      const out = res.data?.data
      if (out?.status === 'completed') {
        toast.success(`AI extracted ${out.itemsCreated || 0} item(s)`)
        setTab('insights')
      } else {
        toast.notify({
          type: 'info',
          title: 'AI analysis notice',
          message: out?.error || 'Completed with no new items',
        })
      }
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('AI analysis failed', err?.response?.data?.message || err.message)
    } finally {
      setAnalyzing(false)
    }
  }

  const handleLaunchExternal = async () => {
    if (!meeting) return
    try {
      const res = await api.post(`/zoom/meetings/${meeting.id}/launch-url`)
      const url = res.data?.launch_url || meeting.join_url
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer')
      } else {
        toast.error('No external Zoom link available for this meeting')
      }
    } catch {
      if (meeting.join_url) window.open(meeting.join_url, '_blank', 'noopener,noreferrer')
    }
  }

  const handleGenerateProject = () => {
    if (!meeting) return
    const qs = new URLSearchParams({ meetingId: String(meeting.id) })
    if (meeting.colab_project_slug) {
      qs.set('mode', 'edit')
      qs.set('slug', meeting.colab_project_slug)
    }
    onClose()
    navigate(`/admin/colab/ai?${qs.toString()}`)
  }

  const handleAddManualItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!meeting || !newItemTitle.trim()) return
    try {
      await api.post(`/zoom/meetings/${meeting.id}/action-items`, {
        title: newItemTitle.trim(),
        item_type: newItemType,
      })
      setNewItemTitle('')
      toast.success('Item added')
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Failed to add item', err?.response?.data?.message || err.message)
    }
  }

  const handleApproveItem = async (item: ZoomActionItem, convertToTask: boolean) => {
    setApprovingId(item.id)
    try {
      await api.post(`/zoom/action-items/${item.id}/approve`, {
        convert_to_task: convertToTask,
        target_colab_project_slug: convertToTask ? targetProjectForApproval.colab_project_slug : null,
        target_project_id: convertToTask ? targetProjectForApproval.project_id : null,
      })
      toast.success(convertToTask ? 'Approved & added to project!' : 'Item approved')
      if (meeting) await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Approval failed', err?.response?.data?.message || err.message)
    } finally {
      setApprovingId(null)
    }
  }

  const handleRejectItem = async (itemId: number) => {
    try {
      await api.post(`/zoom/action-items/${itemId}/reject`)
      toast.success('Item dismissed')
      if (meeting) await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Dismiss failed', err?.response?.data?.message || err.message)
    }
  }

  const handleBulkApprove = async (convertToTask: boolean) => {
    if (!meeting || selectedItemIds.length === 0) return
    setApprovingId('bulk')
    try {
      const res = await api.post(`/zoom/meetings/${meeting.id}/action-items/approve-bulk`, {
        item_ids: selectedItemIds,
        convert_to_task: convertToTask,
        target_colab_project_slug: convertToTask ? targetProjectForApproval.colab_project_slug : null,
        target_project_id: convertToTask ? targetProjectForApproval.project_id : null,
      })
      toast.success(
        `Approved ${res.data?.approved_count || selectedItemIds.length} item(s)${
          convertToTask ? ' and added to project' : ''
        }`
      )
      await loadMeeting(meeting.id)
      onUpdated()
    } catch (err: any) {
      toast.error('Bulk approval failed', err?.response?.data?.message || err.message)
    } finally {
      setApprovingId(null)
    }
  }

  const filteredTranscriptLines = useMemo(() => {
    const lines = String(meeting?.transcript_text || '').split('\n').filter(Boolean)
    const q = transcriptQuery.trim().toLowerCase()
    if (!q) return lines
    return lines.filter((line) => line.toLowerCase().includes(q))
  }, [meeting?.transcript_text, transcriptQuery])

  const actionItems = meeting?.action_items || []
  const pendingItems = actionItems.filter((i) => i.approval_status === 'pending')
  const participants = Array.isArray(meeting?.participants_json) ? meeting.participants_json : []
  const recordings = Array.isArray(meeting?.recording_files_json) ? meeting.recording_files_json : []
  const chatMessages = meeting?.meeting_chat_messages || []
  const suggestedCustomers = meeting?.suggested_links_json?.customers || []
  const suggestedProjects = meeting?.suggested_links_json?.projects || []
  const hasApprovalTarget = Boolean(
    targetProjectForApproval.colab_project_slug || targetProjectForApproval.project_id
  )

  return (
    <Modal
      open={Boolean(meetingId)}
      onClose={onClose}
      title={meeting?.topic || 'Meeting Details'}
      maxWidth="max-w-5xl"
    >
      {loading || !meeting ? (
        <div className="py-12 text-center text-sm text-slate-400">Loading meeting details...</div>
      ) : (
        <div className="space-y-5">
          {/* Top Metadata & Primary Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <StatusBadge status={meeting.status} />
              {meeting.start_time && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Clock className="w-3.5 h-3.5" />
                  {new Date(meeting.start_time).toLocaleString()}
                </span>
              )}
              {meeting.duration_minutes ? <span>· {meeting.duration_minutes} min</span> : null}
              <span>· {meeting.participant_count || participants.length} participants</span>
              {meeting.host_email && <span>· Host: {meeting.host_email}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {meeting.join_url && (
                <Button size="sm" variant="outline" onClick={handleLaunchExternal}>
                  <ExternalLink className="w-3.5 h-3.5" /> Open in Zoom
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={handleSyncOne} disabled={syncing}>
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Refresh'}
              </Button>
              <Button size="sm" variant="outline" onClick={handleAnalyze} disabled={analyzing}>
                <Sparkles className={`w-3.5 h-3.5 text-brand ${analyzing ? 'animate-pulse' : ''}`} />
                {analyzing ? 'Analyzing...' : 'Run AI Analysis'}
              </Button>
              {colabStatus.connected && (
                <Button size="sm" onClick={handleGenerateProject}>
                  <Sparkles className="w-3.5 h-3.5" />
                  {meeting.colab_project_slug ? 'Add Scope to Project' : 'Generate Project'}
                </Button>
              )}
            </div>
          </div>

          {/* Client & Project Association + Suggestions */}
          <Card className="p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-brand" /> Client &amp; Project Association
              </div>
              {meeting.generated_colab_project_slug && (
                <Link
                  to={`/admin/colab/workspace/${meeting.generated_colab_project_slug}`}
                  onClick={onClose}
                  className="text-xs font-semibold text-brand hover:underline inline-flex items-center gap-1"
                >
                  <FolderKanban className="w-3.5 h-3.5" /> Generated Colab Project:{' '}
                  {meeting.colab_project_name || meeting.generated_colab_project_slug}
                </Link>
              )}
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
                  Suggested Associations (based on participants &amp; meeting content):
                </div>
                <div className="flex flex-wrap gap-2">
                  {suggestedCustomers
                    .filter((sc) => sc.id !== meeting.customer_id)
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
                        ? sp.slug !== meeting.colab_project_slug
                        : sp.id !== meeting.project_id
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
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-300/70 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/35 text-xs font-medium text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 transition cursor-pointer"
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

          {/* Detail Sub-tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            {(
              [
                { id: 'summary', label: 'Summary & Notes', icon: FileText },
                {
                  id: 'insights',
                  label: `AI Insights & Approvals (${pendingItems.length}/${actionItems.length})`,
                  icon: ListChecks,
                },
                {
                  id: 'transcript',
                  label: `Transcript${meeting.has_transcript ? '' : ' (None)'}`,
                  icon: FileText,
                },
                { id: 'participants', label: `Participants (${participants.length})`, icon: Users },
                { id: 'chat', label: `Meeting Chat (${chatMessages.length})`, icon: MessageSquare },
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

          {/* TAB 1: SUMMARY, NOTES & RECORDINGS */}
          {tab === 'summary' && (
            <div className="space-y-4">
              {meeting.has_ai_summary ? (
                <Card className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-brand" />
                      {meeting.ai_summary_title || 'Zoom AI Companion Summary'}
                    </h4>
                  </div>
                  {meeting.ai_summary_overview && (
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {meeting.ai_summary_overview}
                    </p>
                  )}
                  {Array.isArray(meeting.ai_summary_details_json) &&
                    meeting.ai_summary_details_json.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {meeting.ai_summary_details_json.map((sec, idx) => (
                          <div key={idx} className="text-xs space-y-0.5">
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {sec.label}
                            </div>
                            <div className="text-slate-600 dark:text-slate-300 leading-relaxed">
                              {sec.summary}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                </Card>
              ) : (
                <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                  No Zoom AI Companion summary is available for this meeting yet. Ensure Zoom AI Companion Meeting Summary is enabled on the host account, or click <strong>Refresh</strong> after Zoom finishes processing.
                </div>
              )}

              {/* Editable AI / Meeting Notes */}
              <div className="space-y-2">
                <Textarea
                  label="AI & Meeting Notes"
                  rows={5}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Add or refine meeting notes, key decisions, or follow-up details..."
                />
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" disabled={savingNotes} onClick={handleSaveNotes}>
                    {savingNotes ? 'Saving...' : 'Save Notes'}
                  </Button>
                </div>
              </div>

              {/* Cloud Recording Links */}
              {(meeting.recording_share_url || recordings.length > 0) && (
                <Card className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Video className="w-3.5 h-3.5 text-brand" /> Cloud Recordings
                    </h4>
                    {meeting.recording_share_url && (
                      <a
                        href={meeting.recording_share_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
                      >
                        Open Share Recording <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {recordings.map((rf, idx) => (
                      <div
                        key={rf.id || idx}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {rf.recording_type?.replace(/_/g, ' ') || rf.file_type || 'Recording'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {rf.file_extension || rf.file_type || ''}
                            {rf.file_size ? ` · ${(rf.file_size / (1024 * 1024)).toFixed(1)} MB` : ''}
                          </div>
                        </div>
                        {rf.play_url && (
                          <a
                            href={rf.play_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0"
                          >
                            <Button size="sm" variant="outline">
                              <ExternalLink className="w-3 h-3" /> Play
                            </Button>
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* TAB 2: AI INSIGHTS & ACTION ITEM APPROVALS */}
          {tab === 'insights' && (
            <div className="space-y-4">
              {meeting.ai_analysis_error && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{meeting.ai_analysis_error}</span>
                </div>
              )}

              {/* Target Project Selector for Task Conversion */}
              <div className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-6">
                    <ProjectLinkSelect
                      label="Target Project for Approved Tasks"
                      customerId={customerId || null}
                      value={targetProjectForApproval}
                      onChange={setTargetProjectForApproval}
                    />
                  </div>
                  <div className="md:col-span-6 flex flex-wrap gap-2 md:justify-end">
                    {selectedItemIds.length > 0 && (
                      <Button
                        size="sm"
                        disabled={approvingId !== null}
                        onClick={() => handleBulkApprove(hasApprovalTarget)}
                      >
                        <Check className="w-3.5 h-3.5" />
                        {hasApprovalTarget
                          ? `Approve & Add ${selectedItemIds.length} Task(s)`
                          : `Approve ${selectedItemIds.length} Selected`}
                      </Button>
                    )}
                    {colabStatus.connected && (
                      <Button size="sm" variant="outline" onClick={handleGenerateProject}>
                        <Sparkles className="w-3.5 h-3.5 text-brand" />
                        Generate Full Colab Project
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Add manual action item */}
              <form onSubmit={handleAddManualItem} className="flex flex-col sm:flex-row gap-2">
                <div className="sm:w-40">
                  <Select
                    value={newItemType}
                    onChange={(e) => setNewItemType(e.target.value as any)}
                  >
                    <option value="action_item">Action Item</option>
                    <option value="decision">Decision</option>
                    <option value="requirement">Requirement</option>
                    <option value="deliverable">Deliverable</option>
                    <option value="scope_change">Scope Change</option>
                  </Select>
                </div>
                <div className="flex-1">
                  <Input
                    placeholder="Add an action item, decision, requirement, or scope change..."
                    value={newItemTitle}
                    onChange={(e) => setNewItemTitle(e.target.value)}
                  />
                </div>
                <Button type="submit" size="sm" variant="outline" className="min-h-[40px]">
                  <Plus className="w-4 h-4" /> Add
                </Button>
              </form>

              {actionItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  No extracted decisions, deliverables, or action items yet. Click <strong>Run AI Analysis</strong> to analyze the meeting summary &amp; transcript with Colab AI.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {actionItems.map((item) => {
                    const meta = ITEM_TYPE_LABELS[item.item_type] || ITEM_TYPE_LABELS.action_item
                    const isPending = item.approval_status === 'pending'
                    const checked = selectedItemIds.includes(item.id)
                    return (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {isPending && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedItemIds((prev) =>
                                  e.target.checked
                                    ? [...prev, item.id]
                                    : prev.filter((id) => id !== item.id)
                                )
                              }
                              className="w-4 h-4 mt-1 rounded shrink-0"
                            />
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.color}`}
                              >
                                {meta.label}
                              </span>
                              <StatusBadge status={item.approval_status} />
                              {item.assignee_name && (
                                <span className="text-[11px] text-slate-500">
                                  Owner: <strong>{item.assignee_name}</strong>
                                </span>
                              )}
                              {item.due_hint && (
                                <span className="text-[11px] text-slate-500">
                                  Due: <strong>{item.due_hint}</strong>
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white">
                              {item.title}
                            </div>
                            {item.detail && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                                {item.detail}
                              </p>
                            )}
                            {item.target_colab_project_slug && item.approval_status === 'converted' && (
                              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                Added to Colab project: {item.target_colab_project_slug}
                              </div>
                            )}
                          </div>
                        </div>

                        {isPending && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              size="sm"
                              disabled={approvingId !== null}
                              onClick={() => handleApproveItem(item, hasApprovalTarget)}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {hasApprovalTarget ? 'Approve → Task' : 'Approve'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleRejectItem(item.id)}
                              title="Dismiss item"
                            >
                              <X className="w-4 h-4 text-rose-500" />
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TRANSCRIPT */}
          {tab === 'transcript' && (
            <div className="space-y-3">
              {meeting.has_transcript && meeting.transcript_text ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        value={transcriptQuery}
                        onChange={(e) => setTranscriptQuery(e.target.value)}
                        placeholder="Search within transcript..."
                        className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(meeting.transcript_text || '')
                        toast.success('Transcript copied')
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy Transcript
                    </Button>
                  </div>

                  <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 p-4 space-y-2.5 text-xs leading-relaxed">
                    {filteredTranscriptLines.length === 0 ? (
                      <div className="text-slate-400 text-center py-4">
                        No transcript lines match &ldquo;{transcriptQuery}&rdquo;.
                      </div>
                    ) : (
                      filteredTranscriptLines.map((line, i) => {
                        const colon = line.indexOf(':')
                        const hasSpeaker = colon > 0 && colon < 45
                        return (
                          <div key={i} className="text-slate-700 dark:text-slate-200">
                            {hasSpeaker ? (
                              <>
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {line.slice(0, colon)}:
                                </span>
                                <span>{line.slice(colon + 1)}</span>
                              </>
                            ) : (
                              line
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                </>
              ) : (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  No transcript is available for this meeting yet. Cloud recording audio transcripts or Zoom AI Companion transcripts sync automatically once Zoom completes processing.
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PARTICIPANTS */}
          {tab === 'participants' && (
            <div className="overflow-x-auto">
              {participants.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  No participant report was returned by Zoom for this meeting (Zoom omits participant reports for single-participant meetings by default).
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-y border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 text-left uppercase text-[10.5px] font-semibold text-slate-500">
                      <th className="py-2.5 px-3">Participant</th>
                      <th className="py-2.5 px-3">Email</th>
                      <th className="py-2.5 px-3">Joined</th>
                      <th className="py-2.5 px-3 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {participants.map((p, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                          {p.name}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500">{p.email || '—'}</td>
                        <td className="py-2.5 px-3 text-slate-500 tabular-nums">
                          {p.join_time ? new Date(p.join_time).toLocaleTimeString() : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {p.duration ? `${Math.max(1, Math.round(p.duration / 60))} min` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* TAB 5: IN-MEETING CHAT */}
          {tab === 'chat' && (
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {chatMessages.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  No in-meeting chat log was archived with this meeting&apos;s cloud recording.
                </div>
              ) : (
                chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {msg.sender_name || 'Participant'}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {new Date(msg.sent_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                      {msg.message_text}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
