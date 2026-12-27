import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { sha256Hex } from '../utils/crypto'
import {
  encodeZoomMeetingIdentifier,
  getZoomIntegrationRow,
  updateZoomCapabilities,
  ZoomApiError,
  zoomDownloadText,
  zoomPaginate,
  zoomRequestJson,
} from './zoomClient'
import {
  analyzeMeetingWithExistingAi,
  parseMeetingChatTxt,
  parseVttTranscript,
  seedZoomNextStepsAsActionItems,
} from './zoomAnalysis'
import { materializeMeetingHubItems, syncZoomHubItems } from './zoomHubSync'
import { computeContactSuggestions, computeMeetingSuggestions } from './zoomMatcher'

function safeIsoDate(raw: unknown): string | null {
  if (!raw) return null
  const d = new Date(String(raw))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function buildMeetingKey(zoomMeetingId: string, zoomMeetingUuid?: string | null, isPast = false): string {
  const cleanUuid = String(zoomMeetingUuid || '').trim()
  if (isPast && cleanUuid) return `uuid:${cleanUuid}`
  if (cleanUuid) return `uuid:${cleanUuid}`
  return `id:${String(zoomMeetingId).trim()}`
}

function normalizeSummaryPayload(raw: any): {
  title: string | null
  overview: string | null
  details: Array<{ label: string; summary: string }>
  nextSteps: string[]
  notes: string | null
} {
  if (!raw || typeof raw !== 'object') {
    return { title: null, overview: null, details: [], nextSteps: [], notes: null }
  }

  const container =
    raw.summary_details && !Array.isArray(raw.summary_details) && typeof raw.summary_details === 'object'
      ? { ...raw, ...raw.summary_details }
      : raw

  const title = container.summary_title ? String(container.summary_title).trim() : null
  const overview = container.summary_overview
    ? String(container.summary_overview).trim()
    : container.summary_content
    ? String(container.summary_content).trim()
    : container.edited_summary?.summary_overview
    ? String(container.edited_summary.summary_overview).trim()
    : null

  const detailsRaw = Array.isArray(container.summary_details)
    ? container.summary_details
    : Array.isArray(container.edited_summary?.summary_details)
    ? container.edited_summary.summary_details
    : []

  const details = detailsRaw
    .map((d: any) => ({
      label: String(d?.label || d?.title || 'Section').trim(),
      summary: String(d?.summary || d?.detail || d?.content || '').trim(),
    }))
    .filter((d: any) => d.summary)

  const rawSteps = container.next_steps ?? container.action_items ?? container.edited_summary?.next_steps ?? []
  const nextSteps: string[] = Array.isArray(rawSteps)
    ? rawSteps
        .map((s: any) => (typeof s === 'string' ? s.trim() : String(s?.text || s?.title || s?.description || '').trim()))
        .filter(Boolean)
    : typeof rawSteps === 'string' && rawSteps.trim()
    ? rawSteps
        .split('\n')
        .map((line) => line.replace(/^[-*•]\s*/, '').trim())
        .filter(Boolean)
    : []

  const noteSections: string[] = []
  if (overview) noteSections.push(overview)
  if (details.length > 0) {
    noteSections.push(details.map((d: any) => `• ${d.label}: ${d.summary}`).join('\n'))
  }
  if (nextSteps.length > 0) {
    noteSections.push(`Next Steps:\n${nextSteps.map((s) => `- ${s}`).join('\n')}`)
  }

  return {
    title,
    overview,
    details,
    nextSteps,
    notes: noteSections.length > 0 ? noteSections.join('\n\n') : null,
  }
}

export async function upsertZoomMeetingRecord(
  companyId: number,
  input: {
    zoomMeetingId: string
    zoomMeetingUuid?: string | null
    topic?: string | null
    agenda?: string | null
    meetingType?: number | null
    status?: 'scheduled' | 'live' | 'ended' | 'cancelled'
    isPast?: boolean
    hostId?: string | null
    hostEmail?: string | null
    hostName?: string | null
    startTime?: string | null
    endTime?: string | null
    durationMinutes?: number | null
    timezone?: string | null
    joinUrl?: string | null
    startUrl?: string | null
    password?: string | null
    participantCount?: number | null
    customerId?: number | null
    projectId?: number | null
    colabProjectSlug?: string | null
    colabProjectName?: string | null
    createdBy?: number | null
    rawPayload?: any
  }
): Promise<any> {
  const zoomMeetingId = String(input.zoomMeetingId || '').trim()
  const zoomMeetingUuid = input.zoomMeetingUuid ? String(input.zoomMeetingUuid).trim() : null
  const isPast = Boolean(input.isPast)

  // If this meeting already existed as a scheduled entry (`id:<meetingId>`) and now ended with a UUID,
  // reuse that row if it has no UUID yet so pre-linked clients/projects carry over cleanly!
  let existing: any = null
  if (zoomMeetingUuid) {
    existing = await queryOne<any>(
      `SELECT * FROM zoom_meetings
       WHERE company_id = $1 AND zoom_meeting_uuid = $2
       ORDER BY id DESC LIMIT 1`,
      [companyId, zoomMeetingUuid]
    )
  }
  if (!existing && zoomMeetingId) {
    existing = await queryOne<any>(
      `SELECT * FROM zoom_meetings
       WHERE company_id = $1 AND zoom_meeting_id = $2
         AND (zoom_meeting_uuid IS NULL OR zoom_meeting_uuid = $3::text OR $3::text IS NULL)
       ORDER BY id DESC LIMIT 1`,
      [companyId, zoomMeetingId, zoomMeetingUuid]
    )
  }

  const meetingKey = existing?.zoom_meeting_key || buildMeetingKey(zoomMeetingId, zoomMeetingUuid, isPast)
  const startIso = safeIsoDate(input.startTime)
  const endIso = safeIsoDate(input.endTime)

  if (existing) {
    const nextKey = zoomMeetingUuid && existing.zoom_meeting_key.startsWith('id:')
      ? `uuid:${zoomMeetingUuid}`
      : existing.zoom_meeting_key

    // Check if nextKey collides with another row before renaming key
    let finalKey = existing.zoom_meeting_key
    if (nextKey !== existing.zoom_meeting_key) {
      const collision = await queryOne<{ id: number }>(
        'SELECT id FROM zoom_meetings WHERE company_id = $1 AND zoom_meeting_key = $2 AND id <> $3',
        [companyId, nextKey, existing.id]
      )
      if (!collision) finalKey = nextKey
    }

    return queryOne<any>(
      `UPDATE zoom_meetings
       SET zoom_meeting_key = $1,
           zoom_meeting_uuid = COALESCE($2, zoom_meeting_uuid),
           topic = COALESCE(NULLIF($3, ''), topic),
           agenda = COALESCE($4, agenda),
           meeting_type = COALESCE($5, meeting_type),
           status = COALESCE($6, status),
           is_past = CASE WHEN $7::boolean THEN TRUE ELSE is_past END,
           host_id = COALESCE($8, host_id),
           host_email = COALESCE($9, host_email),
           host_name = COALESCE($10, host_name),
           start_time = COALESCE($11::timestamptz, start_time),
           end_time = COALESCE($12::timestamptz, end_time),
           duration_minutes = COALESCE($13, duration_minutes),
           timezone = COALESCE($14, timezone),
           join_url = COALESCE($15, join_url),
           start_url = COALESCE($16, start_url),
           password = COALESCE($17, password),
           participant_count = GREATEST(participant_count, COALESCE($18, 0)),
           customer_id = COALESCE($19, customer_id),
           project_id = COALESCE($20, project_id),
           colab_project_slug = COALESCE($21, colab_project_slug),
           colab_project_name = COALESCE($22, colab_project_name),
           raw_payload_json = COALESCE($23::jsonb, raw_payload_json),
           last_synced_at = NOW(),
           updated_at = NOW()
       WHERE id = $24 AND company_id = $25
       RETURNING *`,
      [
        finalKey,
        zoomMeetingUuid,
        input.topic || null,
        input.agenda ?? null,
        input.meetingType ?? null,
        input.status || null,
        isPast,
        input.hostId || null,
        input.hostEmail || null,
        input.hostName || null,
        startIso,
        endIso,
        input.durationMinutes ?? null,
        input.timezone || null,
        input.joinUrl || null,
        input.startUrl || null,
        input.password || null,
        input.participantCount ?? null,
        input.customerId ?? null,
        input.projectId ?? null,
        input.colabProjectSlug ?? null,
        input.colabProjectName ?? null,
        input.rawPayload ? JSON.stringify(input.rawPayload) : null,
        existing.id,
        companyId,
      ]
    )
  }

  return queryOne<any>(
    `INSERT INTO zoom_meetings (
       company_id, zoom_meeting_key, zoom_meeting_id, zoom_meeting_uuid,
       topic, agenda, meeting_type, status, is_past,
       host_id, host_email, host_name, start_time, end_time, duration_minutes, timezone,
       join_url, start_url, password, participant_count,
       customer_id, project_id, colab_project_slug, colab_project_name,
       raw_payload_json, last_synced_at, created_by, created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25::jsonb,NOW(),$26,NOW(),NOW()
     )
     ON CONFLICT (company_id, zoom_meeting_key) DO UPDATE SET
       topic = COALESCE(NULLIF(EXCLUDED.topic, ''), zoom_meetings.topic),
       status = EXCLUDED.status,
       is_past = zoom_meetings.is_past OR EXCLUDED.is_past,
       start_time = COALESCE(EXCLUDED.start_time, zoom_meetings.start_time),
       end_time = COALESCE(EXCLUDED.end_time, zoom_meetings.end_time),
       duration_minutes = COALESCE(EXCLUDED.duration_minutes, zoom_meetings.duration_minutes),
       join_url = COALESCE(EXCLUDED.join_url, zoom_meetings.join_url),
       start_url = COALESCE(EXCLUDED.start_url, zoom_meetings.start_url),
       last_synced_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      companyId,
      meetingKey,
      zoomMeetingId,
      zoomMeetingUuid,
      (input.topic || 'Untitled Meeting').trim(),
      input.agenda || null,
      input.meetingType ?? 2,
      input.status || (isPast ? 'ended' : 'scheduled'),
      isPast,
      input.hostId || null,
      input.hostEmail || null,
      input.hostName || null,
      startIso,
      endIso,
      input.durationMinutes ?? null,
      input.timezone || null,
      input.joinUrl || null,
      input.startUrl || null,
      input.password || null,
      input.participantCount ?? 0,
      input.customerId ?? null,
      input.projectId ?? null,
      input.colabProjectSlug ?? null,
      input.colabProjectName ?? null,
      input.rawPayload ? JSON.stringify(input.rawPayload) : null,
      input.createdBy ?? null,
    ]
  )
}

// =========================================================================
// Launch or Schedule External Zoom Meeting (No Embedded Client)
// =========================================================================

export async function launchOrScheduleZoomMeeting(
  companyId: number,
  userId: number,
  input: {
    mode: 'instant' | 'scheduled'
    topic: string
    agenda?: string
    start_time?: string
    duration?: number
    timezone?: string
    auto_recording?: 'none' | 'local' | 'cloud'
    waiting_room?: boolean
    customer_id?: number | null
    project_id?: number | null
    colab_project_slug?: string | null
    colab_project_name?: string | null
  }
) {
  const isInstant = input.mode === 'instant'
  const topic = String(input.topic || '').trim() || (isInstant ? 'Workx Instant Meeting' : 'Workx Meeting')
  const duration = Math.min(480, Math.max(15, Number(input.duration) || 45))
  const timezone = String(input.timezone || 'UTC').trim() || 'UTC'

  const zoomBody: Record<string, any> = {
    topic,
    type: isInstant ? 1 : 2,
    duration,
    timezone,
    agenda: input.agenda ? String(input.agenda).trim() : undefined,
    settings: {
      host_video: true,
      participant_video: true,
      join_before_host: !input.waiting_room,
      waiting_room: Boolean(input.waiting_room),
      auto_recording:
        input.auto_recording && ['none', 'local', 'cloud'].includes(input.auto_recording)
          ? input.auto_recording
          : 'cloud',
    },
  }
  if (!isInstant && input.start_time) {
    zoomBody.start_time = new Date(input.start_time).toISOString()
  }

  const created = await zoomRequestJson<any>(companyId, '/users/me/meetings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(zoomBody),
  })

  const row = await upsertZoomMeetingRecord(companyId, {
    zoomMeetingId: String(created.id),
    zoomMeetingUuid: created.uuid || null,
    topic: created.topic || topic,
    agenda: created.agenda || input.agenda || null,
    meetingType: created.type ?? (isInstant ? 1 : 2),
    status: isInstant ? 'live' : 'scheduled',
    isPast: false,
    hostId: created.host_id || null,
    hostEmail: created.host_email || null,
    startTime: created.start_time || (isInstant ? new Date().toISOString() : input.start_time || null),
    durationMinutes: created.duration ?? duration,
    timezone: created.timezone || timezone,
    joinUrl: created.join_url || null,
    startUrl: created.start_url || null,
    password: created.password || null,
    customerId: input.customer_id ?? null,
    projectId: input.project_id ?? null,
    colabProjectSlug: input.colab_project_slug ?? null,
    colabProjectName: input.colab_project_name ?? null,
    createdBy: userId,
    rawPayload: created,
  })

  await computeMeetingSuggestions(companyId, Number(row.id)).catch(() => {})

  return {
    meeting: row,
    start_url: created.start_url || row.start_url || null,
    join_url: created.join_url || row.join_url || null,
  }
}

export async function refreshZoomLaunchUrl(companyId: number, meetingDbId: number) {
  const row = await queryOne<any>(
    'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
    [meetingDbId, companyId]
  )
  if (!row) return null

  try {
    const details = await zoomRequestJson<any>(
      companyId,
      `/meetings/${encodeURIComponent(row.zoom_meeting_id)}`,
      { maxRetries: 1, timeoutMs: 10000 }
    )
    const startUrl = details?.start_url || row.start_url || null
    const joinUrl = details?.join_url || row.join_url || null
    await pool.query(
      `UPDATE zoom_meetings
       SET start_url = COALESCE($1, start_url),
           join_url = COALESCE($2, join_url),
           updated_at = NOW()
       WHERE id = $3 AND company_id = $4`,
      [startUrl, joinUrl, meetingDbId, companyId]
    )
    return {
      launch_url: startUrl || joinUrl,
      start_url: startUrl,
      join_url: joinUrl,
    }
  } catch {
    return {
      launch_url: row.join_url || row.start_url || null,
      start_url: row.start_url || null,
      join_url: row.join_url || null,
    }
  }
}

// =========================================================================
// Single Meeting Artifact Sync (Details, Participants, Recordings, Transcript, Summary, Chat)
// =========================================================================

async function upsertParticipantsAsContacts(companyId: number, participants: any[]): Promise<void> {
  for (const p of participants) {
    const email = String(p?.email || p?.user_email || '').trim().toLowerCase()
    const name = String(p?.name || '').trim()
    if (!email && !name) continue
    const contactKey = email ? `participant:${email}` : `participant:${sha256Hex(name.toLowerCase()).slice(0, 24)}`
    await pool.query(
      `INSERT INTO zoom_contacts (
         company_id, zoom_contact_id, email, display_name, contact_type, last_synced_at, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, 'participant', NOW(), NOW(), NOW())
       ON CONFLICT (company_id, zoom_contact_id) DO UPDATE SET
         email = COALESCE(EXCLUDED.email, zoom_contacts.email),
         display_name = CASE WHEN zoom_contacts.display_name = '' THEN EXCLUDED.display_name ELSE zoom_contacts.display_name END,
         last_synced_at = NOW(),
         updated_at = NOW()`,
      [companyId, contactKey, email || null, name || email]
    )
  }
}

async function persistMeetingChatMessages(
  companyId: number,
  meetingRow: any,
  rawChatText: string
): Promise<number> {
  const parsed = parseMeetingChatTxt(rawChatText)
  if (parsed.length === 0) return 0

  const zoomChannelId = `meeting_chat:${meetingRow.zoom_meeting_key}`
  const baseDate = meetingRow.start_time ? new Date(meetingRow.start_time) : new Date()

  const channel = await queryOne<any>(
    `INSERT INTO zoom_chat_channels (
       company_id, zoom_channel_id, channel_kind, name, meeting_id,
       customer_id, project_id, colab_project_slug, last_synced_at, created_at, updated_at
     ) VALUES ($1, $2, 'meeting_chat', $3, $4, $5, $6, $7, NOW(), NOW(), NOW())
     ON CONFLICT (company_id, zoom_channel_id) DO UPDATE SET
       name = EXCLUDED.name,
       meeting_id = COALESCE(EXCLUDED.meeting_id, zoom_chat_channels.meeting_id),
       last_synced_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      companyId,
      zoomChannelId,
      `${meetingRow.topic || 'Meeting'} (In-Meeting Chat)`,
      meetingRow.id,
      meetingRow.customer_id || null,
      meetingRow.project_id || null,
      meetingRow.colab_project_slug || null,
    ]
  )

  let inserted = 0
  let lastMsgAt = baseDate
  let lastPreview = ''

  for (let idx = 0; idx < parsed.length; idx++) {
    const entry = parsed[idx]
    const parts = entry.timeOffset.split(':').map((n) => parseInt(n, 10) || 0)
    const offsetSec = (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0)
    const sentAt = new Date(baseDate.getTime() + offsetSec * 1000)
    lastMsgAt = sentAt
    lastPreview = `${entry.senderName}: ${entry.text}`.slice(0, 240)

    const res = await pool.query(
      `INSERT INTO zoom_chat_messages (
         company_id, channel_id, zoom_message_id, sender_name, message_text, sent_at, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (company_id, channel_id, zoom_message_id) DO NOTHING`,
      [companyId, channel.id, `${entry.id}-${idx}`, entry.senderName, entry.text, sentAt.toISOString()]
    )
    if (res.rowCount) inserted++
  }

  await pool.query(
    `UPDATE zoom_chat_channels
     SET last_message_at = $1, last_message_preview = $2, updated_at = NOW()
     WHERE id = $3 AND company_id = $4`,
    [lastMsgAt.toISOString(), lastPreview, channel.id, companyId]
  )

  return inserted
}

