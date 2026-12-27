import React, { useEffect, useState } from 'react'
import { Calendar, CheckCircle2, Copy, ExternalLink, Video } from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Customer } from '../../types'
import { Button, Input, Modal, Select, Textarea } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'

function defaultLocalDateTime(): string {
  const d = new Date(Date.now() + 30 * 60_000)
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function LaunchMeetingModal({
  open,
  initialMode = 'instant',
  customers = [],
  onClose,
  onCreated,
}: {
  open: boolean
  initialMode?: 'instant' | 'scheduled'
  customers: Customer[]
  onClose: () => void
  onCreated: () => void
}) {
  const toast = useToast()
  const [mode, setMode] = useState<'instant' | 'scheduled'>(initialMode)
  const [topic, setTopic] = useState('')
  const [agenda, setAgenda] = useState('')
  const [startTime, setStartTime] = useState(defaultLocalDateTime())
  const [duration, setDuration] = useState('45')
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Johannesburg'
  )
  const [autoRecording, setAutoRecording] = useState<'cloud' | 'local' | 'none'>('cloud')
  const [waitingRoom, setWaitingRoom] = useState(false)
  const [customerId, setCustomerId] = useState('')
  const [linkedProject, setLinkedProject] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })
  const [submitting, setSubmitting] = useState(false)
  const [createdResult, setCreatedResult] = useState<{
    topic: string
    start_url: string | null
    join_url: string | null
    mode: 'instant' | 'scheduled'
  } | null>(null)

  useEffect(() => {
    if (open) {
      setMode(initialMode)
      setCreatedResult(null)
      setStartTime(defaultLocalDateTime())
    }
  }, [open, initialMode])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      const res = await api.post('/zoom/meetings', {
        mode,
        topic: topic.trim() || (mode === 'instant' ? 'Workx Instant Meeting' : 'Scheduled Meeting'),
        agenda: agenda.trim() || undefined,
        start_time: mode === 'scheduled' && startTime ? new Date(startTime).toISOString() : undefined,
        duration: Number(duration) || 45,
        timezone,
        auto_recording: autoRecording,
        waiting_room: waitingRoom,
        customer_id: customerId ? Number(customerId) : null,
        project_id: linkedProject.project_id,
        colab_project_slug: linkedProject.colab_project_slug,
      })

      const startUrl = res.data?.start_url || null
      const joinUrl = res.data?.join_url || null
      setCreatedResult({
        topic: res.data?.data?.topic || topic || 'Zoom Meeting',
        start_url: startUrl,
        join_url: joinUrl,
        mode,
      })
      toast.success(mode === 'instant' ? 'Zoom meeting ready to launch' : 'Zoom meeting scheduled')
      onCreated()
    } catch (err: any) {
      toast.error('Failed to create Zoom meeting', err?.response?.data?.message || err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const copyUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(`${label} copied`)
    } catch {
      toast.error('Copy failed')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'instant' ? 'Launch External Zoom Meeting' : 'Schedule Zoom Meeting'}
      maxWidth="max-w-xl"
    >
      {createdResult ? (
        <div className="space-y-5">
          <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/75 dark:bg-emerald-950/30 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-sm">
              <div className="font-bold text-slate-900 dark:text-white">{createdResult.topic}</div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Meetings open externally in the Zoom app or browser. Once the meeting ends, Workx automatically syncs recordings, transcripts, and AI summaries via Zoom webhooks.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(createdResult.start_url || createdResult.join_url) && (
              <a
                href={createdResult.start_url || createdResult.join_url || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex"
              >
                <Button>
                  <ExternalLink className="w-4 h-4" />
                  {createdResult.mode === 'instant' ? 'Launch in Zoom' : 'Open Host Link in Zoom'}
                </Button>
              </a>
            )}
            {createdResult.join_url && (
              <Button
                type="button"
                variant="outline"
                onClick={() => copyUrl(createdResult.join_url!, 'Join invite URL')}
              >
                <Copy className="w-4 h-4" /> Copy Guest Join Link
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              Done
            </Button>
          </div>

          {createdResult.join_url && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Participant Join Link
              </div>
              <div className="font-mono break-all text-slate-700 dark:text-slate-300">
                {createdResult.join_url}
              </div>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setMode('instant')}
              className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                mode === 'instant'
                  ? 'border-brand bg-brand-soft text-brand-soft'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <Video className="w-4 h-4" /> Instant Meeting
            </button>
            <button
              type="button"
              onClick={() => setMode('scheduled')}
              className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                mode === 'scheduled'
                  ? 'border-brand bg-brand-soft text-brand-soft'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <Calendar className="w-4 h-4" /> Schedule Meeting
            </button>
          </div>

          <Input
            label="Meeting Topic *"
            required
            placeholder="e.g. Client Discovery — Q2 Portal Scope"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />

          {mode === 'scheduled' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Start Date & Time *"
                type="datetime-local"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
              <Input
                label="Duration (minutes)"
                type="number"
                min={15}
                max={480}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Auto Recording"
              value={autoRecording}
              onChange={(e) => setAutoRecording(e.target.value as any)}
            >
              <option value="cloud">Cloud Recording (enables transcripts)</option>
              <option value="local">Local Recording</option>
              <option value="none">No Auto Recording</option>
            </Select>
            <Input
              label="Timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            />
          </div>

          <Textarea
            label="Agenda / Notes (Optional)"
            rows={2}
            placeholder="Key discussion topics, scope points, or links..."
            value={agenda}
            onChange={(e) => setAgenda(e.target.value)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
            <Select
              label="Link to Client (Optional)"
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
            <ProjectLinkSelect
              label="Link to Project (Optional)"
              customerId={customerId || null}
              value={linkedProject}
              onChange={setLinkedProject}
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={waitingRoom}
              onChange={(e) => setWaitingRoom(e.target.checked)}
              className="w-4 h-4 rounded"
            />
            Enable Zoom Waiting Room
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <ExternalLink className="w-4 h-4" />
              {submitting
                ? 'Creating in Zoom...'
                : mode === 'instant'
                ? 'Create & Launch Externally'
                : 'Schedule in Zoom'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
