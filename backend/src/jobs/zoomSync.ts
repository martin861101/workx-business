import cron, { ScheduledTask } from 'node-cron'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import {
  runFullZoomSync,
  runPostMeetingPipeline,
  runZoomReconciliation,
  syncSingleMeetingArtifacts,
  syncZoomChats,
  syncZoomContacts,
} from '../services/zoomSync'
import { syncZoomHubItems } from '../services/zoomHubSync'
import { analyzeMeetingWithExistingAi } from '../services/zoomAnalysis'

export type ZoomJobType =
  | 'full_sync'
  | 'sync_meeting'
  | 'post_meeting_pipeline'
  | 'analyze_meeting'
  | 'sync_chats'
  | 'sync_contacts'
  | 'sync_hub'
  | 'reconcile'

export interface EnqueueZoomJobInput {
  companyId: number
  jobType: ZoomJobType
  payload?: Record<string, any>
  dedupeKey?: string | null
  runAfter?: Date | null
  maxAttempts?: number
  triggeredBy?: 'webhook' | 'manual' | 'cron' | 'oauth' | 'system'
  createdBy?: number | null
}

let workerActive = false
let workerRunning = false
let pollTimer: NodeJS.Timeout | null = null
let syncCronTask: ScheduledTask | null = null
let reconcileCronTask: ScheduledTask | null = null

export async function enqueueZoomJob(input: EnqueueZoomJobInput): Promise<{ id: number; deduplicated: boolean }> {
  const dedupeKey = input.dedupeKey ? String(input.dedupeKey).slice(0, 240) : null
  const runAfter = input.runAfter ? input.runAfter.toISOString() : new Date().toISOString()
  const maxAttempts = Math.min(10, Math.max(1, input.maxAttempts ?? 5))

  const inserted = await queryOne<{ id: number }>(
    `INSERT INTO zoom_sync_jobs (
       company_id, job_type, dedupe_key, payload_json, status,
       attempts, max_attempts, run_after, triggered_by, created_by, created_at, updated_at
     ) VALUES ($1, $2, $3, $4::jsonb, 'queued', 0, $5, $6::timestamptz, $7, $8, NOW(), NOW())
     ON CONFLICT (company_id, job_type, dedupe_key)
       WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running')
     DO NOTHING
     RETURNING id`,
    [
      input.companyId,
      input.jobType,
      dedupeKey,
      JSON.stringify(input.payload || {}),
      maxAttempts,
      runAfter,
      input.triggeredBy || 'system',
      input.createdBy ?? null,
    ]
  )

  if (!inserted) {
    const existing = await queryOne<{ id: number }>(
      `SELECT id FROM zoom_sync_jobs
       WHERE company_id = $1 AND job_type = $2 AND dedupe_key = $3 AND status IN ('queued', 'running')
       ORDER BY id DESC LIMIT 1`,
      [input.companyId, input.jobType, dedupeKey]
    )
    return { id: existing?.id || 0, deduplicated: true }
  }

  // Wake worker immediately if active and job is due now
  if (workerActive && (!input.runAfter || input.runAfter.getTime() <= Date.now() + 500)) {
    setImmediate(() => {
      void drainDueZoomJobs()
    })
  }

  return { id: Number(inserted.id), deduplicated: false }
}

