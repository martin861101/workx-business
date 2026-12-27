import React, { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  History,
  Layers,
  ListChecks,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Users,
  Video,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomCapabilityStatus, ZoomMeeting } from '../../types'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { LaunchMeetingModal } from './LaunchMeetingModal'
import { MeetingDetailModal } from './MeetingDetailModal'
import { MeetsCalendarTab } from './MeetsCalendarTab'
import { MeetsChatsTab } from './MeetsChatsTab'
import { MeetsContactsTab } from './MeetsContactsTab'
import { MeetsApprovalsTab } from './MeetsApprovalsTab'
import { MeetsHubTab } from './MeetsHubTab'
import { HubItemDetailModal } from './HubItemDetailModal'

type MeetsTab = 'history' | 'hub' | 'calendar' | 'chats' | 'contacts' | 'approvals'

function renderHighlightedSnippet(snippet: string) {
  const parts = String(snippet || '').split(/(\[\[.*?\]\])/g)
  return parts.map((p, idx) =>
    p.startsWith('[[') && p.endsWith(']]') ? (
      <mark
        key={idx}
        className="px-1 rounded bg-brand-soft text-brand-soft font-semibold"
      >
        {p.slice(2, -2)}
      </mark>
    ) : (
      <React.Fragment key={idx}>{p}</React.Fragment>
    )
  )
}

