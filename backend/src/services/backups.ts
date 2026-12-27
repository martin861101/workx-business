import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { randomBytes } from 'crypto'
import cron, { ScheduledTask } from 'node-cron'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { decryptJson, encryptJson, randomHash } from '../utils/crypto'

const execFileAsync = promisify(execFile)
const BACKUP_LOCK_KEY = 8842101

export type BackupStorageType = 'local' | 'r2'
export type BackupFrequency =
  | 'manual'
  | 'hourly'
  | 'every_6_hours'
  | 'every_12_hours'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom'
export type R2Jurisdiction = 'default' | 'eu' | 'fedramp'

export const FREQUENCY_CRON_MAP: Record<Exclude<BackupFrequency, 'manual' | 'custom'>, string> = {
  hourly: '0 * * * *',
  every_6_hours: '0 */6 * * *',
  every_12_hours: '0 */12 * * *',
  daily: '0 2 * * *',
  weekly: '0 2 * * 0',
  monthly: '0 2 1 * *',
}

export class BackupError extends Error {
  status: number
  publicMessage: string

  constructor(status: number, publicMessage: string) {
    super(publicMessage)
    this.status = status
    this.publicMessage = publicMessage
  }
}

export interface BackupSettingsRow {
  id: number
  storage_type: BackupStorageType
  schedule_enabled: boolean
  frequency: BackupFrequency
  cron_expression: string
  timezone: string
  retention_count: number
  keep_local_copy: boolean
  r2_account_id: string | null
  r2_jurisdiction: R2Jurisdiction
  r2_bucket: string | null
  r2_prefix: string
  r2_credentials_encrypted: string | null
  last_run_at: string | null
  last_status: 'running' | 'success' | 'failed' | null
  last_error: string | null
  last_filename: string | null
  updated_at: string | null
}