async function executeJob(job: any): Promise<any> {
  const companyId = Number(job.company_id)
  const payload = job.payload_json || {}

  switch (job.job_type as ZoomJobType) {
    case 'full_sync':
      return runFullZoomSync(companyId, payload.scope || 'all')

    case 'sync_meeting':
      return syncSingleMeetingArtifacts(companyId, {
        meetingDbId: payload.meetingDbId ? Number(payload.meetingDbId) : undefined,
        zoomMeetingId: payload.zoomMeetingId,
        zoomMeetingUuid: payload.zoomMeetingUuid,
        downloadToken: payload.downloadToken,
        webhookObject: payload.webhookObject,
        isPast: Boolean(payload.isPast),
      })

    case 'post_meeting_pipeline': {
      const result = await runPostMeetingPipeline(companyId, {
        meetingDbId: payload.meetingDbId ? Number(payload.meetingDbId) : undefined,
        zoomMeetingId: payload.zoomMeetingId,
        zoomMeetingUuid: payload.zoomMeetingUuid,
        downloadToken: payload.downloadToken,
        webhookObject: payload.webhookObject,
        eventType: payload.eventType,
        forceAnalyze: Boolean(payload.forceAnalyze),
      })

      if (result.needsFollowUpReconcile && result.meetingId) {
        const followUpAt = new Date(Date.now() + 5 * 60 * 1000)
        await enqueueZoomJob({
          companyId,
          jobType: 'post_meeting_pipeline',
          dedupeKey: `followup:${result.meetingId}`,
          payload: {
            meetingDbId: result.meetingId,
            zoomMeetingId: payload.zoomMeetingId,
            zoomMeetingUuid: payload.zoomMeetingUuid,
            eventType: 'delayed_reconcile',
          },
          runAfter: followUpAt,
          triggeredBy: 'system',
        })
      }

      if (payload.webhookEventId) {
        await pool
          .query(
            `UPDATE zoom_webhook_events
             SET status = 'processed', processed_at = NOW(), error_message = NULL
             WHERE id = $1`,
            [payload.webhookEventId]
          )
          .catch(() => {})
      }

      return result
    }

    case 'analyze_meeting':
      return analyzeMeetingWithExistingAi(companyId, Number(payload.meetingDbId))

    case 'sync_chats':
      return syncZoomChats(companyId)

    case 'sync_contacts':
      return syncZoomContacts(companyId)

    case 'sync_hub': {
      const res = await syncZoomHubItems(companyId)
      if (payload.webhookEventId) {
        await pool
          .query(
            `UPDATE zoom_webhook_events
             SET status = 'processed', processed_at = NOW(), error_message = NULL
             WHERE id = $1`,
            [payload.webhookEventId]
          )
          .catch(() => {})
      }
      return res
    }

    case 'reconcile':
      return runZoomReconciliation(companyId)

    default:
      throw new Error(`Unknown Zoom job type: ${job.job_type}`)
  }
}

export async function processNextZoomJob(): Promise<boolean> {
  const claimed = await queryOne<any>(
    `UPDATE zoom_sync_jobs
     SET status = 'running',
         attempts = attempts + 1,
         locked_at = NOW(),
         started_at = NOW(),
         updated_at = NOW()
     WHERE id = (
       SELECT id FROM zoom_sync_jobs
       WHERE status = 'queued' AND run_after <= NOW()
       ORDER BY run_after ASC, id ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`
  )

  if (!claimed) return false

  try {
    const result = await executeJob(claimed)
    await pool.query(
      `UPDATE zoom_sync_jobs
       SET status = 'completed',
           result_json = $1::jsonb,
           last_error = NULL,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $2`,
      [JSON.stringify(result ?? {}), claimed.id]
    )
  } catch (err: any) {
    const errMsg = String(err?.publicMessage || err?.message || 'Zoom job execution failed.').slice(0, 500)
    const attempts = Number(claimed.attempts || 1)
    const maxAttempts = Number(claimed.max_attempts || 5)
    const retryable = attempts < maxAttempts

    if (retryable) {
      const backoffSec = Math.min(1800, 30 * 2 ** (attempts - 1))
      await pool.query(
        `UPDATE zoom_sync_jobs
         SET status = 'queued',
             run_after = NOW() + ($1::int || ' seconds')::interval,
             last_error = $2,
             locked_at = NULL,
             updated_at = NOW()
         WHERE id = $3`,
        [backoffSec, errMsg, claimed.id]
      )
    } else {
      await pool.query(
        `UPDATE zoom_sync_jobs
         SET status = 'failed',
             last_error = $1,
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $2`,
        [errMsg, claimed.id]
      )
      if (claimed.payload_json?.webhookEventId) {
        await pool
          .query(
            `UPDATE zoom_webhook_events
             SET status = 'failed', error_message = $1, processed_at = NOW()
             WHERE id = $2`,
            [errMsg, claimed.payload_json.webhookEventId]
          )
          .catch(() => {})
      }
    }
  }

  return true
}

