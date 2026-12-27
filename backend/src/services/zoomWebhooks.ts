import crypto from 'crypto'
import { Request, Response } from 'express'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { sha256Hex } from '../utils/crypto'
import { credential } from './credentials'
import { ZOOM_CRED_WEBHOOK_SECRET } from './zoomClient'
import { upsertZoomMeetingRecord } from './zoomSync'
import { enqueueZoomJob } from '../jobs/zoomSync'

export function computeZoomSignature(rawBody: string, timestamp: string, secretToken: string): string {
  const message = `v0:${timestamp}:${rawBody}`
  const digest = crypto.createHmac('sha256', secretToken).update(message).digest('hex')
  return `v0=${digest}`
}

export function verifyZoomWebhookSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  secretToken: string
): boolean {
  if (!rawBody || !timestamp || !signature || !secretToken) return false

  // Replay protection: timestamp is Unix epoch in seconds (accept ms gracefully if 13 digits)
  const tsNum = Number(timestamp)
  if (!Number.isFinite(tsNum) || tsNum <= 0) return false
  const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000
  const ageSec = Math.abs(Date.now() - tsMs) / 1000
  if (ageSec > env.zoom.webhookToleranceSeconds) return false

  const expected = computeZoomSignature(rawBody, timestamp, secretToken)
  const sigBuf = Buffer.from(signature, 'utf8')
  const expBuf = Buffer.from(expected, 'utf8')
  if (sigBuf.length !== expBuf.length) return false
  return crypto.timingSafeEqual(sigBuf, expBuf)
}

async function resolveVerifiedWebhookCompany(
  rawBody: string,
  timestamp: string,
  signature: string,
  accountId: string | null,
  companySlug?: string
): Promise<{ companyId: number; secretToken: string } | null> {
  if (companySlug) {
    const comp = await queryOne<{ id: number }>(
      'SELECT id FROM companies WHERE slug = $1',
      [companySlug]
    )
    if (!comp) return null
    const secret = await credential(comp.id, ZOOM_CRED_WEBHOOK_SECRET)
    if (!secret) return null
    if (verifyZoomWebhookSignature(rawBody, timestamp, signature, secret)) {
      return { companyId: comp.id, secretToken: secret }
    }
    return null
  }

  // Prioritize companies already linked to this Zoom account_id, then check remaining configured secrets
  const candidates: number[] = []
  if (accountId) {
    const matched = await pool.query<{ company_id: number }>(
      'SELECT company_id FROM company_zoom_integrations WHERE zoom_account_id = $1',
      [accountId]
    )
    for (const r of matched.rows) candidates.push(Number(r.company_id))
  }

  const allCreds = await pool.query<{ company_id: number }>(
    'SELECT company_id FROM company_credentials WHERE name = $1 ORDER BY company_id ASC',
    [ZOOM_CRED_WEBHOOK_SECRET]
  )
  for (const r of allCreds.rows) {
    const cid = Number(r.company_id)
    if (!candidates.includes(cid)) candidates.push(cid)
  }

  for (const cid of candidates) {
    const secret = await credential(cid, ZOOM_CRED_WEBHOOK_SECRET)
    if (secret && verifyZoomWebhookSignature(rawBody, timestamp, signature, secret)) {
      return { companyId: cid, secretToken: secret }
    }
  }

  return null
}

const POST_MEETING_EVENTS = new Set([
  'meeting.ended',
  'recording.completed',
  'recording.transcript_completed',
  'postmeeting.aic_transcript_completed',
  'meeting.summary_completed',
  'meeting.summary_updated',
])

const LIFECYCLE_EVENTS = new Set([
  'meeting.started',
  'meeting.created',
  'meeting.updated',
  'meeting.deleted',
])

function isHubWebhookEvent(eventType: string, obj: any): boolean {
  if (
    eventType.startsWith('docs.') ||
    eventType.startsWith('hub.') ||
    eventType.startsWith('whiteboard.') ||
    eventType.startsWith('clip.')
  ) {
    return true
  }
  if (eventType === 'chat_message.sent' && Array.isArray(obj?.files) && obj.files.length > 0) {
    return true
  }
  return false
}