export interface PublicBackupConfig {
  storage_type: BackupStorageType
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

export interface BackupConfigInput {
  storage_type?: unknown
  frequency?: unknown
  cron_expression?: unknown
  timezone?: unknown
  retention_count?: unknown
  keep_local_copy?: unknown
  r2_account_id?: unknown
  r2_jurisdiction?: unknown
  r2_bucket?: unknown
  r2_prefix?: unknown
  r2_access_key_id?: unknown
  r2_secret_access_key?: unknown
  remove_r2_credentials?: unknown
}

export interface LocalBackupEntry {
  name: string
  size: number
  created_at: string
  location: 'local'
}

export interface R2BackupEntry {
  name: string
  key: string
  size: number
  created_at: string
  location: 'r2'
  bucket: string
}

export interface BackupRunRow {
  id: number
  filename: string
  storage_type: BackupStorageType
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

export interface R2ClientLike {
  send(command: any): Promise<any>
}

export type R2ClientFactory = (params: {
  accountId: string
  jurisdiction: R2Jurisdiction
  accessKeyId: string
  secretAccessKey: string
}) => R2ClientLike

let customR2ClientFactory: R2ClientFactory | null = null
let activeCronTask: ScheduledTask | null = null
let activeCronExpression: string | null = null
let activeCronTimezone: string | null = null
let backupInProgress = false

export function setR2ClientFactoryForTest(factory: R2ClientFactory | null): void {
  customR2ClientFactory = factory
}

function createR2Client(params: {
  accountId: string
  jurisdiction: R2Jurisdiction
  accessKeyId: string
  secretAccessKey: string
}): R2ClientLike {
  if (customR2ClientFactory) {
    return customR2ClientFactory(params)
  }
  return new S3Client({
    region: 'auto',
    endpoint: buildR2Endpoint(params.accountId, params.jurisdiction),
    forcePathStyle: true,
    credentials: {
      accessKeyId: params.accessKeyId,
      secretAccessKey: params.secretAccessKey,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
}

export function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof BackupError
      ? err.publicMessage
      : err instanceof Error
      ? err.message
      : String(err || 'Backup operation failed')
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]')
    .slice(0, 500)
}

export function normalizeR2AccountId(raw: string): {
  accountId: string
  detectedJurisdiction?: R2Jurisdiction
} {
  let trimmed = raw.trim()
  let detectedJurisdiction: R2Jurisdiction | undefined
  const urlMatch = trimmed.match(
    /^(?:https?:\/\/)?([a-f0-9]{32})\.(?:(eu|fedramp)\.)?r2\.cloudflarestorage\.com(?:\/.*)?$/i
  )
  if (urlMatch) {
    trimmed = urlMatch[1]
    const j = urlMatch[2]?.toLowerCase()
    if (j === 'eu' || j === 'fedramp') {
      detectedJurisdiction = j
    }
  }
  if (!/^[a-f0-9]{32}$/i.test(trimmed)) {
    throw new BackupError(422, 'Cloudflare Account ID must be a 32-character hexadecimal ID.')
  }
  return { accountId: trimmed.toLowerCase(), detectedJurisdiction }
}

export function normalizeR2Jurisdiction(raw: unknown): R2Jurisdiction {
  const val = String(raw || 'default').trim().toLowerCase()
  if (val === 'default' || val === 'eu' || val === 'fedramp') return val
  throw new BackupError(422, 'Invalid R2 jurisdiction. Expected default, eu, or fedramp.')
}

export function buildR2Endpoint(accountId: string, jurisdiction: R2Jurisdiction = 'default'): string {
  const sub = jurisdiction === 'default' ? '' : `.${jurisdiction}`
  return `https://${accountId}${sub}.r2.cloudflarestorage.com`
}

export function validateR2Bucket(raw: string): string {
  const bucket = raw.trim()
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new BackupError(
      422,
      'R2 Bucket name must be 3–63 characters using lowercase letters, numbers, and hyphens.'
    )
  }
  return bucket
}

export function sanitizeR2Prefix(raw: unknown): string {
  const str = String(raw ?? '').trim()
  if (!str) return ''
  if (/[\x00-\x1f]/.test(str) || str.split('/').some((seg) => seg === '..')) {
    throw new BackupError(422, 'R2 key prefix contains invalid path characters.')
  }
  const cleaned = str.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
  if (cleaned.length > 200) {
    throw new BackupError(422, 'R2 key prefix must be 200 characters or fewer.')
  }
  return cleaned
}

export function validateTimezone(raw: unknown): string {
  const tz = String(raw || 'Africa/Johannesburg').trim() || 'Africa/Johannesburg'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
    return tz
  } catch {
    throw new BackupError(422, `Invalid timezone: ${tz}`)
  }
}

export function validateCronExpression(raw: unknown): string {
  const expr = String(raw || '').trim().replace(/\s+/g, ' ')
  const parts = expr.split(' ')
  if (parts.length !== 5 || !cron.validate(expr)) {
    throw new BackupError(
      422,
      'Cron expression must be a valid 5-field schedule (minute hour day month weekday).'
    )
  }
  return expr
}

function parseCronField(field: string, min: number, max: number, allowSevenAsZero = false): Set<number> | null {
  if (field === '*') return null
  const out = new Set<number>()
  for (const part of field.split(',')) {
    const [rangePart, stepPart] = part.split('/')
    const step = stepPart !== undefined ? Number(stepPart) : 1
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error('Invalid cron step')
    }
    let start = min
    let end = max
    if (rangePart !== '*') {
      if (rangePart.includes('-')) {
        const [a, b] = rangePart.split('-').map(Number)
        if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) throw new Error('Invalid cron range')
        start = a
        end = b
      } else {
        const val = Number(rangePart)
        if (!Number.isInteger(val)) throw new Error('Invalid cron value')
        start = val
        end = stepPart !== undefined ? max : val
      }
    }
    for (let v = start; v <= end; v += step) {
      const normalized = allowSevenAsZero && v === 7 ? 0 : v
      if (normalized < min || normalized > max) throw new Error('Cron value out of bounds')
      out.add(normalized)
    }
  }
  return out
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

export function computeNextCronRun(
  expr: string,
  timezone: string,
  fromDate: Date = new Date()
): string | null {
  try {
    const parts = expr.trim().replace(/\s+/g, ' ').split(' ')
    if (parts.length !== 5) return null
    const minutes = parseCronField(parts[0], 0, 59)
    const hours = parseCronField(parts[1], 0, 23)
    const doms = parseCronField(parts[2], 1, 31)
    const months = parseCronField(parts[3], 1, 12)
    const dows = parseCronField(parts[4], 0, 6, true)

    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })

    // Start at the next whole minute
    let cursorMs = Math.floor(fromDate.getTime() / 60000) * 60000 + 60000
    const limitMs = cursorMs + 366 * 24 * 60 * 60 * 1000

    while (cursorMs <= limitMs) {
      const d = new Date(cursorMs)
      const partMap: Record<string, string> = {}
      for (const p of fmt.formatToParts(d)) {
        partMap[p.type] = p.value
      }
      const month = Number(partMap.month)
      const day = Number(partMap.day)
      const hour = Number(partMap.hour) % 24
      const minute = Number(partMap.minute)
      const dow = WEEKDAY_MAP[partMap.weekday] ?? 0

      const monthOk = !months || months.has(month)
      const domOk = !doms || doms.has(day)
      const dowOk = !dows || dows.has(dow)
      const dayOk = doms && dows ? domOk || dowOk : domOk && dowOk

      if (!monthOk || !dayOk) {
        // Jump forward to roughly start of next hour/day cleanly (advance by remaining hours in day)
        const minutesToNextDay = (24 - hour) * 60 - minute
        cursorMs += Math.max(1, minutesToNextDay) * 60000
        continue
      }

      if (hours && !hours.has(hour)) {
        const minutesToNextHour = 60 - minute
        cursorMs += Math.max(1, minutesToNextHour) * 60000
        continue
      }

      if (!minutes || minutes.has(minute)) {
        return d.toISOString()
      }

      cursorMs += 60000
    }
    return null
  } catch {
    return null
  }
}