export async function drainDueZoomJobs(maxJobs = 25): Promise<number> {
  if (workerRunning) return 0
  workerRunning = true
  let processed = 0
  try {
    while (processed < maxJobs) {
      const didOne = await processNextZoomJob()
      if (!didOne) break
      processed++
    }
  } finally {
    workerRunning = false
  }
  return processed
}

export async function enqueuePeriodicZoomSyncs(): Promise<number> {
  const companies = await pool.query<{ company_id: number }>(
    `SELECT company_id FROM company_zoom_integrations
     WHERE connected = TRUE AND enabled = TRUE AND auto_sync_enabled = TRUE`
  )
  let queued = 0
  for (const row of companies.rows) {
    const res = await enqueueZoomJob({
      companyId: Number(row.company_id),
      jobType: 'full_sync',
      dedupeKey: 'periodic_full_sync',
      payload: { scope: 'all' },
      triggeredBy: 'cron',
    })
    if (!res.deduplicated) queued++
  }
  return queued
}

export async function enqueuePeriodicZoomReconciliations(): Promise<number> {
  const companies = await pool.query<{ company_id: number }>(
    `SELECT company_id FROM company_zoom_integrations
     WHERE connected = TRUE AND enabled = TRUE`
  )
  let queued = 0
  for (const row of companies.rows) {
    const res = await enqueueZoomJob({
      companyId: Number(row.company_id),
      jobType: 'reconcile',
      dedupeKey: 'periodic_reconcile',
      payload: {},
      triggeredBy: 'cron',
    })
    if (!res.deduplicated) queued++
  }
  return queued
}

function minutesToCron(minutes: number): string {
  if (minutes < 60) {
    return `*/${Math.max(5, minutes)} * * * *`
  }
  const hours = Math.max(1, Math.min(23, Math.round(minutes / 60)))
  return `0 */${hours} * * *`
}

export function startZoomSchedulers(): void {
  if (workerActive) return
  workerActive = true

  // Recover any stale running jobs left behind by an abrupt restart
  pool
    .query(
      `UPDATE zoom_sync_jobs
       SET status = 'queued', locked_at = NULL, run_after = NOW(), updated_at = NOW()
       WHERE status = 'running' AND locked_at < NOW() - INTERVAL '15 minutes'`
    )
    .catch(() => {})

  pollTimer = setInterval(() => {
    void drainDueZoomJobs().catch((err) => {
      console.error('[Zoom Worker] Error draining jobs:', err?.message || err)
    })
  }, env.zoom.jobPollIntervalSeconds * 1000)
  pollTimer.unref?.()

  const syncExpr = minutesToCron(env.zoom.syncIntervalMinutes)
  syncCronTask = cron.schedule(syncExpr, async () => {
    try {
      await enqueuePeriodicZoomSyncs()
      await drainDueZoomJobs()
    } catch (err: any) {
      console.error('[Zoom Cron] Auto-sync error:', err?.message || err)
    }
  })

  const reconcileExpr = minutesToCron(env.zoom.reconcileIntervalMinutes)
  reconcileCronTask = cron.schedule(reconcileExpr, async () => {
    try {
      await enqueuePeriodicZoomReconciliations()
      await drainDueZoomJobs()
    } catch (err: any) {
      console.error('[Zoom Cron] Reconciliation error:', err?.message || err)
    }
  })

  console.log(
    `[Zoom] Schedulers started (poll=${env.zoom.jobPollIntervalSeconds}s, sync="${syncExpr}", reconcile="${reconcileExpr}")`
  )
}

export function stopZoomSchedulers(): void {
  workerActive = false
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (syncCronTask) {
    syncCronTask.stop()
    syncCronTask = null
  }
  if (reconcileCronTask) {
    reconcileCronTask.stop()
    reconcileCronTask = null
  }
}