export async function handleZoomWebhook(req: Request, res: Response): Promise<void> {
  const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : ''
  const signature = String(req.headers['x-zm-signature'] || '').trim()
  const timestamp = String(req.headers['x-zm-request-timestamp'] || '').trim()
  const companySlug = req.params?.companySlug ? String(req.params.companySlug).trim() : undefined

  if (!rawBody || !signature || !timestamp) {
    res.status(401).json({ message: 'Missing Zoom webhook signature headers.' })
    return
  }

  let body: any
  try {
    body = req.body && typeof req.body === 'object' ? req.body : JSON.parse(rawBody)
  } catch {
    res.status(400).json({ message: 'Invalid JSON webhook payload.' })
    return
  }

  const eventType = String(body?.event || '').trim()
  const accountId = body?.payload?.account_id ? String(body.payload.account_id).trim() : null

  const verified = await resolveVerifiedWebhookCompany(
    rawBody,
    timestamp,
    signature,
    accountId,
    companySlug
  )
  if (!verified) {
    res.status(401).json({ message: 'Invalid Zoom webhook signature.' })
    return
  }

  const { companyId, secretToken } = verified

  // 1. Zoom Webhook CRC / URL Validation Challenge
  if (eventType === 'endpoint.url_validation') {
    const plainToken = String(body?.payload?.plainToken || '')
    if (!plainToken) {
      res.status(400).json({ message: 'Missing plainToken.' })
      return
    }
    const encryptedToken = crypto
      .createHmac('sha256', secretToken)
      .update(plainToken)
      .digest('hex')
    res.status(200).json({ plainToken, encryptedToken })
    return
  }

  // 2. Deduplication check (idempotent ingestion)
  const eventTs = body?.event_ts ? Number(body.event_ts) : null
  const obj = body?.payload?.object || {}
  const zoomMeetingId = obj?.id ? String(obj.id) : null
  const zoomMeetingUuid = obj?.uuid ? String(obj.uuid) : null
  const trackingId = String(req.headers['x-zm-trackingid'] || '').trim()

  const dedupeSeed = trackingId
    ? `${companyId}:tracking:${trackingId}:${eventType}`
    : `${companyId}:${eventType}:${eventTs || ''}:${zoomMeetingUuid || zoomMeetingId || ''}:${sha256Hex(rawBody)}`
  const dedupeKey = sha256Hex(dedupeSeed)

  const insertedEvent = await queryOne<{ id: number }>(
    `INSERT INTO zoom_webhook_events (
       company_id, dedupe_key, event_type, event_ts, zoom_account_id,
       zoom_meeting_id, zoom_meeting_uuid, status, payload_json, received_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'received', $8::jsonb, NOW())
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [
      companyId,
      dedupeKey,
      eventType || 'unknown',
      eventTs,
      accountId,
      zoomMeetingId,
      zoomMeetingUuid,
      JSON.stringify(body),
    ]
  )

  if (!insertedEvent) {
    res.status(200).json({ ok: true, deduplicated: true })
    return
  }

  // Record account_id on company_zoom_integrations if not already stored
  if (accountId) {
    await pool
      .query(
        `UPDATE company_zoom_integrations
         SET zoom_account_id = COALESCE(zoom_account_id, $1), updated_at = NOW()
         WHERE company_id = $2`,
        [accountId, companyId]
      )
      .catch(() => {})
  }

  // 3. Route supported events to lightweight upsert + async background job (fast <3s response)
  try {
    if (POST_MEETING_EVENTS.has(eventType)) {
      const downloadToken = body?.download_token ? String(body.download_token) : null

      if (zoomMeetingId || zoomMeetingUuid) {
        await upsertZoomMeetingRecord(companyId, {
          zoomMeetingId: zoomMeetingId || zoomMeetingUuid || 'unknown',
          zoomMeetingUuid,
          topic: obj.topic || null,
          meetingType: obj.type ?? null,
          status: 'ended',
          isPast: true,
          hostId: obj.host_id || null,
          hostEmail: obj.host_email || null,
          startTime: obj.start_time || null,
          endTime: obj.end_time || (eventType === 'meeting.ended' ? new Date().toISOString() : null),
          durationMinutes: obj.duration ?? null,
          timezone: obj.timezone || null,
          participantCount: obj.participant_count ?? null,
          rawPayload: obj,
        })
      }

      await enqueueZoomJob({
        companyId,
        jobType: 'post_meeting_pipeline',
        dedupeKey: `post:${eventType}:${zoomMeetingUuid || zoomMeetingId || insertedEvent.id}`,
        payload: {
          webhookEventId: insertedEvent.id,
          eventType,
          zoomMeetingId,
          zoomMeetingUuid,
          downloadToken,
          webhookObject: obj,
        },
        triggeredBy: 'webhook',
      })

      await pool.query(
        `UPDATE zoom_webhook_events SET status = 'queued' WHERE id = $1`,
        [insertedEvent.id]
      )
      res.status(200).json({ ok: true, queued: true, event: eventType })
      return
    }

    if (LIFECYCLE_EVENTS.has(eventType)) {
      if (eventType === 'meeting.deleted' && zoomMeetingId) {
        await pool.query(
          `UPDATE zoom_meetings
           SET status = 'cancelled', updated_at = NOW()
           WHERE company_id = $1 AND zoom_meeting_id = $2 AND is_past = FALSE`,
          [companyId, zoomMeetingId]
        )
        await pool.query(
          `UPDATE zoom_webhook_events SET status = 'processed', processed_at = NOW() WHERE id = $1`,
          [insertedEvent.id]
        )
      } else if (zoomMeetingId) {
        await upsertZoomMeetingRecord(companyId, {
          zoomMeetingId,
          zoomMeetingUuid,
          topic: obj.topic || null,
          agenda: obj.agenda || null,
          meetingType: obj.type ?? null,
          status: eventType === 'meeting.started' ? 'live' : 'scheduled',
          isPast: false,
          hostId: obj.host_id || null,
          startTime: obj.start_time || null,
          durationMinutes: obj.duration ?? null,
          timezone: obj.timezone || null,
          joinUrl: obj.join_url || null,
          rawPayload: obj,
        })
        await enqueueZoomJob({
          companyId,
          jobType: 'sync_meeting',
          dedupeKey: `lifecycle:${eventType}:${zoomMeetingUuid || zoomMeetingId}`,
          payload: {
            webhookEventId: insertedEvent.id,
            zoomMeetingId,
            zoomMeetingUuid,
            webhookObject: obj,
            isPast: false,
          },
          triggeredBy: 'webhook',
        })
        await pool.query(
          `UPDATE zoom_webhook_events SET status = 'queued' WHERE id = $1`,
          [insertedEvent.id]
        )
      }
      res.status(200).json({ ok: true, queued: true, event: eventType })
      return
    }

    if (isHubWebhookEvent(eventType, obj)) {
      const hubObjectId = String(
        obj?.file_id || obj?.whiteboard_id || obj?.clip_id || obj?.id || insertedEvent.id
      )
      await enqueueZoomJob({
        companyId,
        jobType: 'sync_hub',
        dedupeKey: `hub:${eventType}:${hubObjectId}`,
        payload: {
          webhookEventId: insertedEvent.id,
          eventType,
          objectId: hubObjectId,
        },
        triggeredBy: 'webhook',
      })
      await pool.query(
        `UPDATE zoom_webhook_events SET status = 'queued' WHERE id = $1`,
        [insertedEvent.id]
      )
      res.status(200).json({ ok: true, queued: true, event: eventType })
      return
    }

    // Unsupported/informational event — acknowledge cleanly
    await pool.query(
      `UPDATE zoom_webhook_events SET status = 'ignored', processed_at = NOW() WHERE id = $1`,
      [insertedEvent.id]
    )
    res.status(200).json({ ok: true, ignored: true, event: eventType })
  } catch (err: any) {
    await pool
      .query(
        `UPDATE zoom_webhook_events SET status = 'failed', error_message = $1, processed_at = NOW() WHERE id = $2`,
        [String(err?.message || 'Webhook dispatch failed').slice(0, 400), insertedEvent.id]
      )
      .catch(() => {})
    // Still return 200 after logging so Zoom doesn't hammer indefinitely on internal errors
    res.status(200).json({ ok: false, recorded: true })
  }
}