function defaultSettingsRow(): BackupSettingsRow {
  return {
    id: 1,
    storage_type: 'local',
    schedule_enabled: false,
    frequency: 'manual',
    cron_expression: '0 2 * * *',
    timezone: 'Africa/Johannesburg',
    retention_count: 14,
    keep_local_copy: false,
    r2_account_id: null,
    r2_jurisdiction: 'default',
    r2_bucket: null,
    r2_prefix: 'cashtrack-backups',
    r2_credentials_encrypted: null,
    last_run_at: null,
    last_status: null,
    last_error: null,
    last_filename: null,
    updated_at: null,
  }
}

export async function getBackupConfigRow(): Promise<BackupSettingsRow> {
  const row = await queryOne<BackupSettingsRow>('SELECT * FROM backup_settings WHERE id = 1')
  return row ?? defaultSettingsRow()
}

function toPublicConfig(row: BackupSettingsRow): PublicBackupConfig {
  const schedulerActive = Boolean(
    activeCronTask && row.schedule_enabled && row.frequency !== 'manual'
  )
  const nextRunAt =
    row.schedule_enabled && row.frequency !== 'manual'
      ? computeNextCronRun(row.cron_expression, row.timezone)
      : null
  return {
    storage_type: row.storage_type,
    schedule_enabled: row.schedule_enabled,
    frequency: row.frequency,
    cron_expression: row.cron_expression,
    timezone: row.timezone,
    retention_count: row.retention_count,
    keep_local_copy: row.keep_local_copy,
    r2_account_id: row.r2_account_id || '',
    r2_jurisdiction: row.r2_jurisdiction || 'default',
    r2_bucket: row.r2_bucket || '',
    r2_prefix: row.r2_prefix || '',
    r2_endpoint: row.r2_account_id
      ? buildR2Endpoint(row.r2_account_id, row.r2_jurisdiction || 'default')
      : null,
    has_r2_credentials: Boolean(row.r2_credentials_encrypted),
    scheduler_active: schedulerActive,
    next_run_at: nextRunAt,
    last_run_at: row.last_run_at,
    last_status: row.last_status,
    last_error: row.last_error,
    last_filename: row.last_filename,
    updated_at: row.updated_at,
  }
}

export async function getPublicBackupConfig(): Promise<PublicBackupConfig> {
  const row = await getBackupConfigRow()
  return toPublicConfig(row)
}

function decryptR2Credentials(encrypted: string | null): {
  accessKeyId: string
  secretAccessKey: string
} | null {
  if (!encrypted) return null
  return decryptJson<{ accessKeyId: string; secretAccessKey: string }>(encrypted)
}

function resolveScheduleFields(input: BackupConfigInput, existing: BackupSettingsRow): {
  frequency: BackupFrequency
  schedule_enabled: boolean
  cron_expression: string
  timezone: string
} {
  const rawFreq = String(input.frequency ?? existing.frequency ?? 'manual').trim() as BackupFrequency
  const validFrequencies: BackupFrequency[] = [
    'manual',
    'hourly',
    'every_6_hours',
    'every_12_hours',
    'daily',
    'weekly',
    'monthly',
    'custom',
  ]
  if (!validFrequencies.includes(rawFreq)) {
    throw new BackupError(422, 'Unsupported backup frequency.')
  }

  const timezone = validateTimezone(input.timezone ?? existing.timezone)
  if (rawFreq === 'manual') {
    const fallbackCron = existing.cron_expression || '0 2 * * *'
    return {
      frequency: 'manual',
      schedule_enabled: false,
      cron_expression: fallbackCron,
      timezone,
    }
  }

  const cronExpression =
    rawFreq === 'custom'
      ? validateCronExpression(input.cron_expression ?? existing.cron_expression)
      : FREQUENCY_CRON_MAP[rawFreq]

  return {
    frequency: rawFreq,
    schedule_enabled: true,
    cron_expression: cronExpression,
    timezone,
  }
}

