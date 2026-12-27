import React, { useMemo, useState } from 'react'
import {
  Building2,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FolderKanban,
  List,
  Plus,
} from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { ZoomMeeting } from '../../types'
import { Button, Card, StatusBadge } from '../../components/ui/Primitives'

export function MeetsCalendarTab({
  meetings,
  loading,
  connected,
  onSelectMeeting,
  onScheduleNew,
}: {
  meetings: ZoomMeeting[]
  loading: boolean
  connected: boolean
  onSelectMeeting: (id: number) => void
  onScheduleNew: () => void
}) {
  const toast = useToast()
  const [viewMode, setViewMode] = useState<'agenda' | 'month'>('agenda')
  const [cursorMonth, setCursorMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })

  const launchExternal = async (meeting: ZoomMeeting) => {
    try {
      const res = await api.post(`/zoom/meetings/${meeting.id}/launch-url`)
      const url = res.data?.launch_url || meeting.join_url
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
      else toast.error('No Zoom link available for this meeting')
    } catch {
      if (meeting.join_url) window.open(meeting.join_url, '_blank', 'noopener,noreferrer')
    }
  }

  const copyJoin = async (url?: string | null) => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Join link copied')
    } catch {
      toast.error('Copy failed')
    }
  }

  const calendarDays = useMemo(() => {
    const year = cursorMonth.getFullYear()
    const month = cursorMonth.getMonth()
    const firstDayOfWeek = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()

    const byDate = new Map<string, ZoomMeeting[]>()
    for (const m of meetings) {
      if (!m.start_time) continue
      const d = new Date(m.start_time)
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      const arr = byDate.get(key) || []
      arr.push(m)
      byDate.set(key, arr)
    }

    const cells: Array<{ date: Date | null; items: ZoomMeeting[] }> = []
    for (let i = 0; i < firstDayOfWeek; i++) cells.push({ date: null, items: [] })
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day)
      const key = `${year}-${month}-${day}`
      cells.push({ date: d, items: byDate.get(key) || [] })
    }
    return cells
  }, [cursorMonth, meetings])

  const monthLabel = cursorMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 gap-1">
          <button
            type="button"
            onClick={() => setViewMode('agenda')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              viewMode === 'agenda'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <List className="w-3.5 h-3.5" /> Upcoming Agenda
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              viewMode === 'month'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <CalendarIcon className="w-3.5 h-3.5" /> Month Calendar
          </button>
        </div>

        {connected && (
          <Button size="sm" onClick={onScheduleNew}>
            <Plus className="w-4 h-4" /> Schedule Meeting
          </Button>
        )}
      </div>

      {loading && meetings.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-400">Loading upcoming meetings...</Card>
      ) : viewMode === 'agenda' ? (
        meetings.length === 0 ? (
          <Card className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              No upcoming Zoom meetings scheduled.
            </div>
            {connected && (
              <Button size="sm" onClick={onScheduleNew}>
                <Plus className="w-4 h-4" /> Schedule a Zoom Meeting
              </Button>
            )}
          </Card>
        ) : (
          <div className="space-y-3">
            {meetings.map((m) => (
              <Card
                key={m.id}
                className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectMeeting(m.id)}
                      className="text-sm font-bold text-slate-900 dark:text-white hover:text-brand text-left cursor-pointer"
                    >
                      {m.topic}
                    </button>
                    <StatusBadge status={m.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                    {m.start_time && (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        {new Date(m.start_time).toLocaleString()}
                      </span>
                    )}
                    {m.duration_minutes ? <span>{m.duration_minutes} min</span> : null}
                    {m.timezone && <span>{m.timezone}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {m.customer && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        <Building2 className="w-3 h-3 text-brand" /> {m.customer.name}
                      </span>
                    )}
                    {(m.colab_project_name || m.project?.name) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-brand-soft text-brand-soft">
                        <FolderKanban className="w-3 h-3" /> {m.colab_project_name || m.project?.name}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button size="sm" onClick={() => launchExternal(m)}>
                    <ExternalLink className="w-3.5 h-3.5" /> Launch in Zoom
                  </Button>
                  {m.join_url && (
                    <Button size="sm" variant="outline" onClick={() => copyJoin(m.join_url)}>
                      <Copy className="w-3.5 h-3.5" /> Copy Invite
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => onSelectMeeting(m.id)}>
                    Details
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{monthLabel}</h3>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                }
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const now = new Date()
                  setCursorMonth(new Date(now.getFullYear(), now.getMonth(), 1))
                }}
              >
                Today
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setCursorMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                }
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold uppercase text-slate-400">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {calendarDays.map((cell, idx) => {
              const isToday =
                cell.date && cell.date.toDateString() === new Date().toDateString()
              return (
                <div
                  key={idx}
                  className={`min-h-[84px] p-1.5 rounded-xl border text-left ${
                    cell.date
                      ? isToday
                        ? 'border-brand bg-brand-soft/35'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/40'
                      : 'border-transparent bg-transparent'
                  }`}
                >
                  {cell.date && (
                    <>
                      <div
                        className={`text-[11px] font-bold tabular-nums mb-1 ${
                          isToday ? 'text-brand' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {cell.date.getDate()}
                      </div>
                      <div className="space-y-1">
                        {cell.items.slice(0, 3).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onSelectMeeting(m.id)}
                            className="w-full text-left px-1.5 py-0.5 rounded-md bg-brand-soft text-brand-soft text-[10px] font-semibold truncate hover:opacity-85 cursor-pointer block"
                            title={m.topic}
                          >
                            {m.start_time
                              ? `${new Date(m.start_time).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })} `
                              : ''}
                            {m.topic}
                          </button>
                        ))}
                        {cell.items.length > 3 && (
                          <div className="text-[10px] text-slate-400 px-1">
                            +{cell.items.length - 3} more
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </Card>
      )}
    </div>
  )
}
