import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Link2,
  Sparkles,
  Unlink,
  UploadCloud,
  Video,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomHubItem, ZoomMeeting } from '../../types'
import { Button, Card } from '../../components/ui/Primitives'
import { HUB_KIND_META, HubItemDetailModal } from './HubItemDetailModal'
import { MeetingDetailModal } from './MeetingDetailModal'
import { ZoomSourcePickerModal } from './ZoomSourcePickerModal'

export function ProjectZoomPanel({
  colabProjectSlug,
  colabProjectName,
  localProjectId,
  customerId,
  onColabFilesChanged,
  onCountChange,
}: {
  colabProjectSlug?: string
  colabProjectName?: string
  localProjectId?: number
  customerId?: number | null
  onColabFilesChanged?: () => void
  onCountChange?: (total: number) => void
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()

  const [hubItems, setHubItems] = useState<ZoomHubItem[]>([])
  const [meetings, setMeetings] = useState<ZoomMeeting[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [activeHubId, setActiveHubId] = useState<number | null>(null)
  const [activeMeetingId, setActiveMeetingId] = useState<number | null>(null)
  const [pushingId, setPushingId] = useState<number | null>(null)

  const loadContext = useCallback(async () => {
    if (!colabProjectSlug && !localProjectId) return
    setLoading(true)
    try {
      const res = await api.get('/zoom/project-context', {
        params: colabProjectSlug
          ? { colab_project_slug: colabProjectSlug }
          : { project_id: localProjectId },
      })
      const d = res.data?.data || { meetings: [], hub_items: [] }
      setMeetings(d.meetings || [])
      setHubItems(d.hub_items || [])
      onCountChange?.((d.meetings?.length || 0) + (d.hub_items?.length || 0))
    } catch {
      setMeetings([])
      setHubItems([])
    } finally {
      setLoading(false)
    }
  }, [colabProjectSlug, localProjectId])

  useEffect(() => {
    void loadContext()
    api
      .get('/customers', { params: { limit: 200 } })
      .then((res) => setCustomers(res.data?.data || []))
      .catch(() => {})
  }, [loadContext])

  const handleLinkSources = async (sel: { hubItemIds: number[]; meetingIds: number[] }) => {
    try {
      await api.post('/zoom/hub/items/link-bulk', {
        item_ids: sel.hubItemIds,
        meeting_ids: sel.meetingIds,
        ...(colabProjectSlug ? { colab_project_slug: colabProjectSlug } : {}),
        ...(localProjectId ? { project_id: localProjectId } : {}),
        ...(customerId ? { customer_id: customerId } : {}),
      })
      toast.success('Zoom sources linked to project')
      await loadContext()
    } catch (err: any) {
      toast.error('Failed to link Zoom items', err?.response?.data?.message || err.message)
    }
  }

  const handleUnlinkHub = async (id: number) => {
    try {
      await api.patch(`/zoom/hub/items/${id}`, {
        ...(colabProjectSlug ? { colab_project_slug: null } : {}),
        ...(localProjectId ? { project_id: null } : {}),
      })
      toast.success('Unlinked from project')
      await loadContext()
    } catch (err: any) {
      toast.error('Unlink failed', err?.response?.data?.message || err.message)
    }
  }

  const handleUnlinkMeeting = async (id: number) => {
    try {
      await api.patch(`/zoom/meetings/${id}`, {
        ...(colabProjectSlug ? { colab_project_slug: null } : {}),
        ...(localProjectId ? { project_id: null } : {}),
      })
      toast.success('Meeting unlinked')
      await loadContext()
    } catch (err: any) {
      toast.error('Unlink failed', err?.response?.data?.message || err.message)
    }
  }

  const handlePushToColab = async (id: number) => {
    if (!colabProjectSlug) return
    setPushingId(id)
    try {
      await api.post(`/zoom/hub/items/${id}/push-to-colab`, {
        colab_project_slug: colabProjectSlug,
      })
      toast.success('Added to Colab Project Files')
      await loadContext()
      onColabFilesChanged?.()
    } catch (err: any) {
      toast.error('Push failed', err?.response?.data?.message || err.message)
    } finally {
      setPushingId(null)
    }
  }

  const handleBuildAiFromLinked = () => {
    const qs = new URLSearchParams()
    if (hubItems.length > 0) qs.set('hubItemIds', hubItems.map((h) => h.id).join(','))
    if (meetings.length > 0) qs.set('meetingIds', meetings.map((m) => m.id).join(','))
    if (colabProjectSlug) {
      qs.set('mode', 'edit')
      qs.set('slug', colabProjectSlug)
    }
    navigate(`/admin/colab/ai?${qs.toString()}`)
  }

  const totalCount = hubItems.length + meetings.length

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-brand" /> Linked Zoom Canvas, Hub &amp; Meets
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Zoom Canvas docs, Hub files, notes, transcripts, recordings, and meetings linked to{' '}
            {colabProjectName || 'this project'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setPickerOpen(true)}>
            <Link2 className="w-3.5 h-3.5" /> Link Zoom Items
          </Button>
          {colabStatus.connected && totalCount > 0 && (
            <Button type="button" size="sm" onClick={handleBuildAiFromLinked}>
              <Sparkles className="w-3.5 h-3.5" />
              {colabProjectSlug ? 'Add AI Milestones from Linked' : 'Build Colab AI Project'}
            </Button>
          )}
        </div>
      </div>

      {loading && totalCount === 0 ? (
        <Card className="p-8 text-center text-xs text-slate-400">
          Loading linked Zoom items...
        </Card>
      ) : totalCount === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            No Zoom Canvas docs, Hub items, or meetings linked yet.
          </div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Link Zoom Canvas docs, Hub notes, Team Chat files, recordings, or past meeting transcripts to keep project context in one place and expand milestones with AI.
          </p>
          <div className="flex justify-center">
            <Button type="button" size="sm" variant="outline" onClick={() => setPickerOpen(true)}>
              <Link2 className="w-3.5 h-3.5" /> Link Zoom Canvas, Hub or Meet
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Canvas & Hub Items */}
          <Card className="p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-brand" /> Canvas &amp; Hub Items ({hubItems.length})
            </div>
            {hubItems.length === 0 ? (
              <div className="text-xs text-slate-400 py-4">No Hub items linked yet.</div>
            ) : (
              <div className="space-y-2">
                {hubItems.map((it) => {
                  const meta = HUB_KIND_META[it.item_kind] || HUB_KIND_META.file
                  const Icon = meta.icon
                  return (
                    <div
                      key={it.id}
                      className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                          >
                            <Icon className="w-2.5 h-2.5" /> {meta.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveHubId(it.id)}
                            className="text-xs font-bold text-slate-900 dark:text-white hover:text-brand truncate text-left cursor-pointer"
                          >
                            {it.title}
                          </button>
                          {it.synced_to_colab_file_id && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" /> In Files
                            </span>
                          )}
                        </div>
                        {it.folder_path && (
                          <div className="text-[11px] text-slate-400 truncate">{it.folder_path}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveHubId(it.id)}
                          title="Inspect"
                          className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>
                        {colabProjectSlug && (
                          <button
                            type="button"
                            disabled={pushingId === it.id}
                            onClick={() => handlePushToColab(it.id)}
                            title="Push to Colab Project Files"
                            className="p-1.5 rounded-lg hover:bg-brand-soft text-brand cursor-pointer"
                          >
                            <UploadCloud className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {it.web_url && (
                          <a
                            href={it.web_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open in Zoom"
                            className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUnlinkHub(it.id)}
                          title="Unlink from project"
                          className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          {/* Linked Zoom Meetings */}
          <Card className="p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5 text-brand" /> Zoom Meetings ({meetings.length})
            </div>
            {meetings.length === 0 ? (
              <div className="text-xs text-slate-400 py-4">No Zoom meetings linked yet.</div>
            ) : (
              <div className="space-y-2">
                {meetings.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <button
                        type="button"
                        onClick={() => setActiveMeetingId(m.id)}
                        className="text-xs font-bold text-slate-900 dark:text-white hover:text-brand truncate block text-left cursor-pointer"
                      >
                        {m.topic}
                      </button>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        {m.start_time && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" /> {new Date(m.start_time).toLocaleString()}
                          </span>
                        )}
                        {m.has_ai_summary && (
                          <span className="text-brand font-semibold">· AI Summary</span>
                        )}
                        {m.has_transcript && (
                          <span className="text-sky-600 dark:text-sky-400 font-semibold">· Transcript</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setActiveMeetingId(m.id)}
                        title="Inspect meeting"
                        className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUnlinkMeeting(m.id)}
                        title="Unlink meeting"
                        className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      <ZoomSourcePickerModal
        open={pickerOpen}
        title={`Link Zoom Sources to ${colabProjectName || 'Project'}`}
        confirmLabel="Link to Project"
        onClose={() => setPickerOpen(false)}
        onConfirm={handleLinkSources}
      />

      <HubItemDetailModal
        hubItemId={activeHubId}
        customers={customers}
        onClose={() => setActiveHubId(null)}
        onSelectMeeting={(id) => setActiveMeetingId(id)}
        onUpdated={() => {
          void loadContext()
          onColabFilesChanged?.()
        }}
      />

      <MeetingDetailModal
        meetingId={activeMeetingId}
        customers={customers}
        onClose={() => setActiveMeetingId(null)}
        onUpdated={() => {
          void loadContext()
        }}
      />
    </div>
  )
}