export async function saveBackupConfig(input: BackupConfigInput): Promise<PublicBackupConfig> {
  const existing = await getBackupConfigRow()

  const storageTypeRaw = String(input.storage_type ?? existing.storage_type ?? 'local').trim()
  if (storageTypeRaw !== 'local' && storageTypeRaw !== 'r2') {
    throw new BackupError(422, 'Storage type must be either local or r2.')
  }
  const storageType: BackupStorageType = storageTypeRaw

  const { frequency, schedule_enabled, cron_expression, timezone } = resolveScheduleFields(
    input,
    existing
  )

  const retentionRaw =
    input.retention_count !== undefined ? Number(input.retention_count) : existing.retention_count
  if (!Number.isInteger(retentionRaw) || retentionRaw < 0 || retentionRaw > 365) {
    throw new BackupError(422, 'Retention count must be a whole number between 0 and 365.')
  }

  const keepLocalCopy =
    input.keep_local_copy !== undefined
      ? Boolean(input.keep_local_copy)
      : existing.keep_local_copy

  let jurisdiction: R2Jurisdiction =
    input.r2_jurisdiction !== undefined
      ? normalizeR2Jurisdiction(input.r2_jurisdiction)
      : existing.r2_jurisdiction || 'default'

  const rawAccountId =
    input.r2_account_id !== undefined
      ? String(input.r2_account_id || '').trim()
      : existing.r2_account_id || ''

  let accountId: string | null = null
  if (rawAccountId) {
    const parsed = normalizeR2AccountId(rawAccountId)
    accountId = parsed.accountId
    if (parsed.detectedJurisdiction && input.r2_jurisdiction === undefined) {
      jurisdiction = parsed.detectedJurisdiction
    }
  } else if (storageType === 'r2') {
    throw new BackupError(422, 'Cloudflare Account ID is required when using R2 storage.')
  }

  const rawBucket =
    input.r2_bucket !== undefined
      ? String(input.r2_bucket || '').trim()
      : existing.r2_bucket || ''
  let bucket: string | null = null
  if (rawBucket) {
    bucket = validateR2Bucket(rawBucket)
  } else if (storageType === 'r2') {
    throw new BackupError(422, 'R2 Bucket name is required when using R2 storage.')
  }

  const prefix =
    input.r2_prefix !== undefined
      ? sanitizeR2Prefix(input.r2_prefix)
      : existing.r2_prefix ?? 'cashtrack-backups'

  const inputAccessKeyId = String(input.r2_access_key_id ?? '').trim()
  const inputSecretAccessKey = String(input.r2_secret_access_key ?? '').trim()
  const removeCreds = Boolean(input.remove_r2_credentials)

  let encryptedCreds: string | null = existing.r2_credentials_encrypted

  if (removeCreds) {
    if (storageType === 'r2') {
      throw new BackupError(
        422,
        'Cannot remove R2 credentials while Cloudflare R2 is the active backup storage.'
      )
    }
    encryptedCreds = null
  } else if (inputAccessKeyId || inputSecretAccessKey) {
    if (!inputAccessKeyId || !inputSecretAccessKey) {
      throw new BackupError(
        422,
        'Both R2 Access Key ID and Secret Access Key must be provided together.'
      )
    }
    encryptedCreds = encryptJson({
      accessKeyId: inputAccessKeyId,
      secretAccessKey: inputSecretAccessKey,
    })
  } else if (existing.r2_credentials_encrypted) {
    // Require re-entering credentials if destination account/jurisdiction changed
    const accountChanged = accountId !== (existing.r2_account_id || null)
    const jurisdictionChanged = jurisdiction !== (existing.r2_jurisdiction || 'default')
    if ((accountChanged || jurisdictionChanged) && accountId) {
      throw new BackupError(
        422,
        'Re-enter R2 Access Key ID and Secret Access Key to change the R2 account or endpoint.'
      )
    }
  }

  if (storageType === 'r2' && !encryptedCreds) {
    throw new BackupError(
      422,
      'Cloudflare R2 Access Key ID and Secret Access Key are required.'
    )
  }

  await pool.query(
    `INSERT INTO backup_settings (
      id, storage_type, schedule_enabled, frequency, cron_expression, timezone,
      retention_count, keep_local_copy, r2_account_id, r2_jurisdiction, r2_bucket,
      r2_prefix, r2_credentials_encrypted, updated_at
    ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
    ON CONFLICT (id) DO UPDATE SET
      storage_type = EXCLUDED.storage_type,
      schedule_enabled = EXCLUDED.schedule_enabled,
      frequency = EXCLUDED.frequency,
      cron_expression = EXCLUDED.cron_expression,
      timezone = EXCLUDED.timezone,
      retention_count = EXCLUDED.retention_count,
      keep_local_copy = EXCLUDED.keep_local_copy,
      r2_account_id = EXCLUDED.r2_account_id,
      r2_jurisdiction = EXCLUDED.r2_jurisdiction,
      r2_bucket = EXCLUDED.r2_bucket,
      r2_prefix = EXCLUDED.r2_prefix,
      r2_credentials_encrypted = EXCLUDED.r2_credentials_encrypted,
      updated_at = NOW()`,
    [
      storageType,
      schedule_enabled,
      frequency,
      cron_expression,
      timezone,
      retentionRaw,
      keepLocalCopy,
      accountId,
      jurisdiction,
      bucket,
      prefix,
      encryptedCreds,
    ]
  )

  await syncBackupCronJob()
  return getPublicBackupConfig()
}

