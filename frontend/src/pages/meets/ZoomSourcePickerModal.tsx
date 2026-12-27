import React, { useEffect, useState } from 'react'
import { Check, Layers, Search, Video } from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { ZoomHubItem, ZoomMeeting } from '../../types'
import { Button, Modal } from '../../components/ui/Primitives'
import { HUB_KIND_META } from './HubItemDetailModal'

export function ZoomSourcePickerModal({
  open,
  title = 'Select Zoom Canvas, Hub Items & Meetings',
  confirmLabel = 'Attach Selected Sources',
  initialHubItemIds = [],
  initialMeetingIds = [],
  onClose,
  onConfirm,
}: {
  open: boolean
  title?: string
  confirmLabel?: string
  initialHubItemIds?: number[]
  initialMeetingIds?: number[]
  onClose: () => void
  onConfirm: (selection: { hubItemIds: number[]; meetingIds: number[] }) => void
}) {
  const toast = useToast()
  const [tab, setTab] = useState<'hub' | 'meetings'>('hub')
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [hubItems, setHubItems] = useState<ZoomHubItem[]>([])
  const [meetings, setMeetings] = useState<ZoomMeeting[]>([])
  const [loading, setLoading] = useState(false)

  const [selectedHubIds, setSelectedHubIds] = useState<number[]>(initialHubItemIds)
  const [selectedMeetingIds, setSelectedMeetingIds] = useState<number[]>(initialMeetingIds)

  useEffect(() => {
    if (open) {
      setSelectedHubIds(initialHubItemIds)
      setSelectedMeetingIds(initialMeetingIds)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        if (tab === 'hub') {
          const res = await api.get('/zoom/hub/items', {
            params: {
              kind: kindFilter !== 'all' ? kindFilter : undefined,
              search: search.trim() || undefined,
              limit: 60,
            },
          })
          setHubItems(res.data?.data || [])
        } else {
          const res = await api.get('/zoom/meetings', {
            params: {
              view: 'history',
              search: search.trim() || undefined,
              limit: 50,
            },
          })
          setMeetings(res.data?.data || [])
        }
      } catch (err: any) {
        toast.error('Failed to load Zoom sources', err?.response?.data?.message || err.message)
      } finally {
        setLoading(false)
      }
    }, 150)
    return () => clearTimeout(timer)
  }, [open, tab, kindFilter, search])

  const toggleHub = (id: number) => {
    setSelectedHubIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleMeeting = (id: number) => {
    setSelectedMeetingIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const totalSelected = selectedHubIds.length + selectedMeetingIds.length

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-3xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 gap-1">
            <button
              type="button"
              onClick={() => setTab('hub')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'hub'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Canvas &amp; Hub ({selectedHubIds.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('meetings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'meetings'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              <Video className="w-3.5 h-3.5" /> Meetings ({selectedMeetingIds.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'hub' ? 'Search docs, notes, files, transcripts...' : 'Search meetings...'}
              className="w-full min-h-[36px] pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
        </div>

        {tab === 'hub' && (
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: 'All' },
              { id: 'canvas', label: 'Canvas Docs' },
              { id: 'note', label: 'Notes & Summaries' },
              { id: 'transcript', label: 'Transcripts' },
              { id: 'file', label: 'Files' },
              { id: 'recording', label: 'Recordings' },
              { id: 'whiteboard', label: 'Whiteboards' },
            ].map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKindFilter(k.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  kindFilter === k.id
                    ? 'bg-brand text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>
        )}

        <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-xl">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading Zoom items...</div>
          ) : tab === 'hub' ? (
            hubItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No Canvas or Hub items found. Sync Zoom Hub or import a Canvas doc/note first.
              </div>
            ) : (
              hubItems.map((it) => {
                const checked = selectedHubIds.includes(it.id)
                const meta = HUB_KIND_META[it.item_kind] || HUB_KIND_META.file
                const Icon = meta.icon
                return (
                  <label
                    key={it.id}
                    className={`flex items-start gap-3 p-3 cursor-pointer transition ${
                      checked
                        ? 'bg-brand-soft/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleHub(it.id)}
                      className="w-4 h-4 mt-0.5 rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}
                        >
                          <Icon className="w-2.5 h-2.5" /> {meta.label}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {it.title}
                        </span>
                        {it.has_content && (
                          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            · Text ready
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {it.folder_path || it.source_api}
                        {it.colab_project_name ? ` · Linked: ${it.colab_project_name}` : ''}
                        {it.project?.name ? ` · Linked: ${it.project.name}` : ''}
                      </div>
                    </div>
                  </label>
                )
              })
            )
          ) : meetings.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No historical Zoom meetings found.
            </div>
          ) : (
            meetings.map((m) => {
              const checked = selectedMeetingIds.includes(m.id)
              return (
                <label
                  key={m.id}
                  className={`flex items-start gap-3 p-3 cursor-pointer transition ${
                    checked
                      ? 'bg-brand-soft/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleMeeting(m.id)}
                    className="w-4 h-4 mt-0.5 rounded shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {m.topic}
                      </span>
                      {m.has_ai_summary && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-brand-soft text-brand-soft">
                          AI Summary
                        </span>
                      )}
                      {m.has_transcript && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                          Transcript
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {m.start_time ? new Date(m.start_time).toLocaleString() : ''}
                      {m.customer?.name ? ` · ${m.customer.name}` : ''}
                    </div>
                  </div>
                </label>
              )
            })
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs text-slate-500 tabular-nums">
            {totalSelected} source{totalSelected === 1 ? '' : 's'} selected
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={totalSelected === 0}
              onClick={() => {
                onConfirm({ hubItemIds: selectedHubIds, meetingIds: selectedMeetingIds })
                onClose()
              }}
            >
              <Check className="w-3.5 h-3.5" /> {confirmLabel} ({totalSelected})
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