export async function syncSingleMeetingArtifacts(
  companyId: number,
  params: {
    meetingDbId?: number
    zoomMeetingId?: string
    zoomMeetingUuid?: string | null
    downloadToken?: string | null
    webhookObject?: any
    isPast?: boolean
  }
): Promise<{
  meeting: any | null
  warnings: string[]
  hasTranscript: boolean
  hasAiSummary: boolean
}> {
  const warnings: string[] = []
  let meeting: any = null

  if (params.meetingDbId) {
    meeting = await queryOne<any>(
      'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [params.meetingDbId, companyId]
    )
  }

  const obj = params.webhookObject || null
  const resolvedZoomId = String(
    params.zoomMeetingId || obj?.id || meeting?.zoom_meeting_id || ''
  ).trim()
  const resolvedUuid = String(
    params.zoomMeetingUuid || obj?.uuid || meeting?.zoom_meeting_uuid || ''
  ).trim() || null

  if (!resolvedZoomId && !resolvedUuid && !meeting) {
    return { meeting: null, warnings: ['Missing Zoom meeting identifier.'], hasTranscript: false, hasAiSummary: false }
  }

  // 1. Upsert baseline metadata from webhook payload or Zoom API
  const identifierForPast = resolvedUuid || resolvedZoomId
  let pastDetails: any = null
  if ((params.isPast || meeting?.is_past || obj?.end_time) && identifierForPast) {
    try {
      pastDetails = await zoomRequestJson<any>(
        companyId,
        `/past_meetings/${encodeZoomMeetingIdentifier(identifierForPast)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
    } catch (err: any) {
      if (err instanceof ZoomApiError && !err.isNotFound && !err.isScopeOrPlanError) {
        warnings.push(`Past meeting details: ${err.publicMessage}`)
      }
    }
  }

  const sourceObj = { ...(obj || {}), ...(pastDetails || {}) }
  meeting = await upsertZoomMeetingRecord(companyId, {
    zoomMeetingId: resolvedZoomId || String(sourceObj.id || meeting?.zoom_meeting_id || resolvedUuid),
    zoomMeetingUuid: resolvedUuid || sourceObj.uuid || meeting?.zoom_meeting_uuid || null,
    topic: sourceObj.topic || meeting?.topic || 'Untitled Meeting',
    agenda: sourceObj.agenda ?? meeting?.agenda ?? null,
    meetingType: sourceObj.type ?? meeting?.meeting_type ?? null,
    status: params.isPast || sourceObj.end_time ? 'ended' : meeting?.status || 'scheduled',
    isPast: Boolean(params.isPast || sourceObj.end_time || meeting?.is_past),
    hostId: sourceObj.host_id || meeting?.host_id || null,
    hostEmail: sourceObj.host_email || sourceObj.user_email || meeting?.host_email || null,
    hostName: sourceObj.user_name || meeting?.host_name || null,
    startTime: sourceObj.start_time || meeting?.start_time || null,
    endTime: sourceObj.end_time || meeting?.end_time || null,
    durationMinutes: sourceObj.duration ?? meeting?.duration_minutes ?? null,
    timezone: sourceObj.timezone || meeting?.timezone || null,
    joinUrl: sourceObj.join_url || meeting?.join_url || null,
    startUrl: sourceObj.start_url || meeting?.start_url || null,
    participantCount: sourceObj.participants_count ?? sourceObj.participant_count ?? meeting?.participant_count ?? 0,
    rawPayload: Object.keys(sourceObj).length > 0 ? sourceObj : null,
  })

  const effectiveUuid = meeting.zoom_meeting_uuid || resolvedUuid || meeting.zoom_meeting_id
  const encodedId = encodeZoomMeetingIdentifier(effectiveUuid)

  // 2. Fetch Participants (with fallback from /past_meetings to /report/meetings)
  if (meeting.is_past && encodedId) {
    try {
      let rawParticipants: any[] = []
      try {
        rawParticipants = await zoomPaginate<any>(
          companyId,
          `/past_meetings/${encodedId}/participants`,
          'participants',
          { page_size: 100 },
          10
        )
      } catch (err: any) {
        if (err instanceof ZoomApiError && (err.isNotFound || err.isScopeOrPlanError)) {
          try {
            rawParticipants = await zoomPaginate<any>(
              companyId,
              `/report/meetings/${encodedId}/participants`,
              'participants',
              { page_size: 100 },
              10
            )
          } catch (repErr: any) {
            if (repErr instanceof ZoomApiError && repErr.isScopeOrPlanError) {
              await updateZoomCapabilities(companyId, {
                participants: { available: false, reason: repErr.publicMessage },
              })
              warnings.push(`Participants unavailable: ${repErr.publicMessage}`)
            }
          }
        } else {
          throw err
        }
      }

      if (rawParticipants.length > 0) {
        // Deduplicate participants by email or name
        const byKey = new Map<string, any>()
        for (const p of rawParticipants) {
          const email = String(p.user_email || p.email || '').trim().toLowerCase()
          const name = String(p.name || email || 'Participant').trim()
          const key = email || `${name.toLowerCase()}:${p.id || ''}`
          const existingP = byKey.get(key)
          if (!existingP) {
            byKey.set(key, {
              id: p.id || p.user_id || null,
              name,
              email: email || null,
              join_time: safeIsoDate(p.join_time),
              leave_time: safeIsoDate(p.leave_time),
              duration: Number(p.duration || 0),
              role: p.role || null,
            })
          } else {
            existingP.duration = (existingP.duration || 0) + Number(p.duration || 0)
            if (p.leave_time) existingP.leave_time = safeIsoDate(p.leave_time)
          }
        }
        const normalizedParticipants = [...byKey.values()]
        await pool.query(
          `UPDATE zoom_meetings
           SET participants_json = $1::jsonb,
               participant_count = GREATEST(participant_count, $2),
               updated_at = NOW()
           WHERE id = $3 AND company_id = $4`,
          [JSON.stringify(normalizedParticipants), normalizedParticipants.length, meeting.id, companyId]
        )
        await upsertParticipantsAsContacts(companyId, normalizedParticipants)
        await updateZoomCapabilities(companyId, { participants: { available: true } })
      }
    } catch (err: any) {
      warnings.push(`Participants sync warning: ${err?.publicMessage || err?.message}`)
    }
  }

  // 3. Cloud Recordings, Recording VTT Transcript & In-Meeting Chat
  let recordingFiles: any[] = Array.isArray(obj?.recording_files) ? obj.recording_files : []
  let shareUrl: string | null = obj?.share_url || meeting.recording_share_url || null

  if (meeting.is_past && encodedId) {
    try {
      const rec = await zoomRequestJson<any>(companyId, `/meetings/${encodedId}/recordings`, {
        maxRetries: 1,
        timeoutMs: 15000,
      })
      if (rec) {
        if (rec.share_url) shareUrl = rec.share_url
        if (Array.isArray(rec.recording_files) && rec.recording_files.length > 0) {
          recordingFiles = rec.recording_files
        }
        await updateZoomCapabilities(companyId, { recordings: { available: true } })
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        await updateZoomCapabilities(companyId, {
          recordings: { available: false, reason: err.publicMessage },
        })
        warnings.push(`Recordings unavailable: ${err.publicMessage}`)
      } else if (!(err instanceof ZoomApiError && err.isNotFound)) {
        warnings.push(`Recordings sync warning: ${err?.publicMessage || err?.message}`)
      }
    }
  }

  let transcriptText: string | null = meeting.transcript_text || null
  let transcriptVtt: string | null = meeting.transcript_vtt || null
  let transcriptSource: string | null = meeting.transcript_source || null

  if (recordingFiles.length > 0 || shareUrl) {
    const cleanFiles = recordingFiles.map((f: any) => ({
      id: f.id || null,
      file_type: f.file_type || null,
      file_extension: f.file_extension || null,
      recording_type: f.recording_type || null,
      play_url: f.play_url || null,
      download_url: f.download_url || null,
      file_size: Number(f.file_size || 0),
      status: f.status || 'completed',
      recording_start: safeIsoDate(f.recording_start),
      recording_end: safeIsoDate(f.recording_end),
    }))

    await pool.query(
      `UPDATE zoom_meetings
       SET has_recording = TRUE,
           recording_share_url = COALESCE($1, recording_share_url),
           recording_files_json = CASE WHEN jsonb_array_length($2::jsonb) > 0 THEN $2::jsonb ELSE recording_files_json END,
           updated_at = NOW()
       WHERE id = $3 AND company_id = $4`,
      [shareUrl, JSON.stringify(cleanFiles), meeting.id, companyId]
    )

    // Download VTT audio transcript if available
    const vttFile = cleanFiles.find(
      (f: any) =>
        f.download_url &&
        (String(f.file_type || '').toUpperCase() === 'TRANSCRIPT' ||
          String(f.file_extension || '').toUpperCase() === 'VTT' ||
          String(f.recording_type || '').toLowerCase() === 'audio_transcript')
    )
    if (vttFile?.download_url) {
      try {
        const vttRaw = await zoomDownloadText(companyId, vttFile.download_url, params.downloadToken)
        const parsedTxt = parseVttTranscript(vttRaw)
        if (parsedTxt) {
          transcriptVtt = vttRaw
          transcriptText = parsedTxt
          transcriptSource = 'cloud_recording_vtt'
          await pool.query(
            `UPDATE zoom_meetings
             SET has_transcript = TRUE,
                 transcript_text = $1,
                 transcript_vtt = $2,
                 transcript_source = 'cloud_recording_vtt',
                 transcript_synced_at = NOW(),
                 updated_at = NOW()
             WHERE id = $3 AND company_id = $4`,
            [parsedTxt, vttRaw, meeting.id, companyId]
          )
          await updateZoomCapabilities(companyId, { transcripts: { available: true } })
        }
      } catch (err: any) {
        warnings.push(`Transcript download warning: ${err?.publicMessage || err?.message}`)
      }
    }

    // Download in-meeting chat .txt file if available
    const chatFile = cleanFiles.find(
      (f: any) =>
        f.download_url &&
        (String(f.file_type || '').toUpperCase() === 'CHAT' ||
          String(f.recording_type || '').toLowerCase() === 'chat_file')
    )
    if (chatFile?.download_url) {
      try {
        const rawChat = await zoomDownloadText(companyId, chatFile.download_url, params.downloadToken)
        await persistMeetingChatMessages(companyId, meeting, rawChat)
      } catch (err: any) {
        warnings.push(`Meeting chat download warning: ${err?.publicMessage || err?.message}`)
      }
    }
  }

  // 4. Zoom AI Companion Transcript endpoint fallback (`GET /meetings/{uuid}/transcript`)
  if (meeting.is_past && encodedId && !transcriptText) {
    try {
      const trRes = await zoomRequestJson<any>(companyId, `/meetings/${encodedId}/transcript`, {
        maxRetries: 1,
        timeoutMs: 15000,
      })
      let fetchedText = ''
      let fetchedVtt: string | null = null
      if (typeof trRes?.transcript === 'string' && trRes.transcript.trim()) {
        fetchedText = trRes.transcript.trim()
      } else if (typeof trRes?.download_url === 'string' && trRes.download_url.trim()) {
        const raw = await zoomDownloadText(companyId, trRes.download_url, params.downloadToken)
        fetchedVtt = raw
        fetchedText = parseVttTranscript(raw) || raw.trim()
      }
      if (fetchedText) {
        transcriptText = fetchedText
        transcriptVtt = fetchedVtt
        transcriptSource = 'zoom_transcript_api'
        await pool.query(
          `UPDATE zoom_meetings
           SET has_transcript = TRUE,
               transcript_text = $1,
               transcript_vtt = COALESCE($2, transcript_vtt),
               transcript_source = 'zoom_transcript_api',
               transcript_synced_at = NOW(),
               updated_at = NOW()
           WHERE id = $3 AND company_id = $4`,
          [fetchedText, fetchedVtt, meeting.id, companyId]
        )
        await updateZoomCapabilities(companyId, { transcripts: { available: true } })
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        await updateZoomCapabilities(companyId, {
          transcripts: { available: false, reason: err.publicMessage },
        })
      }
    }
  }

  // 5. Zoom AI Companion Summary (`GET /meetings/{uuid}/meeting_summary` or webhook payload)
  let summaryData = normalizeSummaryPayload(obj?.summary_details ? obj : null)
  if (meeting.is_past && encodedId) {
    try {
      const sumRes = await zoomRequestJson<any>(companyId, `/meetings/${encodedId}/meeting_summary`, {
        maxRetries: 1,
        timeoutMs: 15000,
      })
      const normalized = normalizeSummaryPayload(sumRes)
      if (normalized.overview || normalized.details.length > 0 || normalized.nextSteps.length > 0) {
        summaryData = normalized
        await updateZoomCapabilities(companyId, { summaries: { available: true } })
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        await updateZoomCapabilities(companyId, {
          summaries: { available: false, reason: err.publicMessage },
        })
        warnings.push(`AI Companion summaries unavailable: ${err.publicMessage}`)
      }
    }
  }

  if (summaryData.overview || summaryData.details.length > 0 || summaryData.nextSteps.length > 0) {
    await pool.query(
      `UPDATE zoom_meetings
       SET has_ai_summary = TRUE,
           ai_summary_title = COALESCE($1, ai_summary_title),
           ai_summary_overview = COALESCE($2, ai_summary_overview),
           ai_summary_details_json = CASE WHEN jsonb_array_length($3::jsonb) > 0 THEN $3::jsonb ELSE ai_summary_details_json END,
           zoom_next_steps_json = CASE WHEN jsonb_array_length($4::jsonb) > 0 THEN $4::jsonb ELSE zoom_next_steps_json END,
           ai_notes = COALESCE(NULLIF(ai_notes, ''), $5),
           ai_summary_synced_at = NOW(),
           updated_at = NOW()
       WHERE id = $6 AND company_id = $7`,
      [
        summaryData.title,
        summaryData.overview,
        JSON.stringify(summaryData.details),
        JSON.stringify(summaryData.nextSteps),
        summaryData.notes,
        meeting.id,
        companyId,
      ]
    )
    if (summaryData.nextSteps.length > 0) {
      await seedZoomNextStepsAsActionItems(companyId, Number(meeting.id), summaryData.nextSteps)
    }
  }

  // 6. Compute Client & Project Suggestions & materialize Hub artifacts (summary, transcript, recordings)
  await computeMeetingSuggestions(companyId, Number(meeting.id)).catch(() => {})
  await materializeMeetingHubItems(companyId, Number(meeting.id)).catch(() => {})

  const refreshed = await queryOne<any>(
    'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
    [meeting.id, companyId]
  )

  return {
    meeting: refreshed,
    warnings,
    hasTranscript: Boolean(refreshed?.has_transcript && refreshed?.transcript_text),
    hasAiSummary: Boolean(refreshed?.has_ai_summary && refreshed?.ai_summary_overview),
  }
}

// =========================================================================
// Bulk Syncers: Upcoming Calendar, Past History, Contacts, Team Chat
// =========================================================================

export async function syncUpcomingMeetings(companyId: number): Promise<{ count: number; warnings: string[] }> {
  const warnings: string[] = []
  let rawMeetings: any[] = []

  try {
    rawMeetings = await zoomPaginate<any>(
      companyId,
      '/users/me/meetings',
      'meetings',
      { type: 'upcoming_meetings', page_size: 100 },
      10
    )
    await updateZoomCapabilities(companyId, { meetings: { available: true } })
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      // Fallback to `/users/me/upcoming_meetings` which uses granular `meeting:read:list_upcoming_meetings`
      try {
        rawMeetings = await zoomPaginate<any>(
          companyId,
          '/users/me/upcoming_meetings',
          'meetings',
          { page_size: 100 },
          5
        )
        await updateZoomCapabilities(companyId, { meetings: { available: true } })
      } catch (upErr: any) {
        await updateZoomCapabilities(companyId, {
          meetings: { available: false, reason: err.publicMessage },
        })
        warnings.push(`Upcoming meetings unavailable: ${err.publicMessage}`)
        return { count: 0, warnings }
      }
    } else {
      // Fallback to `type=scheduled` if `upcoming_meetings` isn't accepted
      try {
        rawMeetings = await zoomPaginate<any>(
          companyId,
          '/users/me/meetings',
          'meetings',
          { type: 'scheduled', page_size: 100 },
          10
        )
      } catch (fallbackErr: any) {
        warnings.push(`Upcoming meetings sync warning: ${fallbackErr?.publicMessage || fallbackErr?.message}`)
        return { count: 0, warnings }
      }
    }
  }

  let count = 0
  for (const m of rawMeetings) {
    if (!m?.id) continue
    const row = await upsertZoomMeetingRecord(companyId, {
      zoomMeetingId: String(m.id),
      zoomMeetingUuid: m.uuid || null,
      topic: m.topic || 'Scheduled Meeting',
      agenda: m.agenda || null,
      meetingType: m.type ?? 2,
      status: 'scheduled',
      isPast: false,
      hostId: m.host_id || null,
      startTime: m.start_time || null,
      durationMinutes: m.duration ?? null,
      timezone: m.timezone || null,
      joinUrl: m.join_url || null,
      rawPayload: m,
    })
    await computeMeetingSuggestions(companyId, Number(row.id)).catch(() => {})
    count++
  }

  return { count, warnings }
}

function build30DayDateChunks(lookbackDays: number): Array<{ from: string; to: string }> {
  const chunks: Array<{ from: string; to: string }> = []
  const now = new Date()
  let remaining = Math.max(1, lookbackDays)
  let endCursor = new Date(now.getTime())

  while (remaining > 0) {
    const span = Math.min(30, remaining)
    const startCursor = new Date(endCursor.getTime() - span * 86400_000)
    chunks.push({
      from: startCursor.toISOString().slice(0, 10),
      to: endCursor.toISOString().slice(0, 10),
    })
    endCursor = new Date(startCursor.getTime() - 86400_000)
    remaining -= span
  }
  return chunks
}

export async function syncMeetingHistory(
  companyId: number,
  lookbackDays = env.zoom.lookbackDays
): Promise<{ count: number; recordingsCount: number; warnings: string[] }> {
  const warnings: string[] = []
  const seenMeetings = new Map<string, { id: string; uuid?: string | null; raw: any }>()

  // Source A: Previous meetings list
  try {
    const prevMeetings = await zoomPaginate<any>(
      companyId,
      '/users/me/meetings',
      'meetings',
      { type: 'previous_meetings', page_size: 100 },
      10
    )
    for (const m of prevMeetings) {
      if (!m?.id) continue
      const key = m.uuid ? `uuid:${m.uuid}` : `id:${m.id}`
      seenMeetings.set(key, { id: String(m.id), uuid: m.uuid || null, raw: m })
    }
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      warnings.push(`Previous meetings scope notice: ${err.publicMessage}`)
    }
  }

  // Source B: Cloud recordings list (chunked in <=30-day windows per Zoom API limit)
  let recordingsCount = 0
  const chunks = build30DayDateChunks(lookbackDays)
  for (const chunk of chunks) {
    try {
      const recMeetings = await zoomPaginate<any>(
        companyId,
        '/users/me/recordings',
        'meetings',
        { from: chunk.from, to: chunk.to, page_size: 100 },
        10
      )
      await updateZoomCapabilities(companyId, { recordings: { available: true } })
      for (const rm of recMeetings) {
        if (!rm?.id && !rm?.uuid) continue
        recordingsCount++
        const key = rm.uuid ? `uuid:${rm.uuid}` : `id:${rm.id}`
        const existing = seenMeetings.get(key)
        seenMeetings.set(key, {
          id: String(rm.id || existing?.id || ''),
          uuid: rm.uuid || existing?.uuid || null,
          raw: { ...(existing?.raw || {}), ...rm },
        })
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        await updateZoomCapabilities(companyId, {
          recordings: { available: false, reason: err.publicMessage },
        })
        warnings.push(`Cloud recordings unavailable: ${err.publicMessage}`)
        break
      }
      if (!(err instanceof ZoomApiError && err.isNotFound)) {
        warnings.push(`Recordings window ${chunk.from}..${chunk.to}: ${err?.publicMessage || err?.message}`)
      }
    }
  }

  // Source C: AI Companion Meeting Summaries list (`meeting:read:list_summaries`)
  for (const chunk of chunks) {
    let summaryList: any[] = []
    let summariesEndpointFailedWithScope = false
    for (const summaryPath of ['/users/me/meeting_summaries', '/meetings/meeting_summaries']) {
      try {
        const res = await zoomRequestJson<any>(companyId, summaryPath, {
          query: { from: `${chunk.from}T00:00:00Z`, to: `${chunk.to}T23:59:59Z`, page_size: 100 },
          maxRetries: 1,
          timeoutMs: 15000,
        })
        const batch = Array.isArray(res?.summaries)
          ? res.summaries
          : Array.isArray(res?.meeting_summaries)
          ? res.meeting_summaries
          : Array.isArray(res?.meetings)
          ? res.meetings
          : []
        summaryList = batch
        await updateZoomCapabilities(companyId, { summaries: { available: true } })
        summariesEndpointFailedWithScope = false
        break
      } catch (err: any) {
        if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
          summariesEndpointFailedWithScope = true
          continue
        }
        if (err instanceof ZoomApiError && err.isNotFound) {
          continue
        }
        break
      }
    }
    if (summariesEndpointFailedWithScope) {
      break
    }
    for (const sm of summaryList) {
      const mId = String(sm?.meeting_id || sm?.id || '').trim()
      const mUuid = sm?.meeting_uuid || sm?.uuid || null
      if (!mId && !mUuid) continue
      const key = mUuid ? `uuid:${mUuid}` : `id:${mId}`
      const existing = seenMeetings.get(key)
      seenMeetings.set(key, {
        id: mId || existing?.id || String(mUuid),
        uuid: mUuid || existing?.uuid || null,
        raw: {
          ...(existing?.raw || {}),
          ...sm,
          id: mId || existing?.raw?.id,
          uuid: mUuid || existing?.raw?.uuid,
          topic: sm?.meeting_topic || sm?.topic || existing?.raw?.topic,
          start_time: sm?.meeting_start_time || sm?.start_time || existing?.raw?.start_time,
          end_time: sm?.meeting_end_time || sm?.end_time || existing?.raw?.end_time,
          host_id: sm?.meeting_host_id || sm?.host_id || existing?.raw?.host_id,
          host_email: sm?.meeting_host_email || sm?.host_email || existing?.raw?.host_email,
        },
      })
    }
  }

  let count = 0
  const entries = [...seenMeetings.values()].slice(0, 60)
  for (const item of entries) {
    const res = await syncSingleMeetingArtifacts(companyId, {
      zoomMeetingId: item.id,
      zoomMeetingUuid: item.uuid,
      webhookObject: item.raw,
      isPast: true,
    })
    if (res.meeting) count++
    if (res.warnings.length) warnings.push(...res.warnings)
  }

  return { count, recordingsCount, warnings: [...new Set(warnings)].slice(0, 12) }
}

export async function syncZoomContacts(companyId: number): Promise<{ count: number; warnings: string[] }> {
  const warnings: string[] = []
  let count = 0

  for (const contactType of ['company', 'external'] as const) {
    try {
      const contacts = await zoomPaginate<any>(
        companyId,
        '/chat/users/me/contacts',
        'contacts',
        { type: contactType, page_size: 50 },
        10
      )
      await updateZoomCapabilities(companyId, { contacts: { available: true } })

      for (const c of contacts) {
        const contactId = String(c.id || c.member_id || c.email || '').trim()
        if (!contactId) continue
        const firstName = String(c.first_name || '').trim() || null
        const lastName = String(c.last_name || '').trim() || null
        const displayName =
          [firstName, lastName].filter(Boolean).join(' ').trim() ||
          String(c.display_name || c.email || contactId).trim()
        const email = c.email ? String(c.email).trim().toLowerCase() : null

        await pool.query(
          `INSERT INTO zoom_contacts (
             company_id, zoom_contact_id, email, first_name, last_name, display_name,
             contact_type, department, job_title, company_name, phone_number, presence_status,
             raw_payload_json, last_synced_at, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,NOW(),NOW(),NOW())
           ON CONFLICT (company_id, zoom_contact_id) DO UPDATE SET
             email = COALESCE(EXCLUDED.email, zoom_contacts.email),
             first_name = COALESCE(EXCLUDED.first_name, zoom_contacts.first_name),
             last_name = COALESCE(EXCLUDED.last_name, zoom_contacts.last_name),
             display_name = EXCLUDED.display_name,
             contact_type = EXCLUDED.contact_type,
             department = COALESCE(EXCLUDED.department, zoom_contacts.department),
             job_title = COALESCE(EXCLUDED.job_title, zoom_contacts.job_title),
             company_name = COALESCE(EXCLUDED.company_name, zoom_contacts.company_name),
             phone_number = COALESCE(EXCLUDED.phone_number, zoom_contacts.phone_number),
             presence_status = COALESCE(EXCLUDED.presence_status, zoom_contacts.presence_status),
             raw_payload_json = EXCLUDED.raw_payload_json,
             last_synced_at = NOW(),
             updated_at = NOW()`,
          [
            companyId,
            contactId,
            email,
            firstName,
            lastName,
            displayName,
            contactType,
            c.department || null,
            c.job_title || null,
            c.company || c.company_name || null,
            c.phone_number || c.phone_numbers?.[0]?.number || null,
            c.presence_status || null,
            JSON.stringify(c),
          ]
        )
        count++
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        await updateZoomCapabilities(companyId, {
          contacts: { available: false, reason: err.publicMessage },
        })
        warnings.push(`Zoom ${contactType} contacts unavailable: ${err.publicMessage}`)
        break
      }
      if (!(err instanceof ZoomApiError && err.isNotFound)) {
        warnings.push(`Contacts (${contactType}): ${err?.publicMessage || err?.message}`)
      }
    }
  }

  await computeContactSuggestions(companyId).catch(() => {})
  return { count, warnings: [...new Set(warnings)] }
}

export async function syncZoomChats(companyId: number): Promise<{
  channelsCount: number
  messagesCount: number
  warnings: string[]
}> {
  const warnings: string[] = []
  let channelsCount = 0
  let messagesCount = 0

  let channels: any[] = []
  try {
    channels = await zoomPaginate<any>(
      companyId,
      '/chat/users/me/channels',
      'channels',
      { page_size: 50 },
      10
    )
    await updateZoomCapabilities(companyId, { chats: { available: true } })
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        chats: { available: false, reason: err.publicMessage },
      })
      warnings.push(`Zoom Team Chat unavailable: ${err.publicMessage}`)
      return { channelsCount: 0, messagesCount: 0, warnings }
    }
    warnings.push(`Zoom Team Chat channels: ${err?.publicMessage || err?.message}`)
    return { channelsCount: 0, messagesCount: 0, warnings }
  }

  const fromDate = new Date(Date.now() - Math.min(30, env.zoom.lookbackDays) * 86400_000)
    .toISOString()
    .slice(0, 10)
  const toDate = new Date().toISOString().slice(0, 10)

  for (const ch of channels.slice(0, 40)) {
    const chId = String(ch?.id || '').trim()
    if (!chId) continue
    const savedChannel = await queryOne<any>(
      `INSERT INTO zoom_chat_channels (
         company_id, zoom_channel_id, channel_kind, name, zoom_channel_type,
         raw_payload_json, last_synced_at, created_at, updated_at
       ) VALUES ($1, $2, 'channel', $3, $4, $5::jsonb, NOW(), NOW(), NOW())
       ON CONFLICT (company_id, zoom_channel_id) DO UPDATE SET
         name = EXCLUDED.name,
         zoom_channel_type = EXCLUDED.zoom_channel_type,
         raw_payload_json = EXCLUDED.raw_payload_json,
         last_synced_at = NOW(),
         updated_at = NOW()
       RETURNING *`,
      [companyId, chId, ch.name || 'Zoom Channel', ch.type ?? null, JSON.stringify(ch)]
    )
    channelsCount++

    try {
      const msgs = await zoomPaginate<any>(
        companyId,
        '/chat/users/me/messages',
        'messages',
        { to_channel: chId, from: fromDate, to: toDate, page_size: 50 },
        5
      )
      let latestAt: string | null = null
      let latestPreview: string | null = null

      for (const m of msgs) {
        const msgId = String(m.id || '').trim()
        if (!msgId) continue
        const sentIso =
          safeIsoDate(m.date_time) ||
          (m.timestamp ? new Date(Number(m.timestamp)).toISOString() : new Date().toISOString())
        const senderName = String(m.sender_display_name || m.sender || 'Unknown').trim()
        const senderEmail = m.sender && String(m.sender).includes('@') ? String(m.sender).trim().toLowerCase() : null
        const text = String(m.message || '').trim()

        const ins = await pool.query(
          `INSERT INTO zoom_chat_messages (
             company_id, channel_id, zoom_message_id, sender_id, sender_name, sender_email,
             message_text, sent_at, reply_main_message_id, files_json, raw_payload_json, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,NOW())
           ON CONFLICT (company_id, channel_id, zoom_message_id) DO UPDATE SET
             message_text = EXCLUDED.message_text`,
          [
            companyId,
            savedChannel.id,
            msgId,
            m.sender_member_id || null,
            senderName,
            senderEmail,
            text,
            sentIso,
            m.reply_main_message_id || null,
            JSON.stringify(Array.isArray(m.files) ? m.files : []),
            JSON.stringify(m),
          ]
        )
        if (ins.rowCount) messagesCount++
        if (!latestAt || sentIso > latestAt) {
          latestAt = sentIso
          latestPreview = `${senderName}: ${text}`.slice(0, 240)
        }
      }

      if (latestAt) {
        await pool.query(
          `UPDATE zoom_chat_channels
           SET last_message_at = GREATEST(COALESCE(last_message_at, $1::timestamptz), $1::timestamptz),
               last_message_preview = COALESCE($2, last_message_preview),
               updated_at = NOW()
           WHERE id = $3 AND company_id = $4`,
          [latestAt, latestPreview, savedChannel.id, companyId]
        )
      }
    } catch (msgErr: any) {
      if (msgErr instanceof ZoomApiError && msgErr.isScopeOrPlanError) {
        warnings.push(`Chat messages scope notice: ${msgErr.publicMessage}`)
        break
      }
    }
  }

  return { channelsCount, messagesCount, warnings: [...new Set(warnings)] }
}

// =========================================================================
// Full Sync, Automated Post-Meeting Pipeline & Periodic Reconciliation
// =========================================================================

export async function runFullZoomSync(
  companyId: number,
  scope: 'all' | 'meetings' | 'chats' | 'contacts' | 'hub' = 'all'
) {
  await pool.query(
    `UPDATE company_zoom_integrations
     SET last_sync_status = 'running', last_sync_error = NULL, updated_at = NOW()
     WHERE company_id = $1`,
    [companyId]
  )

  const summary: Record<string, any> = {
    scope,
    upcoming: 0,
    history: 0,
    recordings: 0,
    chats: 0,
    chat_messages: 0,
    contacts: 0,
    hub_items: 0,
    hub_content_synced: 0,
    warnings: [] as string[],
  }

  try {
    if (scope === 'all' || scope === 'meetings') {
      const up = await syncUpcomingMeetings(companyId)
      summary.upcoming = up.count
      summary.warnings.push(...up.warnings)

      const hist = await syncMeetingHistory(companyId)
      summary.history = hist.count
      summary.recordings = hist.recordingsCount
      summary.warnings.push(...hist.warnings)
    }

    if (scope === 'all' || scope === 'contacts') {
      const contacts = await syncZoomContacts(companyId)
      summary.contacts = contacts.count
      summary.warnings.push(...contacts.warnings)
    }

    if (scope === 'all' || scope === 'chats') {
      const chats = await syncZoomChats(companyId)
      summary.chats = chats.channelsCount
      summary.chat_messages = chats.messagesCount
      summary.warnings.push(...chats.warnings)
    }

    if (scope === 'all' || scope === 'hub') {
      const hub = await syncZoomHubItems(companyId)
      summary.hub_items = hub.count
      summary.hub_content_synced = hub.contentSynced
      summary.warnings.push(...hub.warnings)
    }

    summary.warnings = [...new Set(summary.warnings)].slice(0, 15)
    const status = summary.warnings.length > 0 ? 'partial' : 'success'

    await pool.query(
      `UPDATE company_zoom_integrations
       SET last_sync_at = NOW(),
           last_sync_status = $1,
           last_sync_error = NULL,
           last_sync_summary = $2::jsonb,
           updated_at = NOW()
       WHERE company_id = $3`,
      [status, JSON.stringify(summary), companyId]
    )

    return { status, summary }
  } catch (err: any) {
    const msg = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Zoom sync failed.')
    await pool.query(
      `UPDATE company_zoom_integrations
       SET last_sync_at = NOW(),
           last_sync_status = 'failed',
           last_sync_error = $1,
           last_sync_summary = $2::jsonb,
           updated_at = NOW()
       WHERE company_id = $3`,
      [msg.slice(0, 400), JSON.stringify(summary), companyId]
    )
    throw err
  }
}

export async function runPostMeetingPipeline(
  companyId: number,
  payload: {
    meetingDbId?: number
    zoomMeetingId?: string
    zoomMeetingUuid?: string | null
    downloadToken?: string | null
    webhookObject?: any
    eventType?: string
    forceAnalyze?: boolean
  }
): Promise<{
  meetingId: number | null
  hasTranscript: boolean
  hasAiSummary: boolean
  analysisStatus: string
  needsFollowUpReconcile: boolean
  warnings: string[]
}> {
  const synced = await syncSingleMeetingArtifacts(companyId, {
    meetingDbId: payload.meetingDbId,
    zoomMeetingId: payload.zoomMeetingId,
    zoomMeetingUuid: payload.zoomMeetingUuid,
    downloadToken: payload.downloadToken,
    webhookObject: payload.webhookObject,
    isPast: true,
  })

  if (!synced.meeting) {
    return {
      meetingId: null,
      hasTranscript: false,
      hasAiSummary: false,
      analysisStatus: 'skipped',
      needsFollowUpReconcile: false,
      warnings: synced.warnings,
    }
  }

  const integration = await getZoomIntegrationRow(companyId)
  const autoAnalyze = integration ? integration.auto_analyze_enabled !== false : true
  let analysisStatus = synced.meeting.ai_analysis_status || 'idle'

  const shouldAnalyze =
    (payload.forceAnalyze || autoAnalyze) &&
    (synced.hasTranscript || synced.hasAiSummary || Boolean(synced.meeting.ai_notes)) &&
    (payload.forceAnalyze ||
      !synced.meeting.ai_analyzed_at ||
      ['idle', 'pending', 'failed', 'skipped'].includes(analysisStatus) ||
      ['recording.transcript_completed', 'postmeeting.aic_transcript_completed', 'meeting.summary_completed'].includes(
        String(payload.eventType || '')
      ))

  if (shouldAnalyze) {
    const analysis = await analyzeMeetingWithExistingAi(companyId, Number(synced.meeting.id))
    analysisStatus = analysis.status
  } else {
    await computeMeetingSuggestions(companyId, Number(synced.meeting.id)).catch(() => {})
  }

  const needsFollowUpReconcile =
    payload.eventType === 'meeting.ended' && (!synced.hasTranscript || !synced.hasAiSummary)

  return {
    meetingId: Number(synced.meeting.id),
    hasTranscript: synced.hasTranscript,
    hasAiSummary: synced.hasAiSummary,
    analysisStatus,
    needsFollowUpReconcile,
    warnings: synced.warnings,
  }
}

export async function runZoomReconciliation(companyId: number): Promise<{
  checked: number
  updated: number
  analyzed: number
}> {
  const pendingMeetings = await pool.query<any>(
    `SELECT id, zoom_meeting_id, zoom_meeting_uuid
     FROM zoom_meetings
     WHERE company_id = $1
       AND is_past = TRUE
       AND COALESCE(end_time, start_time, created_at) > NOW() - INTERVAL '48 hours'
       AND (
         has_transcript = FALSE
         OR has_ai_summary = FALSE
         OR participant_count = 0
         OR ai_analysis_status IN ('idle', 'pending', 'failed')
       )
     ORDER BY COALESCE(end_time, start_time, created_at) DESC
     LIMIT 15`,
    [companyId]
  )

  let updated = 0
  let analyzed = 0
  for (const row of pendingMeetings.rows) {
    try {
      const res = await runPostMeetingPipeline(companyId, {
        meetingDbId: Number(row.id),
        zoomMeetingId: row.zoom_meeting_id,
        zoomMeetingUuid: row.zoom_meeting_uuid,
        eventType: 'reconcile',
      })
      if (res.hasTranscript || res.hasAiSummary) updated++
      if (res.analysisStatus === 'completed') analyzed++
    } catch {
      // Keep reconciling remaining meetings on per-meeting error
    }
  }

  await pool.query(
    'UPDATE company_zoom_integrations SET last_reconciled_at = NOW(), updated_at = NOW() WHERE company_id = $1',
    [companyId]
  )

  return { checked: pendingMeetings.rows.length, updated, analyzed }
}