async function resolveR2Params(input?: BackupConfigInput): Promise<{
  accountId: string
  jurisdiction: R2Jurisdiction
  bucket: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
}> {
  const existing = await getBackupConfigRow()

  let jurisdiction: R2Jurisdiction =
    input?.r2_jurisdiction !== undefined
      ? normalizeR2Jurisdiction(input.r2_jurisdiction)
      : existing.r2_jurisdiction || 'default'

  const rawAccountId =
    input?.r2_account_id !== undefined
      ? String(input.r2_account_id || '').trim()
      : existing.r2_account_id || ''

  if (!rawAccountId) {
    throw new BackupError(422, 'Cloudflare Account ID is required.')
  }
  const parsedAccount = normalizeR2AccountId(rawAccountId)
  const accountId = parsedAccount.accountId
  if (parsedAccount.detectedJurisdiction && input?.r2_jurisdiction === undefined) {
    jurisdiction = parsedAccount.detectedJurisdiction
  }

  const rawBucket =
    input?.r2_bucket !== undefined
      ? String(input.r2_bucket || '').trim()
      : existing.r2_bucket || ''
  if (!rawBucket) {
    throw new BackupError(422, 'R2 Bucket name is required.')
  }
  const bucket = validateR2Bucket(rawBucket)

  const prefix =
    input?.r2_prefix !== undefined
      ? sanitizeR2Prefix(input.r2_prefix)
      : existing.r2_prefix ?? 'cashtrack-backups'

  const inputAccessKeyId = String(input?.r2_access_key_id ?? '').trim()
  const inputSecretAccessKey = String(input?.r2_secret_access_key ?? '').trim()

  let creds: { accessKeyId: string; secretAccessKey: string } | null = null
  if (inputAccessKeyId || inputSecretAccessKey) {
    if (!inputAccessKeyId || !inputSecretAccessKey) {
      throw new BackupError(
        422,
        'Both R2 Access Key ID and Secret Access Key must be provided together.'
      )
    }
    creds = { accessKeyId: inputAccessKeyId, secretAccessKey: inputSecretAccessKey }
  } else {
    const accountChanged = accountId !== (existing.r2_account_id || null)
    const jurisdictionChanged = jurisdiction !== (existing.r2_jurisdiction || 'default')
    if (existing.r2_credentials_encrypted && (accountChanged || jurisdictionChanged)) {
      throw new BackupError(
        422,
        'Re-enter R2 Access Key ID and Secret Access Key to test a different account or endpoint.'
      )
    }
    creds = decryptR2Credentials(existing.r2_credentials_encrypted)
  }

  if (!creds) {
    throw new BackupError(
      422,
      'Cloudflare R2 Access Key ID and Secret Access Key are required.'
    )
  }

  return {
    accountId,
    jurisdiction,
    bucket,
    prefix,
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
  }
}

async function bodyToBuffer(body: any): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body)
  if (typeof body.transformToByteArray === 'function') {
    return Buffer.from(await body.transformToByteArray())
  }
  const chunks: Buffer[] = []
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

export async function testR2Connection(input: BackupConfigInput): Promise<{
  ok: true
  endpoint: string
  bucket: string
  prefix: string
}> {
  const params = await resolveR2Params(input)
  const client = createR2Client(params)
  const probeKey = `${params.prefix ? `${params.prefix}/` : ''}.cashtrack-probe-${randomHash(12)}`
  const payload = randomBytes(64)

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: params.bucket,
        Key: probeKey,
        Body: payload,
        ContentType: 'application/octet-stream',
      })
    )
    const res = await client.send(
      new GetObjectCommand({
        Bucket: params.bucket,
        Key: probeKey,
      })
    )
    const readBack = await bodyToBuffer(res?.Body)
    if (!readBack.equals(payload)) {
      throw new BackupError(422, 'R2 verification read-back mismatch.')
    }
    return {
      ok: true,
      endpoint: buildR2Endpoint(params.accountId, params.jurisdiction),
      bucket: params.bucket,
      prefix: params.prefix,
    }
  } catch (err) {
    if (err instanceof BackupError) throw err
    throw new BackupError(422, `R2 connection test failed: ${sanitizeErrorMessage(err)}`)
  } finally {
    await client
      .send(
        new DeleteObjectCommand({
          Bucket: params.bucket,
          Key: probeKey,
        })
      )
      .catch(() => {})
  }
}

