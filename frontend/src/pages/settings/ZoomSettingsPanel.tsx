import React, { useEffect, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
  Video,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ZoomSettings } from '../../types'
import { Button, Card, Input } from '../../components/ui/Primitives'

export function ZoomSettingsPanel() {
  const { refreshBootstrap } = useAuth()
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const [settings, setSettings] = useState<ZoomSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [testing, setTesting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  const [form, setForm] = useState({
    client_id: '',
    client_secret: '',
    webhook_secret: '',
    auto_sync_enabled: true,
    auto_analyze_enabled: true,
  })

  const loadSettings = async () => {
    try {
      const res = await api.get('/zoom/settings')
      const d: ZoomSettings = res.data.data
      setSettings(d)
      setForm((prev) => ({
        ...prev,
        auto_sync_enabled: d.preferences.auto_sync_enabled,
        auto_analyze_enabled: d.preferences.auto_analyze_enabled,
      }))
    } catch (err: any) {
      toast.error('Failed to load Zoom settings', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSettings()
  }, [])

  // Handle OAuth redirect callback status parameters
  useEffect(() => {
    const oauthState = searchParams.get('zoom_oauth')
    if (!oauthState) return
    const reason = searchParams.get('reason')
    if (oauthState === 'connected') {
      toast.success('Zoom connected!', 'Initial sync has been queued in the background.')
      void refreshBootstrap()
      void loadSettings()
    } else if (oauthState === 'error') {
      toast.error('Zoom authorization failed', reason || 'Please verify your Zoom app credentials and redirect URL.')
    }
    const next = new URLSearchParams(searchParams)
    next.delete('zoom_oauth')
    next.delete('reason')
    setSearchParams(next, { replace: true })
  }, [searchParams])

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`${label} copied`)
    } catch {
      toast.error('Copy failed')
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setTestResult(null)
    try {
      const res = await api.put('/zoom/settings', {
        client_id: form.client_id.trim() || undefined,
        client_secret: form.client_secret.trim() || undefined,
        webhook_secret: form.webhook_secret.trim() || undefined,
        auto_sync_enabled: form.auto_sync_enabled,
        auto_analyze_enabled: form.auto_analyze_enabled,
      })
      setSettings(res.data.data)
      setForm((prev) => ({
        ...prev,
        client_id: '',
        client_secret: '',
        webhook_secret: '',
      }))
      await refreshBootstrap()
      toast.success('Zoom credentials encrypted & saved')
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleConnectOAuth = async () => {
    setConnecting(true)
    try {
      const res = await api.post('/zoom/oauth/start', { redirect_after: '/admin/settings/zoom' })
      if (res.data?.authorize_url) {
        window.location.href = res.data.authorize_url
        return
      }
      toast.error('Unable to start Zoom OAuth')
    } catch (err: any) {
      toast.error('OAuth start failed', err?.response?.data?.message || err.message)
      setConnecting(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api.post('/zoom/settings/test')
      setTestResult({
        ok: true,
        message: `Connected as ${res.data.user?.name || res.data.user?.email || 'Zoom User'}`,
      })
      toast.success('Zoom connection verified!')
      await loadSettings()
    } catch (err: any) {
      const msg = err?.response?.data?.message || err.message
      setTestResult({ ok: false, message: msg })
      toast.error('Connection test failed', msg)
    } finally {
      setTesting(false)
    }
  }

  const handleManualSync = async () => {
    setSyncing(true)
    try {
      await api.post('/zoom/sync', { scope: 'all', immediate: true })
      toast.success('Zoom synchronisation completed')
      await Promise.all([loadSettings(), refreshBootstrap()])
    } catch (err: any) {
      toast.error('Sync failed', err?.response?.data?.message || err.message)
    } finally {
      setSyncing(false)
    }
  }

  const handleDisconnect = async () => {
    if (!confirm('Disconnect Zoom OAuth for this company? Existing synced meeting history will be preserved.')) return
    try {
      const res = await api.post('/zoom/disconnect')
      setSettings(res.data.data)
      setTestResult(null)
      await refreshBootstrap()
      toast.success('Zoom disconnected')
    } catch (err: any) {
      toast.error('Disconnect failed', err?.response?.data?.message || err.message)
    }
  }

  const handleRemoveCredentials = async () => {
    if (!confirm('Remove all stored Zoom credentials (Client ID, Client Secret, Webhook Secret Token and OAuth tokens) for this company?')) return
    try {
      const res = await api.delete('/zoom/settings/credentials')
      setSettings(res.data.data)
      setTestResult(null)
      await refreshBootstrap()
      toast.success('Zoom credentials removed')
    } catch (err: any) {
      toast.error('Removal failed', err?.response?.data?.message || err.message)
    }
  }

  if (loading) {
    return (
      <Card className="p-6 text-sm text-slate-400">
        Loading Zoom integration settings...
      </Card>
    )
  }

  const s = settings
  const credBadge = (configured?: boolean) => (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${
        configured
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80'
          : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
      }`}
    >
      {configured ? 'Encrypted & Saved' : 'Not Configured'}
    </span>
  )

  return (
    <div className="space-y-6">
      {/* Status Overview Card */}
      <Card className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="p-2.5 rounded-xl bg-brand-soft text-brand border border-brand/20 shrink-0">
              <Video className="w-5 h-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Zoom Integration — Meets
                </h2>
                {s?.connected ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                  </span>
                ) : s?.configured ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                    <AlertCircle className="w-3.5 h-3.5" /> Awaiting OAuth
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                    Not Connected
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Connect your company&apos;s Zoom Marketplace OAuth app to launch meetings externally, sync transcripts, AI summaries, chats, contacts, and automate post-meeting project workflows.
              </p>
            </div>
          </div>

          {s?.connected && (
            <Link to="/admin/meets" className="shrink-0">
              <Button size="sm" variant="outline">
                Open Meets <ExternalLink className="w-3.5 h-3.5" />
              </Button>
            </Link>
          )}
        </div>

        {s?.connected && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs">
            <div>
              <div className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                Authorized Account
              </div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                {s.account.zoom_user_name || 'Zoom User'}
              </div>
              <div className="text-slate-500 dark:text-slate-400 truncate">
                {s.account.zoom_user_email || s.account.zoom_account_id || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                Last Sync
              </div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5 capitalize">
                {s.status.last_sync_status || 'idle'}
              </div>
              <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                {s.status.last_sync_at ? new Date(s.status.last_sync_at).toLocaleString() : 'Not synced yet'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                Synced Records
              </div>
              <div className="font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {s.counts.history} past · {s.counts.upcoming} upcoming
              </div>
              <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                {s.counts.hub_items ?? 0} Canvas &amp; Hub · {s.counts.chats} chats · {s.counts.contacts} contacts
              </div>
            </div>
          </div>
        )}

        {s?.status.last_error && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{s.status.last_error}</span>
          </div>
        )}

        {testResult && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2 ${
              testResult.ok
                ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-200 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35 text-rose-700 dark:text-rose-300'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}

        {/* Encrypted Credentials Form */}
        <form onSubmit={handleSave} className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-brand shrink-0" />
            <span>
              Credentials are stored encrypted in PostgreSQL (AES-256-GCM) per company. Leave any secret input blank to preserve the saved value.
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Zoom Client ID
                </label>
                {credBadge(s?.credentials.has_client_id)}
              </div>
              <Input
                type="password"
                autoComplete="new-password"
                placeholder={s?.credentials.has_client_id ? '•••••••• (saved — enter to replace)' : 'Enter Zoom OAuth Client ID'}
                value={form.client_id}
                onChange={(e) => setForm({ ...form, client_id: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Zoom Client Secret
                </label>
                {credBadge(s?.credentials.has_client_secret)}
              </div>
              <Input
                type="password"
                autoComplete="new-password"
                placeholder={s?.credentials.has_client_secret ? '•••••••• (saved — enter to replace)' : 'Enter Zoom OAuth Client Secret'}
                value={form.client_secret}
                onChange={(e) => setForm({ ...form, client_secret: e.target.value })}
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Zoom Webhook Secret Token
                </label>
                {credBadge(s?.credentials.has_webhook_secret)}
              </div>
              <Input
                type="password"
                autoComplete="new-password"
                placeholder={
                  s?.credentials.has_webhook_secret
                    ? '•••••••• (saved — enter to replace)'
                    : 'Enter Zoom Event Subscriptions Secret Token (for HMAC-SHA256 & CRC validation)'
                }
                value={form.webhook_secret}
                onChange={(e) => setForm({ ...form, webhook_secret: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/35 cursor-pointer">
              <input
                type="checkbox"
                checked={form.auto_sync_enabled}
                onChange={(e) => setForm({ ...form, auto_sync_enabled: e.target.checked })}
                className="w-4 h-4 mt-0.5 rounded"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Automatic Background Sync
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Sync meetings, transcripts, Canvas docs, Hub files, chats &amp; contacts every {s?.environment.sync_interval_minutes || 15} min.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/35 cursor-pointer">
              <input
                type="checkbox"
                checked={form.auto_analyze_enabled}
                onChange={(e) => setForm({ ...form, auto_analyze_enabled: e.target.checked })}
                className="w-4 h-4 mt-0.5 rounded"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Automated Post-Meeting AI Workflow
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Extract decisions, deliverables, scope changes &amp; action items via Colab AI after meetings end.
                </div>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Credentials & Preferences'}
            </Button>

            <Button
              type="button"
              variant={s?.connected ? 'outline' : 'secondary'}
              disabled={!s?.configured || connecting}
              onClick={handleConnectOAuth}
            >
              <Link2 className="w-4 h-4" />
              {connecting ? 'Redirecting to Zoom...' : s?.connected ? 'Reconnect Zoom OAuth' : 'Connect Zoom Account'}
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!s?.configured || testing}
              onClick={handleTest}
            >
              <RefreshCw className={`w-4 h-4 ${testing ? 'animate-spin' : ''}`} />
              Test Connection
            </Button>

            {s?.connected && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={syncing}
                  onClick={handleManualSync}
                >
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing...' : 'Sync Now'}
                </Button>
                <Button type="button" variant="ghost" onClick={handleDisconnect}>
                  <Unplug className="w-4 h-4 text-rose-500" />
                  <span className="text-rose-600 dark:text-rose-400">Disconnect</span>
                </Button>
              </>
            )}

            {(s?.credentials.has_client_id ||
              s?.credentials.has_client_secret ||
              s?.credentials.has_webhook_secret) && (
              <Button type="button" variant="ghost" onClick={handleRemoveCredentials}>
                <Trash2 className="w-4 h-4 text-rose-500" />
                <span className="text-rose-600 dark:text-rose-400">Remove Credentials</span>
              </Button>
            )}
          </div>
        </form>
      </Card>

      {/* Non-Sensitive Environment & Zoom Marketplace Setup Reference */}
      {s && (
        <Card className="p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Zoom Marketplace Endpoints &amp; Server Configuration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Non-sensitive URLs and sync intervals are controlled by the server&apos;s <code className="font-mono">.env</code> file. Copy the endpoints below into your Zoom Marketplace General App.
            </p>
          </div>

          <div className="space-y-3 text-xs">
            {[
              { label: 'OAuth Redirect / Callback URL', value: s.environment.oauth_callback_url },
              { label: 'Event Notification Webhook URL (Shared)', value: s.environment.webhook_url },
              { label: 'Event Notification Webhook URL (Company-Scoped)', value: s.environment.company_webhook_url },
            ].map((item) => (
              <div
                key={item.label}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
              >
                <div className="min-w-0">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    {item.label}
                  </div>
                  <div className="font-mono text-slate-800 dark:text-slate-200 break-all mt-0.5">
                    {item.value}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => copyText(item.value, item.label)}
                  className="shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy
                </Button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
            <div className="p-3 rounded-xl border border-slate-200/75 dark:border-slate-800">
              <div className="text-slate-400 font-semibold">Zoom API Base URL</div>
              <div className="font-mono mt-0.5 break-all">{s.environment.api_base_url}</div>
            </div>
            <div className="p-3 rounded-xl border border-slate-200/75 dark:border-slate-800">
              <div className="text-slate-400 font-semibold">Auto-Sync / Reconcile</div>
              <div className="font-semibold mt-0.5 tabular-nums">
                Every {s.environment.sync_interval_minutes}m / {s.environment.reconcile_interval_minutes}m
              </div>
            </div>
            <div className="p-3 rounded-xl border border-slate-200/75 dark:border-slate-800">
              <div className="text-slate-400 font-semibold">History Lookback</div>
              <div className="font-semibold mt-0.5 tabular-nums">
                {s.environment.lookback_days} days
              </div>
            </div>
          </div>

          {s.account.oauth_scopes.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Granted OAuth Scopes ({s.account.oauth_scopes.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {s.account.oauth_scopes.map((sc) => (
                  <span
                    key={sc}
                    className="px-2 py-0.5 rounded-lg text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700"
                  >
                    {sc}
                  </span>
                ))}
              </div>
            </div>
          )}

          {Object.keys(s.capabilities || {}).length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Detected Zoom Feature Capabilities
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 text-xs">
                {Object.entries(s.capabilities).map(([key, cap]) => (
                  <div
                    key={key}
                    className={`p-3 rounded-xl border ${
                      cap.available
                        ? 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20'
                        : 'border-amber-200/80 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold capitalize">
                      <span>{key.replace(/_/g, ' ')}</span>
                      <span className={cap.available ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                        {cap.available ? 'Available' : 'Restricted'}
                      </span>
                    </div>
                    {!cap.available && cap.reason && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                        {cap.reason}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Recommended Zoom Marketplace Scopes (Canvas, Hub, Notes, Files &amp; Recordings)
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  copyText(
                    [
                      'docs:read:list_files',
                      'docs:read:file',
                      'docs:read:content',
                      'docs:write:export',
                      'docs:read:export',
                      'docs:read:list_archives',
                      'hub:read:list_shared_folders',
                      'hub:read:file_content',
                      'whiteboard:read:list_whiteboards',
                      'whiteboard:read:whiteboard',
                      'clips:read:list_clips',
                      'team_chat:read:list_user_files',
                      'team_chat:read:file',
                      'meeting:read:list_meetings',
                      'meeting:read:list_upcoming_meetings',
                      'meeting:read:list_summaries',
                      'meeting:read:summary',
                      'cloud_recording:read:meeting_transcript',
                      'cloud_recording:read:list_user_recordings',
                      'cloud_recording:read:list_recording_files',
                    ].join('\n'),
                    'Recommended Zoom scopes'
                  )
                }
              >
                <Copy className="w-3.5 h-3.5" /> Copy Scopes
              </Button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Add these scopes in your Zoom Marketplace OAuth app and click <strong className="text-slate-700 dark:text-slate-200">Reconnect Zoom</strong> to sync Zoom Docs / Canvas, Hub shared folders, My Notes, Whiteboards, Clips, Team Chat files, meeting summaries, transcripts, and cloud recordings.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                'docs:read:*',
                'docs:write:export',
                'hub:read:*',
                'whiteboard:read:*',
                'clips:read:*',
                'team_chat:read:list_user_files',
                'meeting:read:list_summaries',
                'cloud_recording:read:meeting_transcript',
                'cloud_recording:read:list_user_recordings',
              ].map((sc) => {
                const prefix = sc.replace(/\*$/, '')
                const hasIt = s.account.oauth_scopes.some((g) => g === sc || g.startsWith(prefix))
                return (
                  <span
                    key={sc}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-mono border ${
                      hasIt
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/80'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700'
                    }`}
                  >
                    {sc}
                  </span>
                )
              })}
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}
