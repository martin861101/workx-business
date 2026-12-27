import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, Select, StatusBadge } from '../../components/ui/Primitives'

type StorageType = 'local' | 'r2'
type BackupFrequency =
  | 'manual'
  | 'hourly'
  | 'every_6_hours'
  | 'every_12_hours'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom'
type R2Jurisdiction = 'default' | 'eu' | 'fedramp'

interface BackupConfig {
  storage_type: StorageType
  schedule_enabled: boolean
  frequency: BackupFrequency
  cron_expression: string
  timezone: string
  retention_count: number
  keep_local_copy: boolean
  r2_account_id: string
  r2_jurisdiction: R2Jurisdiction
  r2_bucket: string
  r2_prefix: string
  r2_endpoint: string | null
  has_r2_credentials: boolean
  scheduler_active: boolean
  next_run_at: string | null
  last_run_at: string | null
  last_status: 'running' | 'success' | 'failed' | null
  last_error: string | null
  last_filename: string | null
  updated_at: string | null
}

interface LocalBackupEntry {
  name: string
  size: number
  created_at: string
  location: 'local'
}

interface R2BackupEntry {
  name: string
  key: string
  size: number
  created_at: string
  location: 'r2'
  bucket: string
}

interface BackupRunEntry {
  id: number
  filename: string
  storage_type: StorageType
  trigger_type: 'manual' | 'scheduled'
  status: 'running' | 'success' | 'failed'
  size_bytes: number
  r2_bucket: string | null
  r2_key: string | null
  local_kept: boolean
  error_message: string | null
  started_at: string
  completed_at: string | null
}

const FREQUENCY_OPTIONS: Array<{ value: BackupFrequency; label: string; cron?: string }> = [
  { value: 'manual', label: 'Manual only (Cron off)' },
  { value: 'hourly', label: 'Every hour (at :00)', cron: '0 * * * *' },
  { value: 'every_6_hours', label: 'Every 6 hours', cron: '0 */6 * * *' },
  { value: 'every_12_hours', label: 'Every 12 hours', cron: '0 */12 * * *' },
  { value: 'daily', label: 'Daily at 02:00', cron: '0 2 * * *' },
  { value: 'weekly', label: 'Weekly (Sunday 02:00)', cron: '0 2 * * 0' },
  { value: 'monthly', label: 'Monthly (1st at 02:00)', cron: '0 2 1 * *' },
  { value: 'custom', label: 'Custom cron expression' },
]

const COMMON_TIMEZONES = [
  'Africa/Johannesburg',
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
]

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

function previewEndpoint(accountRaw: string, jurisdiction: R2Jurisdiction): string | null {
  const trimmed = accountRaw.trim()
  const match = trimmed.match(/([a-f0-9]{32})/i)
  if (!match) return null
  const id = match[1].toLowerCase()
  const sub = jurisdiction === 'default' ? '' : `.${jurisdiction}`
  return `https://${id}${sub}.r2.cloudflarestorage.com`
}