export function MeetsPage() {
  const { id: routeMeetingId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { currentCompany, colabStatus, refreshBootstrap } = useAuth()

  const initialTabParam = searchParams.get('tab') as MeetsTab | null
  const [tab, setTab] = useState<MeetsTab>(
    initialTabParam && ['history', 'hub', 'calendar', 'chats', 'contacts', 'approvals'].includes(initialTabParam)
      ? initialTabParam
      : 'history'
  )
  const [statusData, setStatusData] = useState<any>(null)
  const [customers, setCustomers] = useState<Customer[]>([])

  // History + search state
  const [historyMeetings, setHistoryMeetings] = useState<ZoomMeeting[]>([])
  const [historyMeta, setHistoryMeta] = useState({ total: 0, current_page: 1, last_page: 1 })
  const [historyLoading, setHistoryLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterCustomerId, setFilterCustomerId] = useState('')
  const [filterFrom, setFilterFrom] = useState('')
  const [filterTo, setFilterTo] = useState('')
  const [onlyTranscript, setOnlyTranscript] = useState(false)
  const [onlySummary, setOnlySummary] = useState(false)
  const [onlyRecording, setOnlyRecording] = useState(false)
  const [onlyUnlinked, setOnlyUnlinked] = useState(false)
  const [page, setPage] = useState(1)

  // Calendar upcoming meetings
  const [upcomingMeetings, setUpcomingMeetings] = useState<ZoomMeeting[]>([])
  const [upcomingLoading, setUpcomingLoading] = useState(false)

  // Modals & sync state
  const [syncing, setSyncing] = useState(false)
  const [launchOpen, setLaunchOpen] = useState(false)
  const [launchMode, setLaunchMode] = useState<'instant' | 'scheduled'>('instant')
  const [selectedMeetingId, setSelectedMeetingId] = useState<number | null>(
    routeMeetingId ? parseInt(routeMeetingId, 10) || null : null
  )
  const [selectedHubItemId, setSelectedHubItemId] = useState<number | null>(() => {
    const raw = searchParams.get('hubItemId')
    return raw ? parseInt(raw, 10) || null : null
  })
  const [hubRefreshKey, setHubRefreshKey] = useState(0)

  const noticesStorageKey = `workx_zoom_notices_hidden_${currentCompany?.id || 'default'}`
  const [noticesHidden, setNoticesHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(noticesStorageKey) === '1'
    } catch {
      return false
    }
  })

  useEffect(() => {
    try {
      setNoticesHidden(localStorage.getItem(noticesStorageKey) === '1')
    } catch {
      setNoticesHidden(false)
    }
  }, [noticesStorageKey])

  const setNoticesHiddenPersisted = useCallback(
    (hidden: boolean) => {
      setNoticesHidden(hidden)
      try {
        if (hidden) localStorage.setItem(noticesStorageKey, '1')
        else localStorage.removeItem(noticesStorageKey)
      } catch {
        // ignore storage errors
      }
    },
    [noticesStorageKey]
  )

  useEffect(() => {
    if (routeMeetingId) {
      const parsed = parseInt(routeMeetingId, 10)
      if (Number.isFinite(parsed) && parsed > 0) setSelectedMeetingId(parsed)
    }
  }, [routeMeetingId])

  useEffect(() => {
    const tabParam = searchParams.get('tab') as MeetsTab | null
    if (tabParam && ['history', 'hub', 'calendar', 'chats', 'contacts', 'approvals'].includes(tabParam)) {
      setTab(tabParam)
    }
    const hubParam = searchParams.get('hubItemId')
    if (hubParam) {
      const parsed = parseInt(hubParam, 10)
      if (Number.isFinite(parsed) && parsed > 0) {
        setTab('hub')
        setSelectedHubItemId(parsed)
      }
    }
    if (searchParams.get('launch') === '1') {
      setLaunchMode('instant')
      setLaunchOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('launch')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams])

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.get('/zoom/status')
      setStatusData(res.data.data)
    } catch {
      setStatusData(null)
    }
  }, [])

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      const res = await api.get('/zoom/meetings', {
        params: {
          view: 'history',
          search: search.trim() || undefined,
          customer_id: filterCustomerId || undefined,
          from: filterFrom || undefined,
          to: filterTo || undefined,
          has_transcript: onlyTranscript ? '1' : undefined,
          has_summary: onlySummary ? '1' : undefined,
          has_recording: onlyRecording ? '1' : undefined,
          unlinked_only: onlyUnlinked ? '1' : undefined,
          page,
          limit: 20,
        },
      })
      setHistoryMeetings(res.data.data || [])
      setHistoryMeta(res.data.meta || { total: 0, current_page: 1, last_page: 1 })
    } catch (err: any) {
      toast.error('Failed to load meeting history', err?.response?.data?.message || err.message)
    } finally {
      setHistoryLoading(false)
    }
  }, [
    search,
    filterCustomerId,
    filterFrom,
    filterTo,
    onlyTranscript,
    onlySummary,
    onlyRecording,
    onlyUnlinked,
    page,
  ])

  const loadUpcoming = useCallback(async () => {
    setUpcomingLoading(true)
    try {
      const res = await api.get('/zoom/meetings', {
        params: { view: 'upcoming', limit: 100 },
      })
      setUpcomingMeetings(res.data.data || [])
    } catch {
      setUpcomingMeetings([])
    } finally {
      setUpcomingLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    void loadUpcoming()
    api
      .get('/customers', { params: { limit: 200 } })
      .then((res) => setCustomers(res.data.data || []))
      .catch(() => setCustomers([]))
  }, [currentCompany?.id])

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory()
    }, 180)
    return () => clearTimeout(timer)
  }, [loadHistory])

  const handleManualSync = async () => {
    setSyncing(true)
    try {
      const res = await api.post('/zoom/sync', { scope: 'all', immediate: true })
      const warnings: string[] = res.data?.summary?.warnings || []
      toast.success(
        warnings.length > 0 ? 'Zoom sync completed with notices' : 'Zoom synchronised'
      )
      await Promise.all([loadStatus(), loadHistory(), loadUpcoming(), refreshBootstrap()])
      setHubRefreshKey((k) => k + 1)
    } catch (err: any) {
      toast.error('Zoom sync failed', err?.response?.data?.message || err.message)
    } finally {
      setSyncing(false)
    }
  }

  const handleCloseDetail = () => {
    setSelectedMeetingId(null)
    if (routeMeetingId) navigate('/admin/meets', { replace: true })
  }

  const handleCloseHubDetail = () => {
    setSelectedHubItemId(null)
    if (searchParams.has('hubItemId')) {
      const next = new URLSearchParams(searchParams)
      next.delete('hubItemId')
      setSearchParams(next, { replace: true })
    }
  }

  const connected = Boolean(statusData?.connected)
  const capabilities: Record<string, ZoomCapabilityStatus> = statusData?.capabilities || {}
  const syncWarnings: string[] = Array.isArray(statusData?.sync_summary?.warnings)
    ? statusData.sync_summary.warnings
    : []
  const pendingCount = Number(statusData?.counts?.pending_approvals || statusData?.pendingApprovalsCount || 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meets"
        subtitle="Launch external Zoom meetings, sync Canvas docs, Hub files, notes, recordings & transcripts, link to projects, and build AI-assisted projects"
        actions={
          <>
            {connected && (
              <>
                <Button variant="outline" size="sm" onClick={handleManualSync} disabled={syncing}>
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing...' : 'Sync Now'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLaunchMode('scheduled')
                    setLaunchOpen(true)
                  }}
                >
                  <Calendar className="w-4 h-4" /> Schedule Meeting
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setLaunchMode('instant')
                    setLaunchOpen(true)
                  }}
                >
                  <Video className="w-4 h-4" /> Launch Meeting
                </Button>
              </>
            )}
            <Link to="/admin/settings/zoom">
              <Button variant={connected ? 'ghost' : 'primary'} size="sm">
                <Settings className="w-4 h-4" /> {connected ? 'Zoom Settings' : 'Connect Zoom'}
              </Button>
            </Link>
          </>
        }
      />

      {/* Onboarding Banner when Zoom not yet connected */}
      {statusData && !connected && (
        <Card className="p-5 bg-gradient-to-r from-slate-50 to-indigo-50/40 dark:from-slate-900 dark:to-indigo-950/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              <Video className="w-4 h-4 text-brand" /> Zoom Integration Not Connected
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Configure your Zoom OAuth Client ID, Client Secret, and Webhook Secret Token under <strong>Settings → Zoom Integration</strong> to launch Zoom meetings, sync recordings, transcripts, AI summaries, chats, and contacts.
            </p>
          </div>
          <Link to="/admin/settings/zoom" className="shrink-0">
            <Button size="sm">
              <Settings className="w-4 h-4" /> Configure Zoom
            </Button>
          </Link>
        </Card>
      )}

      {/* Last Sync Status & Metrics Bar */}
      {statusData && (
        <Card className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold border ${
                connected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
              }`}
            >
              {connected ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
              {connected
                ? `Connected${statusData.zoomUserEmail ? ` · ${statusData.zoomUserEmail}` : ''}`
                : 'Disconnected'}
            </span>
            <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              Last sync:{' '}
              {statusData.lastSyncAt
                ? new Date(statusData.lastSyncAt).toLocaleString()
                : 'Never'}
            </span>
            {statusData.lastSyncStatus && statusData.lastSyncStatus !== 'idle' && (
              <StatusBadge status={statusData.lastSyncStatus} />
            )}
            {statusData.counts?.active_jobs > 0 && (
              <span className="text-brand font-semibold">
                {statusData.counts.active_jobs} background job(s) active
              </span>
            )}
            {syncWarnings.length > 0 && noticesHidden && (
              <button
                type="button"
                onClick={() => setNoticesHiddenPersisted(false)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/80 dark:hover:bg-amber-950/70 transition cursor-pointer"
              >
                <AlertCircle className="w-3 h-3" />
                {syncWarnings.length} scope notice{syncWarnings.length === 1 ? '' : 's'} (hidden) · Show
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              <strong className="text-slate-900 dark:text-white">{statusData.counts?.history || 0}</strong> past
            </span>
            <span>·</span>
            <span>
              <strong className="text-slate-900 dark:text-white">{statusData.counts?.hub_items || 0}</strong> hub items
            </span>
            <span>·</span>
            <span>
              <strong className="text-slate-900 dark:text-white">{statusData.counts?.upcoming || 0}</strong> upcoming
            </span>
            <span>·</span>
            <span>
              <strong className="text-slate-900 dark:text-white">{statusData.counts?.chats || 0}</strong> chats
            </span>
            <span>·</span>
            <span>
              <strong className="text-slate-900 dark:text-white">{statusData.counts?.contacts || 0}</strong> contacts
            </span>
          </div>
        </Card>
      )}

      {syncWarnings.length > 0 && !noticesHidden && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">Some Zoom features reported plan or scope notices:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {syncWarnings.slice(0, 5).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/admin/settings/zoom"
              className="text-[11px] font-semibold underline underline-offset-2 text-amber-800 dark:text-amber-300 hover:opacity-80"
            >
              Zoom Settings
            </Link>
            <button
              type="button"
              onClick={() => setNoticesHiddenPersisted(true)}
              aria-label="Hide Zoom scope notices"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-900/50 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Hide
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 w-fit max-w-full overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'history', label: 'Meeting History', icon: History, count: statusData?.counts?.history },
            { id: 'hub', label: 'Canvas & Hub', icon: Layers, count: statusData?.counts?.hub_items },
            { id: 'calendar', label: 'Calendar', icon: Calendar, count: statusData?.counts?.upcoming },
            { id: 'chats', label: 'Chats', icon: MessageSquare, count: statusData?.counts?.chats },
            { id: 'contacts', label: 'Contacts', icon: Users, count: statusData?.counts?.contacts },
            { id: 'approvals', label: 'Approvals', icon: ListChecks, count: pendingCount, highlight: pendingCount > 0 },
          ] as Array<{ id: MeetsTab; label: string; icon: any; count?: number; highlight?: boolean }>
        ).map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-brand' : 'text-slate-400'}`} />
              <span>{t.label}</span>
              {typeof t.count === 'number' && t.count > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                    t.highlight
                      ? 'bg-amber-500 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* TAB 1: MEETING HISTORY & SEARCH */}
      {tab === 'history' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setPage(1)
                  }}
                  placeholder="Search meetings, transcripts, AI summaries, notes, or participants..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={filterCustomerId}
                  onChange={(e) => {
                    setFilterCustomerId(e.target.value)
                    setPage(1)
                  }}
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                >
                  <option value="">All Clients</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <input
                  type="date"
                  value={filterFrom}
                  onChange={(e) => {
                    setFilterFrom(e.target.value)
                    setPage(1)
                  }}
                  title="From date"
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <input
                  type="date"
                  value={filterTo}
                  onChange={(e) => {
                    setFilterTo(e.target.value)
                    setPage(1)
                  }}
                  title="To date"
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyTranscript}
                  onChange={(e) => {
                    setOnlyTranscript(e.target.checked)
                    setPage(1)
                  }}
                  className="w-3.5 h-3.5 rounded"
                />
                Has Transcript
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlySummary}
                  onChange={(e) => {
                    setOnlySummary(e.target.checked)
                    setPage(1)
                  }}
                  className="w-3.5 h-3.5 rounded"
                />
                Has AI Summary
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyRecording}
                  onChange={(e) => {
                    setOnlyRecording(e.target.checked)
                    setPage(1)
                  }}
                  className="w-3.5 h-3.5 rounded"
                />
                Has Recording
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyUnlinked}
                  onChange={(e) => {
                    setOnlyUnlinked(e.target.checked)
                    setPage(1)
                  }}
                  className="w-3.5 h-3.5 rounded"
                />
                Unlinked Only
              </label>
            </div>
          </Card>

          {historyLoading && historyMeetings.length === 0 ? (
            <Card className="p-10 text-center text-sm text-slate-400">
              Loading meeting history...
            </Card>
          ) : historyMeetings.length === 0 ? (
            <Card className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                No historical Zoom meetings found.
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Past meetings appear here automatically after Zoom meetings end via webhooks or when you run a manual sync.
              </p>
              {connected && (
                <div className="flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={handleManualSync} disabled={syncing}>
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Sync History
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setLaunchMode('instant')
                      setLaunchOpen(true)
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Launch Meeting
                  </Button>
                </div>
              )}
            </Card>
          ) : (
            <div className="space-y-3">
              {historyMeetings.map((m) => (
                <Card
                  key={m.id}
                  className="p-4 sm:p-5 hover:border-brand/40 transition-colors space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedMeetingId(m.id)}
                          className="text-base font-bold text-slate-900 dark:text-white hover:text-brand text-left cursor-pointer"
                        >
                          {m.topic}
                        </button>
                        {m.has_ai_summary && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-soft text-brand-soft border border-brand/20">
                            AI Summary
                          </span>
                        )}
                        {m.has_transcript && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800">
                            Transcript
                          </span>
                        )}
                        {m.has_recording && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                            Recording
                          </span>
                        )}
                        {(m.pending_action_items_count || 0) > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                            {m.pending_action_items_count} Pending Approval
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                        {m.start_time && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5" />
                            {new Date(m.start_time).toLocaleString()}
                          </span>
                        )}
                        {m.duration_minutes ? <span>{m.duration_minutes} min</span> : null}
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" /> {m.participant_count} participants
                        </span>
                      </div>

                      {m.search_snippet ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {renderHighlightedSnippet(m.search_snippet)}
                        </p>
                      ) : m.ai_summary_overview ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {m.ai_summary_overview}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {m.customer && (
                          <Link
                            to={`/admin/customers/${m.customer.id}/view`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-brand"
                          >
                            <Building2 className="w-3 h-3 text-brand" /> {m.customer.name}
                          </Link>
                        )}
                        {m.colab_project_slug && (
                          <Link
                            to={`/admin/colab/workspace/${m.colab_project_slug}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-brand-soft text-brand-soft"
                          >
                            <FolderKanban className="w-3 h-3" /> {m.colab_project_name || m.colab_project_slug}
                          </Link>
                        )}
                        {m.project && !m.colab_project_slug && (
                          <Link
                            to={`/admin/colab/local/${m.project.id}/edit`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-brand-soft text-brand-soft"
                          >
                            <FolderKanban className="w-3 h-3" /> {m.project.name}
                          </Link>
                        )}
                        {!m.customer &&
                          !m.colab_project_slug &&
                          !m.project &&
                          (m.suggested_links_json?.customers?.length ||
                            m.suggested_links_json?.projects?.length) ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                            <Sparkles className="w-3 h-3" /> Client/project match suggested
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => setSelectedMeetingId(m.id)}>
                        <FileText className="w-3.5 h-3.5" /> Inspect
                      </Button>
                      {colabStatus.connected && (
                        <Button
                          size="sm"
                          onClick={() => {
                            const qs = new URLSearchParams({ meetingId: String(m.id) })
                            if (m.colab_project_slug) {
                              qs.set('mode', 'edit')
                              qs.set('slug', m.colab_project_slug)
                            }
                            navigate(`/admin/colab/ai?${qs.toString()}`)
                          }}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {m.colab_project_slug ? 'Update Project' : 'Generate Project'}
                        </Button>
                      )}
                      {m.recording_share_url && (
                        <a
                          href={m.recording_share_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open Zoom Cloud Recording"
                        >
                          <Button size="sm" variant="ghost">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Button>
                        </a>
                      )}
                    </div>
                  </div>
                </Card>
              ))}

              {historyMeta.last_page > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
                  <span>
                    Page {historyMeta.current_page} of {historyMeta.last_page} ({historyMeta.total} meetings)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page >= historyMeta.last_page}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 1B: CANVAS & HUB */}
      {tab === 'hub' && (
        <MeetsHubTab
          key={hubRefreshKey}
          connected={connected}
          customers={customers}
          capabilities={capabilities}
          onSelectHubItem={(id) => setSelectedHubItemId(id)}
          onChanged={() => {
            void loadStatus()
            void refreshBootstrap()
          }}
        />
      )}

      {/* TAB 2: CALENDAR */}
      {tab === 'calendar' && (
        <MeetsCalendarTab
          meetings={upcomingMeetings}
          loading={upcomingLoading}
          connected={connected}
          onSelectMeeting={(id) => setSelectedMeetingId(id)}
          onScheduleNew={() => {
            setLaunchMode('scheduled')
            setLaunchOpen(true)
          }}
        />
      )}

      {/* TAB 3: CHATS */}
      {tab === 'chats' && (
        <MeetsChatsTab
          chatCapability={capabilities.chats}
          onSelectMeeting={(id) => setSelectedMeetingId(id)}
        />
      )}

      {/* TAB 4: CONTACTS */}
      {tab === 'contacts' && (
        <MeetsContactsTab
          customers={customers}
          contactCapability={capabilities.contacts}
        />
      )}

      {/* TAB 5: APPROVALS */}
      {tab === 'approvals' && (
        <MeetsApprovalsTab
          onSelectMeeting={(id) => setSelectedMeetingId(id)}
          onChanged={() => {
            void loadStatus()
            void loadHistory()
            void refreshBootstrap()
          }}
        />
      )}

      {/* Launch / Schedule External Zoom Meeting Modal */}
      <LaunchMeetingModal
        open={launchOpen}
        initialMode={launchMode}
        customers={customers}
        onClose={() => setLaunchOpen(false)}
        onCreated={() => {
          void loadUpcoming()
          void loadStatus()
        }}
      />

      {/* Meeting Detail Modal */}
      <MeetingDetailModal
        meetingId={selectedMeetingId}
        customers={customers}
        onClose={handleCloseDetail}
        onUpdated={() => {
          void loadStatus()
          void loadHistory()
          void loadUpcoming()
          void refreshBootstrap()
          setHubRefreshKey((k) => k + 1)
        }}
      />

      {/* Canvas & Hub Item Detail Modal */}
      <HubItemDetailModal
        hubItemId={selectedHubItemId}
        customers={customers}
        onClose={handleCloseHubDetail}
        onSelectMeeting={(id) => setSelectedMeetingId(id)}
        onUpdated={() => {
          void loadStatus()
          void refreshBootstrap()
          setHubRefreshKey((k) => k + 1)
        }}
      />
    </div>
  )
}