export function getLocalBackupDir(): string {
  const dir = path.join(env.storageDir, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function listLocalBackups(): LocalBackupEntry[] {
  const dir = getLocalBackupDir()
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql') && !f.startsWith('.tmp-'))
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f))
      return {
        name: f,
        size: stat.size,
        created_at: stat.mtime.toISOString(),
        location: 'local' as const,
      }
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function getPrefixSlash(prefix: string): string {
  const clean = sanitizeR2Prefix(prefix)
  return clean ? `${clean}/` : ''
}

export function validateR2BackupKey(rawKey: string, prefix: string): string {
  const key = String(rawKey || '').trim()
  if (!key || key.startsWith('/') || key.includes('..') || /[\x00-\x1f\\]/.test(key)) {
    throw new BackupError(400, 'Invalid backup key.')
  }
  if (!key.endsWith('.sql')) {
    throw new BackupError(400, 'Backup key must target a .sql file.')
  }
  const expectedPrefix = getPrefixSlash(prefix)
  if (expectedPrefix && !key.startsWith(expectedPrefix)) {
    throw new BackupError(403, 'Backup key is outside the configured R2 prefix.')
  }
  return key
}

export async function listR2Backups(): Promise<{
  configured: boolean
  bucket: string | null
  files: R2BackupEntry[]
  error: string | null
}> {
  const row = await getBackupConfigRow()
  if (!row.r2_account_id || !row.r2_bucket || !row.r2_credentials_encrypted) {
    return { configured: false, bucket: row.r2_bucket, files: [], error: null }
  }

  try {
    const creds = decryptR2Credentials(row.r2_credentials_encrypted)!
    const client = createR2Client({
      accountId: row.r2_account_id,
      jurisdiction: row.r2_jurisdiction || 'default',
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
    })

    const prefixSlash = getPrefixSlash(row.r2_prefix || '')
    const items: R2BackupEntry[] = []
    let continuationToken: string | undefined

    do {
      const resp = await client.send(
        new ListObjectsV2Command({
          Bucket: row.r2_bucket,
          Prefix: prefixSlash || undefined,
          ContinuationToken: continuationToken,
        })
      )
      for (const obj of resp?.Contents || []) {
        const key = String(obj.Key || '')
        if (!key.endsWith('.sql')) continue
        const name = path.posix.basename(key)
        if (name.startsWith('.tmp-')) continue
        items.push({
          name,
          key,
          size: Number(obj.Size || 0),
          created_at: obj.LastModified
            ? new Date(obj.LastModified).toISOString()
            : new Date().toISOString(),
          location: 'r2',
          bucket: row.r2_bucket,
        })
      }
      continuationToken = resp?.IsTruncated ? resp?.NextContinuationToken : undefined
    } while (continuationToken)

    items.sort((a, b) => b.created_at.localeCompare(a.created_at))
    return { configured: true, bucket: row.r2_bucket, files: items, error: null }
  } catch (err) {
    return {
      configured: true,
      bucket: row.r2_bucket,
      files: [],
      error: sanitizeErrorMessage(err),
    }
  }
}

export async function listBackupRuns(limit = 25): Promise<BackupRunRow[]> {
  const res = await pool.query<BackupRunRow>(
    `SELECT id, filename, storage_type, trigger_type, status, size_bytes, r2_bucket, r2_key,
            local_kept, error_message, started_at, completed_at
     FROM backup_runs
     ORDER BY started_at DESC, id DESC
     LIMIT $1`,
    [limit]
  )
  return res.rows
}

async function runPgDumpToFile(outPath: string): Promise<void> {
  const pgEnv: NodeJS.ProcessEnv = { ...process.env }
  try {
    const parsed = new URL(env.databaseUrl)
    if (parsed.hostname) pgEnv.PGHOST = parsed.hostname
    if (parsed.port) pgEnv.PGPORT = parsed.port
    if (parsed.username) pgEnv.PGUSER = decodeURIComponent(parsed.username)
    if (parsed.password) pgEnv.PGPASSWORD = decodeURIComponent(parsed.password)
    const dbName = parsed.pathname.replace(/^\//, '')
    if (dbName) pgEnv.PGDATABASE = decodeURIComponent(dbName)
    const sslMode = parsed.searchParams.get('sslmode')
    if (sslMode) pgEnv.PGSSLMODE = sslMode
    await execFileAsync('pg_dump', ['-f', outPath], {
      env: pgEnv,
      maxBuffer: 10 * 1024 * 1024,
    })
  } catch (err) {
    // Fallback only if URL parsing itself failed (e.g. non-URL libpq conninfo string)
    if (err instanceof TypeError) {
      await execFileAsync('pg_dump', [env.databaseUrl, '-f', outPath], {
        env: pgEnv,
        maxBuffer: 10 * 1024 * 1024,
      })
      return
    }
    throw err
  }
}

async function pruneLocalBackups(retentionCount: number): Promise<void> {
  if (retentionCount <= 0) return
  const dir = getLocalBackupDir()
  const files = listLocalBackups()
  for (const old of files.slice(retentionCount)) {
    const p = path.join(dir, path.basename(old.name))
    if (fs.existsSync(p)) {
      fs.unlinkSync(p)
    }
  }
}

async function pruneR2Backups(
  client: R2ClientLike,
  bucket: string,
  prefix: string,
  retentionCount: number
): Promise<void> {
  if (retentionCount <= 0) return
  const prefixSlash = getPrefixSlash(prefix)
  const objects: Array<{ key: string; mtime: number }> = []
  let continuationToken: string | undefined

  do {
    const resp = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefixSlash || undefined,
        ContinuationToken: continuationToken,
      })
    )
    for (const obj of resp?.Contents || []) {
      const key = String(obj.Key || '')
      if (!key.endsWith('.sql')) continue
      objects.push({
        key,
        mtime: obj.LastModified ? new Date(obj.LastModified).getTime() : 0,
      })
    }
    continuationToken = resp?.IsTruncated ? resp?.NextContinuationToken : undefined
  } while (continuationToken)

  objects.sort((a, b) => b.mtime - a.mtime)
  for (const old of objects.slice(retentionCount)) {
    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: old.key,
      })
    )
  }
}