export function BackupSettingsPanel() {
  const { currentCompany } = useAuth()
  const toast = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testingR2, setTestingR2] = useState(false)
  const [runningBackup, setRunningBackup] = useState(false)
  const [refreshingList, setRefreshingList] = useState(false)

  const [savedConfig, setSavedConfig] = useState<BackupConfig | null>(null)
  const [form, setForm] = useState({
    storage_type: 'local' as StorageType,
    frequency: 'manual' as BackupFrequency,
    cron_expression: '0 2 * * *',
    timezone: 'Africa/Johannesburg',
    retention_count: '14',
    keep_local_copy: false,
    r2_account_id: '',
    r2_jurisdiction: 'default' as R2Jurisdiction,
    r2_bucket: '',
    r2_prefix: 'cashtrack-backups',
    r2_access_key_id: '',
    r2_secret_access_key: '',
    remove_r2_credentials: false,
  })

  const [r2TestResult, setR2TestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [localBackups, setLocalBackups] = useState<LocalBackupEntry[]>([])
  const [r2Backups, setR2Backups] = useState<R2BackupEntry[]>([])
  const [r2Configured, setR2Configured] = useState(false)
  const [r2Error, setR2Error] = useState<string | null>(null)
  const [runs, setRuns] = useState<BackupRunEntry[]>([])

  const applyConfigToForm = useCallback((cfg: BackupConfig) => {
    setSavedConfig(cfg)
    setForm({
      storage_type: cfg.storage_type || 'local',
      frequency: cfg.frequency || 'manual',
      cron_expression: cfg.cron_expression || '0 2 * * *',
      timezone: cfg.timezone || 'Africa/Johannesburg',
      retention_count: String(cfg.retention_count ?? 14),
      keep_local_copy: Boolean(cfg.keep_local_copy),
      r2_account_id: cfg.r2_account_id || '',
      r2_jurisdiction: cfg.r2_jurisdiction || 'default',
      r2_bucket: cfg.r2_bucket || '',
      r2_prefix: cfg.r2_prefix ?? 'cashtrack-backups',
      r2_access_key_id: '',
      r2_secret_access_key: '',
      remove_r2_credentials: false,
    })
  }, [])

  const loadBackupsList = useCallback(async () => {
    setRefreshingList(true)
    try {
      const res = await api.get('/backups')
      setLocalBackups(res.data?.data || [])
      setR2Backups(res.data?.r2 || [])
      setR2Configured(Boolean(res.data?.r2_configured))
      setR2Error(res.data?.r2_error || null)
      setRuns(res.data?.runs || [])
    } finally {
      setRefreshingList(false)
    }
  }, [])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [cfgRes, listRes] = await Promise.all([api.get('/backups/config'), api.get('/backups')])
      if (cfgRes.data?.data) {
        applyConfigToForm(cfgRes.data.data)
      }
      setLocalBackups(listRes.data?.data || [])
      setR2Backups(listRes.data?.r2 || [])
      setR2Configured(Boolean(listRes.data?.r2_configured))
      setR2Error(listRes.data?.r2_error || null)
      setRuns(listRes.data?.runs || [])
    } catch (err: any) {
      toast.error('Failed to load backup settings', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }, [applyConfigToForm, toast])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const effectiveCron = useMemo(() => {
    if (form.frequency === 'manual') return null
    if (form.frequency === 'custom') return form.cron_expression.trim()
    return FREQUENCY_OPTIONS.find((f) => f.value === form.frequency)?.cron || form.cron_expression
  }, [form.frequency, form.cron_expression])

  const resolvedEndpoint = useMemo(
    () => previewEndpoint(form.r2_account_id, form.r2_jurisdiction),
    [form.r2_account_id, form.r2_jurisdiction]
  )

  const hasUnsavedChanges = useMemo(() => {
    if (!savedConfig) return false
    return (
      form.storage_type !== savedConfig.storage_type ||
      form.frequency !== savedConfig.frequency ||
      (form.frequency === 'custom' && form.cron_expression.trim() !== savedConfig.cron_expression) ||
      form.timezone !== savedConfig.timezone ||
      Number(form.retention_count) !== savedConfig.retention_count ||
      form.keep_local_copy !== savedConfig.keep_local_copy ||
      form.r2_account_id.trim() !== (savedConfig.r2_account_id || '') ||
      form.r2_jurisdiction !== (savedConfig.r2_jurisdiction || 'default') ||
      form.r2_bucket.trim() !== (savedConfig.r2_bucket || '') ||
      form.r2_prefix.trim() !== (savedConfig.r2_prefix ?? '') ||
      Boolean(form.r2_access_key_id.trim()) ||
      Boolean(form.r2_secret_access_key.trim()) ||
      form.remove_r2_credentials
    )
  }, [form, savedConfig])

  const timezoneOptions = useMemo(() => {
    const set = new Set(COMMON_TIMEZONES)
    if (form.timezone) set.add(form.timezone)
    return Array.from(set)
  }, [form.timezone])

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setR2TestResult(null)
    try {
      const payload: Record<string, unknown> = {
        storage_type: form.storage_type,
        frequency: form.frequency,
        cron_expression: form.frequency === 'custom' ? form.cron_expression.trim() : effectiveCron,
        timezone: form.timezone,
        retention_count: Number(form.retention_count || 0),
        keep_local_copy: form.keep_local_copy,
        r2_account_id: form.r2_account_id.trim(),
        r2_jurisdiction: form.r2_jurisdiction,
        r2_bucket: form.r2_bucket.trim(),
        r2_prefix: form.r2_prefix.trim(),
        remove_r2_credentials: form.remove_r2_credentials,
      }
      if (form.r2_access_key_id.trim() || form.r2_secret_access_key.trim()) {
        payload.r2_access_key_id = form.r2_access_key_id.trim()
        payload.r2_secret_access_key = form.r2_secret_access_key.trim()
      }

      const res = await api.put('/backups/config', payload)
      const updated: BackupConfig = res.data.data
      applyConfigToForm(updated)
      await loadBackupsList()
      toast.success(
        updated.scheduler_active
          ? `Backup settings saved · Cron active (${updated.cron_expression})`
          : 'Backup settings saved · Manual mode'
      )
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleTestR2 = async () => {
    setTestingR2(true)
    setR2TestResult(null)
    try {
      const payload: Record<string, unknown> = {
        r2_account_id: form.r2_account_id.trim(),
        r2_jurisdiction: form.r2_jurisdiction,
        r2_bucket: form.r2_bucket.trim(),
        r2_prefix: form.r2_prefix.trim(),
      }
      if (form.r2_access_key_id.trim() || form.r2_secret_access_key.trim()) {
        payload.r2_access_key_id = form.r2_access_key_id.trim()
        payload.r2_secret_access_key = form.r2_secret_access_key.trim()
      }
      const res = await api.post('/backups/test-r2', payload)
      setR2TestResult({
        ok: true,
        message: `Write, read, and delete verified on bucket "${res.data.bucket}" (${res.data.endpoint}).`,
      })
      toast.success('Cloudflare R2 connection verified')
    } catch (err: any) {
      const msg = err?.response?.data?.message || err.message
      setR2TestResult({ ok: false, message: msg })
      toast.error('R2 connection test failed', msg)
    } finally {
      setTestingR2(false)
    }
  }

  const handleRunBackup = async () => {
    setRunningBackup(true)
    try {
      const res = await api.post('/backups')
      const created = res.data?.data
      await Promise.all([
        api.get('/backups/config').then((r) => r.data?.data && applyConfigToForm(r.data.data)),
        loadBackupsList(),
      ])
      toast.success(
        created?.storage_type === 'r2'
          ? `SQL backup uploaded to R2 (${created.r2_bucket})`
          : 'PostgreSQL backup created locally'
      )
    } catch (err: any) {
      toast.error('Backup failed', err?.response?.data?.message || err.message)
      await loadBackupsList().catch(() => {})
    } finally {
      setRunningBackup(false)
    }
  }

  const deleteLocal = async (name: string) => {
    if (!confirm(`Delete local backup ${name}?`)) return
    try {
      await api.delete(`/backups/${encodeURIComponent(name)}`)
      await loadBackupsList()
      toast.success('Local backup deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const deleteR2 = async (item: R2BackupEntry) => {
    if (!confirm(`Delete R2 backup ${item.name} from bucket ${item.bucket}?`)) return
    try {
      await api.delete(
        `/backups/${encodeURIComponent(item.name)}?source=r2&key=${encodeURIComponent(item.key)}`
      )
      await loadBackupsList()
      toast.success('R2 backup deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  if (loading) {
    return (
      <Card className="p-6 text-sm text-slate-500 dark:text-slate-400">
        Loading backup configuration...
      </Card>
    )
  }

  const needR2Creds = !savedConfig?.has_r2_credentials || form.remove_r2_credentials

  return (
    <div className="space-y-6">
      <Card className="p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Database Backups &amp; Automation
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose local disk or Cloudflare R2 storage for full PostgreSQL (<code className="font-mono">pg_dump</code>) backups and automatic cron scheduling.
            </p>
          </div>
          {savedConfig?.scheduler_active ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" /> Cron Active
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 shrink-0">
              <Clock className="w-3.5 h-3.5" /> Manual Only
            </span>
          )}
        </div>

        <form onSubmit={handleSaveConfig} className="space-y-6">
          {/* Destination selector */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Backup Destination
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setForm((f) => ({ ...f, storage_type: 'local' }))
                  setR2TestResult(null)
                }}
                className={`flex items-start gap-3 p-4 rounded-2xl border text-left transition cursor-pointer ${
                  form.storage_type === 'local'
                    ? 'border-brand bg-brand-soft text-brand-soft shadow-sm'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="p-2 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-700/70 shrink-0">
                  <HardDrive className="w-5 h-5 text-brand" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Local Server Storage
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Save SQL dumps directly to the server volume (<code className="font-mono">/storage/backups</code>).
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, storage_type: 'r2' }))}
                className={`flex items-start gap-3 p-4 rounded-2xl border text-left transition cursor-pointer ${
                  form.storage_type === 'r2'
                    ? 'border-brand bg-brand-soft text-brand-soft shadow-sm'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="p-2 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-700/70 shrink-0">
                  <Cloud className="w-5 h-5 text-brand" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Cloudflare R2 Bucket
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Generate a PostgreSQL dump and upload it automatically to your R2 bucket.
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Immediate Cloudflare R2 Details Panel */}
          {form.storage_type === 'r2' && (
            <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/50 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Cloudflare R2 Bucket Details
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Enter your Cloudflare R2 S3-compatible credentials below.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                        ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    {savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                      ? 'Credentials saved'
                      : 'Credentials needed'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Cloudflare Account ID"
                  placeholder="32-character hex account ID"
                  required
                  value={form.r2_account_id}
                  onChange={(e) => setForm({ ...form, r2_account_id: e.target.value })}
                />
                <Input
                  label="R2 Bucket Name"
                  placeholder="e.g. cashtrack-backups"
                  required
                  value={form.r2_bucket}
                  onChange={(e) => setForm({ ...form, r2_bucket: e.target.value })}
                />
                <Input
                  label={
                    savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                      ? 'Access Key ID (saved — enter to replace)'
                      : 'Access Key ID'
                  }
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                      ? 'Leave blank to keep saved key'
                      : 'R2 S3 Access Key ID'
                  }
                  required={needR2Creds}
                  value={form.r2_access_key_id}
                  onChange={(e) => setForm({ ...form, r2_access_key_id: e.target.value })}
                />
                <Input
                  label={
                    savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                      ? 'Secret Access Key (saved — enter to replace)'
                      : 'Secret Access Key'
                  }
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    savedConfig?.has_r2_credentials && !form.remove_r2_credentials
                      ? 'Leave blank to keep saved secret'
                      : 'R2 S3 Secret Access Key'
                  }
                  required={needR2Creds}
                  value={form.r2_secret_access_key}
                  onChange={(e) => setForm({ ...form, r2_secret_access_key: e.target.value })}
                />
                <Input
                  label="Folder / Key Prefix (optional)"
                  placeholder="cashtrack-backups"
                  value={form.r2_prefix}
                  onChange={(e) => setForm({ ...form, r2_prefix: e.target.value })}
                />
                <Select
                  label="R2 Jurisdiction"
                  value={form.r2_jurisdiction}
                  onChange={(e) =>
                    setForm({ ...form, r2_jurisdiction: e.target.value as R2Jurisdiction })
                  }
                >
                  <option value="default">Default (Global)</option>
                  <option value="eu">European Union (EU)</option>
                  <option value="fedramp">FedRAMP</option>
                </Select>
              </div>

              {resolvedEndpoint && (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Resolved S3 Endpoint:{' '}
                  <code className="font-mono bg-white/80 dark:bg-slate-950 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                    {resolvedEndpoint}
                  </code>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.keep_local_copy}
                    onChange={(e) => setForm({ ...form, keep_local_copy: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 dark:border-slate-600"
                  />
                  Also keep a local copy on server disk
                </label>

                <Button
                  type="button"
                  variant="outline"
                  disabled={testingR2}
                  onClick={handleTestR2}
                >
                  <RefreshCw className={`w-4 h-4 ${testingR2 ? 'animate-spin' : ''}`} />
                  {testingR2 ? 'Testing R2...' : 'Test R2 Connection'}
                </Button>
              </div>

              {r2TestResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2 ${
                    r2TestResult.ok
                      ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900 dark:bg-emerald-950/35 dark:border-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50/80 border-rose-200 text-rose-900 dark:bg-rose-950/35 dark:border-rose-800 dark:text-rose-200'
                  }`}
                >
                  {r2TestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{r2TestResult.message}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Credentials are encrypted with AES-256-GCM in PostgreSQL and never exposed to browsers.
              </p>
            </div>
          )}

          {/* Frequency & Auto-Cronjob */}
          <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Backup Frequency &amp; Auto-Cronjob
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Saving automatically activates, updates, or stops the internal <code className="font-mono">node-cron</code> job.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Select
                label="Backup Frequency"
                value={form.frequency}
                onChange={(e) => {
                  const nextFreq = e.target.value as BackupFrequency
                  const preset = FREQUENCY_OPTIONS.find((o) => o.value === nextFreq)?.cron
                  setForm((f) => ({
                    ...f,
                    frequency: nextFreq,
                    cron_expression: preset || f.cron_expression,
                  }))
                }}
              >
                {FREQUENCY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>

              <Select
                label="Schedule Timezone"
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </Select>

              <Input
                label="Keep Last N Backups (0 = unlimited)"
                type="number"
                min={0}
                max={365}
                value={form.retention_count}
                onChange={(e) => setForm({ ...form, retention_count: e.target.value })}
              />
            </div>

            {form.frequency === 'custom' && (
              <div className="max-w-md space-y-1">
                <Input
                  label="Custom Cron Expression (5 fields)"
                  placeholder="30 3 * * *"
                  required
                  value={form.cron_expression}
                  onChange={(e) => setForm({ ...form, cron_expression: e.target.value })}
                />
                <p className="text-[11px] text-slate-400">
                  Format: <code className="font-mono">minute hour day month weekday</code> (e.g. <code className="font-mono">30 3 * * *</code> for 03:30 daily).
                </p>
              </div>
            )}

            {/* Auto-Cronjob Status Summary */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-400">Cron Schedule</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                  {effectiveCron ? `${effectiveCron} (${form.timezone})` : 'Disabled (Manual only)'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Next Scheduled Run</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {savedConfig?.scheduler_active && savedConfig?.next_run_at && !hasUnsavedChanges
                    ? new Date(savedConfig.next_run_at).toLocaleString()
                    : hasUnsavedChanges
                    ? 'Save settings to update schedule'
                    : 'Not scheduled'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Last Backup</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5 flex-wrap">
                  {savedConfig?.last_run_at ? (
                    <>
                      <span className="tabular-nums">
                        {new Date(savedConfig.last_run_at).toLocaleString()}
                      </span>
                      {savedConfig.last_status && <StatusBadge status={savedConfig.last_status} />}
                    </>
                  ) : (
                    <span>No runs recorded yet</span>
                  )}
                </div>
                {savedConfig?.last_status === 'failed' && savedConfig.last_error && (
                  <div className="text-rose-600 dark:text-rose-400 mt-1 break-words">
                    {savedConfig.last_error}
                  </div>
                )}
              </div>
            </div>
          </div>

          {hasUnsavedChanges && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              You have unsaved configuration changes. Save settings before running a manual backup or relying on the new cron schedule.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="submit" disabled={saving}>
              <Save className="w-4 h-4" />
              {saving ? 'Saving & Syncing Cron...' : 'Save Settings & Sync Cronjob'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={runningBackup || hasUnsavedChanges}
              onClick={handleRunBackup}
            >
              {runningBackup ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {runningBackup ? 'Running SQL Dump...' : 'Run Backup Now'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Stored Backups (R2 & Local) */}
      <Card className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Stored Backups</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Download or delete PostgreSQL <code className="font-mono">.sql</code> dumps from Cloudflare R2 and local server storage.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadBackupsList()}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingList ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        {r2Configured && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Cloud className="w-3.5 h-3.5 text-brand" /> Cloudflare R2 Backups
            </div>
            {r2Error && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                Could not list R2 bucket contents: {r2Error}
              </div>
            )}
            {r2Backups.length === 0 && !r2Error ? (
              <div className="text-xs text-slate-400 py-2">No SQL backups found in R2 yet.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {r2Backups.map((b) => (
                  <div key={b.key} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold truncate">{b.name}</div>
                      <div className="text-xs text-slate-400 tabular-nums">
                        {b.bucket} · {formatBytes(b.size)} · {new Date(b.created_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={`/api/v1/download-backup?source=r2&key=${encodeURIComponent(b.key)}&company=${currentCompany?.id}`}
                        aria-label={`Download ${b.name} from R2`}
                        className="p-2 rounded-lg hover:bg-brand-soft text-brand transition-colors"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        aria-label={`Delete ${b.name} from R2`}
                        onClick={() => void deleteR2(b)}
                        className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <HardDrive className="w-3.5 h-3.5 text-brand" /> Local Server Backups
          </div>
          {localBackups.length === 0 ? (
            <div className="text-xs text-slate-400 py-2">No local SQL backups found.</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {localBackups.map((b) => (
                <div key={b.name} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold truncate">{b.name}</div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {formatBytes(b.size)} · {new Date(b.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <a
                      href={`/api/v1/download-backup?file_name=${encodeURIComponent(b.name)}&company=${currentCompany?.id}`}
                      aria-label={`Download ${b.name}`}
                      className="p-2 rounded-lg hover:bg-brand-soft text-brand transition-colors"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      aria-label={`Delete ${b.name}`}
                      onClick={() => void deleteLocal(b.name)}
                      className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Recent Backup Activity */}
      <Card className="p-5 sm:p-6 space-y-3">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">Recent Backup Activity</h3>
        {runs.length === 0 ? (
          <div className="text-xs text-slate-400">No backup runs logged yet.</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {runs.map((r) => (
              <div key={r.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {r.filename}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold uppercase text-[10px]">
                      {r.storage_type === 'r2' ? 'R2' : 'Local'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold capitalize text-[10px]">
                      {r.trigger_type}
                    </span>
                  </div>
                  {r.error_message && (
                    <div className="text-rose-600 dark:text-rose-400 break-words">{r.error_message}</div>
                  )}
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-slate-400 tabular-nums">{formatBytes(r.size_bytes)}</span>
                  <span className="text-slate-400 tabular-nums">
                    {new Date(r.started_at).toLocaleString()}
                  </span>
                  <StatusBadge status={r.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