export async function runBackup(
  trigger: 'manual' | 'scheduled',
  overrideStorageType?: BackupStorageType
): Promise<{
  id: number
  name: string
  filename: string
  size: number
  created_at: string
  storage_type: BackupStorageType
  r2_bucket: string | null
  r2_key: string | null
  local_kept: boolean
} | null> {
  if (backupInProgress) {
    if (trigger === 'manual') {
      throw new BackupError(409, 'A backup is already in progress.')
    }
    console.warn('[Backup Cron] Skipping scheduled backup because another backup is running.')
    return null
  }

  const lockClient = await pool.connect()
  let locked = false
  try {
    const lockRes = await lockClient.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [BACKUP_LOCK_KEY]
    )
    locked = Boolean(lockRes.rows[0]?.locked)
    if (!locked) {
      if (trigger === 'manual') {
        throw new BackupError(409, 'A backup is already in progress.')
      }
      console.warn('[Backup Cron] Skipping scheduled backup because advisory lock is held.')
      return null
    }

    backupInProgress = true
    const config = await getBackupConfigRow()
    const storageType: BackupStorageType = overrideStorageType || config.storage_type || 'local'
    const filename = `cashtrack-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`

    let r2Params: Awaited<ReturnType<typeof resolveR2Params>> | null = null
    if (storageType === 'r2') {
      r2Params = await resolveR2Params()
    }

    const r2Key = r2Params
      ? `${r2Params.prefix ? `${r2Params.prefix}/` : ''}${filename}`
      : null

    const runRow = await queryOne<{ id: number; started_at: string }>(
      `INSERT INTO backup_runs (filename, storage_type, trigger_type, status, r2_bucket, r2_key, started_at)
       VALUES ($1, $2, $3, 'running', $4, $5, NOW())
       RETURNING id, started_at`,
      [filename, storageType, trigger, r2Params?.bucket || null, r2Key]
    )
    const runId = runRow!.id

    await pool.query(
      `INSERT INTO backup_settings (id, last_status, updated_at)
       VALUES (1, 'running', NOW())
       ON CONFLICT (id) DO UPDATE SET last_status = 'running', updated_at = NOW()`
    )

    const dir = getLocalBackupDir()
    const keepLocal = storageType === 'local' || Boolean(config.keep_local_copy)
    const dumpPath = path.join(dir, keepLocal ? filename : `.tmp-${filename}`)
    let success = false

    try {
      await runPgDumpToFile(dumpPath)
      const stat = fs.statSync(dumpPath)

      if (storageType === 'r2' && r2Params && r2Key) {
        const client = createR2Client(r2Params)
        const stream = fs.createReadStream(dumpPath)
        try {
          await client.send(
            new PutObjectCommand({
              Bucket: r2Params.bucket,
              Key: r2Key,
              Body: stream,
              ContentLength: stat.size,
              ContentType: 'application/sql',
            })
          )
        } finally {
          stream.destroy()
        }

        if (config.retention_count > 0) {
          await pruneR2Backups(client, r2Params.bucket, r2Params.prefix, config.retention_count).catch(
            (pruneErr) => console.error('[Backup] R2 retention cleanup error:', sanitizeErrorMessage(pruneErr))
          )
        }
      }

      if (keepLocal && config.retention_count > 0) {
        await pruneLocalBackups(config.retention_count).catch((pruneErr) =>
          console.error('[Backup] Local retention cleanup error:', sanitizeErrorMessage(pruneErr))
        )
      }

      await pool.query(
        `UPDATE backup_runs
         SET status = 'success', size_bytes = $1, local_kept = $2, completed_at = NOW()
         WHERE id = $3`,
        [stat.size, keepLocal, runId]
      )
      await pool.query(
        `UPDATE backup_settings
         SET last_run_at = NOW(), last_status = 'success', last_error = NULL,
             last_filename = $1, updated_at = NOW()
         WHERE id = 1`,
        [filename]
      )
      success = true

      return {
        id: runId,
        name: filename,
        filename,
        size: stat.size,
        created_at: stat.mtime.toISOString(),
        storage_type: storageType,
        r2_bucket: r2Params?.bucket || null,
        r2_key: r2Key,
        local_kept: keepLocal,
      }
    } catch (err) {
      const msg = sanitizeErrorMessage(err)
      await pool.query(
        `UPDATE backup_runs
         SET status = 'failed', error_message = $1, completed_at = NOW()
         WHERE id = $2`,
        [msg, runId]
      )
      await pool.query(
        `UPDATE backup_settings
         SET last_run_at = NOW(), last_status = 'failed', last_error = $1,
             last_filename = $2, updated_at = NOW()
         WHERE id = 1`,
        [msg, filename]
      )
      if (err instanceof BackupError) throw err
      throw new BackupError(500, `Backup failed: ${msg}`)
    } finally {
      if ((!keepLocal || !success) && fs.existsSync(dumpPath)) {
        fs.unlinkSync(dumpPath)
      }
    }
  } finally {
    backupInProgress = false
    if (locked) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [BACKUP_LOCK_KEY]).catch(() => {})
    }
    lockClient.release()
  }
}

export async function downloadR2Backup(rawKey: string): Promise<{
  body: any
  contentLength: number | undefined
  filename: string
  key: string
}> {
  const row = await getBackupConfigRow()
  if (!row.r2_account_id || !row.r2_bucket || !row.r2_credentials_encrypted) {
    throw new BackupError(404, 'Cloudflare R2 backup storage is not configured.')
  }
  const key = validateR2BackupKey(rawKey, row.r2_prefix || '')
  const creds = decryptR2Credentials(row.r2_credentials_encrypted)!
  const client = createR2Client({
    accountId: row.r2_account_id,
    jurisdiction: row.r2_jurisdiction || 'default',
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
  })
  const resp = await client.send(
    new GetObjectCommand({
      Bucket: row.r2_bucket,
      Key: key,
    })
  )
  if (!resp?.Body) {
    throw new BackupError(404, 'Backup object not found in R2.')
  }
  return {
    body: resp.Body,
    contentLength: resp.ContentLength ? Number(resp.ContentLength) : undefined,
    filename: path.posix.basename(key),
    key,
  }
}

export async function deleteR2Backup(rawKey: string): Promise<void> {
  const row = await getBackupConfigRow()
  if (!row.r2_account_id || !row.r2_bucket || !row.r2_credentials_encrypted) {
    throw new BackupError(404, 'Cloudflare R2 backup storage is not configured.')
  }
  const key = validateR2BackupKey(rawKey, row.r2_prefix || '')
  const creds = decryptR2Credentials(row.r2_credentials_encrypted)!
  const client = createR2Client({
    accountId: row.r2_account_id,
    jurisdiction: row.r2_jurisdiction || 'default',
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
  })
  await client.send(
    new DeleteObjectCommand({
      Bucket: row.r2_bucket,
      Key: key,
    })
  )
}

export function stopBackupCronJob(): void {
  if (activeCronTask) {
    activeCronTask.stop()
    activeCronTask = null
  }
  activeCronExpression = null
  activeCronTimezone = null
}

export async function syncBackupCronJob(): Promise<{
  active: boolean
  cron_expression: string | null
  timezone: string | null
}> {
  const row = await getBackupConfigRow()
  stopBackupCronJob()

  if (!row.schedule_enabled || row.frequency === 'manual') {
    console.log('[Backup Cron] Automated backup schedule disabled (manual mode)')
    return { active: false, cron_expression: null, timezone: null }
  }

  let expr: string
  let tz: string
  try {
    expr = validateCronExpression(row.cron_expression)
    tz = validateTimezone(row.timezone)
  } catch (err) {
    console.error('[Backup Cron] Invalid stored schedule:', sanitizeErrorMessage(err))
    return { active: false, cron_expression: null, timezone: null }
  }

  activeCronTask = cron.schedule(
    expr,
    () => {
      runBackup('scheduled').catch((err) => {
        console.error('[Backup Cron] Scheduled backup failed:', sanitizeErrorMessage(err))
      })
    },
    { timezone: tz }
  )
  activeCronExpression = expr
  activeCronTimezone = tz
  console.log(
    `[Backup Cron] Scheduled ${row.storage_type} backup with cron "${expr}" (${tz})`
  )
  return {
    active: true,
    cron_expression: activeCronExpression,
    timezone: activeCronTimezone,
  }
}

export async function initBackupScheduler(): Promise<void> {
  try {
    await syncBackupCronJob()
  } catch (err) {
    console.error('[Backup Cron] Failed to initialize backup scheduler:', sanitizeErrorMessage(err))
  }
}
