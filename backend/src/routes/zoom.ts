import { isAssistantKey, hasAssistantScope } from '../middleware/assistantScopes'
import multer from 'multer'
import { Router, Request, Response, NextFunction } from 'express'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { audit } from '../services/credentials'
import { colabFetchJson, getCompanyColabConfig } from '../services/colab'
import {
  completeZoomOAuthCallback,
  createZoomOAuthAuthorizationUrl,
  disconnectZoom,
  getPublicZoomSettings,
  getPublicZoomStatus,
  removeZoomCredentials,
  saveZoomSettingsAndCredentials,
  testZoomConnection,
  ZoomApiError,
} from '../services/zoomClient'
import {
  analyzeHubItemWithExistingAi,
  analyzeMeetingWithExistingAi,
  approveZoomActionItem,
  buildMeetingProjectBrief,
  buildMultiSourceProjectBrief,
  createLocalProjectFromZoomBrief,
} from '../services/zoomAnalysis'
import {
  createLocalOrUploadedHubItem,
  deleteLocalHubFileIfPresent,
  downloadHubItemBinary,
  importZoomHubItemByUrlOrId,
  materializeMeetingHubItems,
  pushHubItemToColabFiles,
  refreshSingleHubItemContent,
  ZoomHubItemKind,
} from '../services/zoomHubSync'
import {
  computeContactSuggestions,
  computeHubItemSuggestions,
  computeMeetingSuggestions,
} from '../services/zoomMatcher'
import {
  launchOrScheduleZoomMeeting,
  refreshZoomLaunchUrl,
  runFullZoomSync,
  syncSingleMeetingArtifacts,
} from '../services/zoomSync'
import { handleZoomWebhook } from '../services/zoomWebhooks'
import { enqueueZoomJob } from '../jobs/zoomSync'
import { sha256Hex } from '../utils/crypto'

const uploadHubFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
})

function maybeMultipartHubFile(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    uploadHubFile.single('file')(req, res, next)
    return
  }
  next()
}

export const zoomPublicRouter = Router()
export const zoomRouter = Router()

function assistantZoomResponse(value: any): any {
  if (Array.isArray(value)) return value.map(assistantZoomResponse)
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !/start_url|token|secret|password|passcode|raw_payload|download_url/i.test(key)).map(([key,v])=>[key,assistantZoomResponse(v)]))
}
zoomRouter.use((req:AuthRequest,res,next)=>{
  if (isAssistantKey(req)) {
    const json = res.json.bind(res)
    res.json = (body) => json(assistantZoomResponse(body))
  }
  next()
})

function handleZoomError(res: Response, err: unknown, fallback = 'Zoom operation failed.') {
  if (err instanceof ZoomApiError) {
    res.status(err.status).json({
      message: err.publicMessage,
      zoomCode: err.zoomCode,
      scopeOrPlanRestricted: err.isScopeOrPlanError,
    })
    return
  }
  const status = Number((err as any)?.status)
  if (status >= 400 && status < 500) {
    res.status(status).json({ message: (err as any)?.message || fallback })
    return
  }
  console.error('[Zoom API Error]', (err as any)?.message || err)
  res.status(502).json({ message: fallback })
}

async function validateCompanyLinks(
  companyId: number,
  links: { customerId?: any; projectId?: any; colabProjectSlug?: any }
): Promise<{
  customerId?: number | null
  projectId?: number | null
  colabProjectSlug?: string | null
  colabProjectName?: string | null
}> {
  const out: {
    customerId?: number | null
    projectId?: number | null
    colabProjectSlug?: string | null
    colabProjectName?: string | null
  } = {}

  if (links.customerId !== undefined) {
    if (links.customerId === null || links.customerId === '') {
      out.customerId = null
    } else {
      const cid = Number(links.customerId)
      if (!Number.isSafeInteger(cid) || cid <= 0) {
        throw Object.assign(new Error('Invalid customer_id.'), { status: 422 })
      }
      const ok = await queryOne('SELECT id FROM customers WHERE id = $1 AND company_id = $2', [
        cid,
        companyId,
      ])
      if (!ok) {
        throw Object.assign(new Error('Customer not found in this company.'), { status: 422 })
      }
      out.customerId = cid
    }
  }

  if (links.projectId !== undefined) {
    if (links.projectId === null || links.projectId === '') {
      out.projectId = null
    } else {
      const pid = Number(links.projectId)
      if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw Object.assign(new Error('Invalid project_id.'), { status: 422 })
      }
      const ok = await queryOne('SELECT id FROM projects WHERE id = $1 AND company_id = $2', [
        pid,
        companyId,
      ])
      if (!ok) {
        throw Object.assign(new Error('Project not found in this company.'), { status: 422 })
      }
      out.projectId = pid
    }
  }

  if (links.colabProjectSlug !== undefined) {
    if (links.colabProjectSlug === null || links.colabProjectSlug === '') {
      out.colabProjectSlug = null
      out.colabProjectName = null
    } else {
      const slug = String(links.colabProjectSlug).trim()
      if (!/^[a-z0-9-]+$/.test(slug)) {
        throw Object.assign(new Error('Invalid colab_project_slug.'), { status: 422 })
      }
      const cfg = await getCompanyColabConfig(companyId)
      if (!cfg) {
        throw Object.assign(new Error('Hookitup Colab is not connected for this company.'), {
          status: 412,
        })
      }
      const data = await colabFetchJson<{ projects?: any[] }>(cfg, '/projects', { timeoutMs: 8000 })
      const matched = (data?.projects || []).find((p) => p.slug === slug)
      if (!matched) {
        throw Object.assign(new Error('Colab project not found in this company.'), { status: 403 })
      }
      out.colabProjectSlug = slug
      out.colabProjectName = matched.name || slug
    }
  }

  return out
}

// =========================================================================
// PUBLIC ROUTES: OAuth Callback & Webhooks (mounted before v1Protected)
// =========================================================================

zoomPublicRouter.get('/zoom/oauth/callback', async (req: Request, res: Response) => {
  const errorParam = String(req.query.error || '').trim()
  const code = String(req.query.code || '').trim()
  const state = String(req.query.state || '').trim()

  const fallbackRedirect = `${env.appUrl}/admin/settings/zoom`

  if (errorParam) {
    const reason = String(req.query.error_description || errorParam).slice(0, 180)
    res.redirect(302, `${fallbackRedirect}?zoom_oauth=error&reason=${encodeURIComponent(reason)}`)
    return
  }

  try {
    const result = await completeZoomOAuthCallback(code, state)
    await pool
      .query(
        'INSERT INTO audit_events(company_id, actor_id, action, details) VALUES($1, $2, $3, $4)',
        [
          result.companyId,
          result.userId,
          'zoom.oauth.connected',
          { userEmail: result.userEmail, scopeCount: result.scopes.length },
        ]
      )
      .catch(() => {})

    await enqueueZoomJob({
      companyId: result.companyId,
      jobType: 'full_sync',
      dedupeKey: 'initial_oauth_sync',
      payload: { scope: 'all' },
      triggeredBy: 'oauth',
      createdBy: result.userId,
    }).catch(() => {})

    const target = `${env.appUrl}${result.redirectAfter.startsWith('/') ? result.redirectAfter : '/admin/settings/zoom'}`
    const sep = target.includes('?') ? '&' : '?'
    res.redirect(302, `${target}${sep}zoom_oauth=connected`)
  } catch (err: any) {
    const reason =
      err instanceof ZoomApiError
        ? err.publicMessage
        : String(err?.message || 'Zoom authorization failed.')
    res.redirect(302, `${fallbackRedirect}?zoom_oauth=error&reason=${encodeURIComponent(reason.slice(0, 180))}`)
  }
})

zoomPublicRouter.post('/zoom/webhook', (req: Request, res: Response) => {
  void handleZoomWebhook(req, res)
})

zoomPublicRouter.post('/zoom/webhook/:companySlug', (req: Request, res: Response) => {
  void handleZoomWebhook(req, res)
})

// =========================================================================
// PROTECTED ROUTES: Settings, Credentials, OAuth & Connection Testing
// =========================================================================

zoomRouter.get('/zoom/settings', async (req: AuthRequest, res: Response) => {
  try {
    const data = await getPublicZoomSettings(req.companyId!)
    res.json({ data })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom settings.')
  }
})

zoomRouter.put('/zoom/settings', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    await saveZoomSettingsAndCredentials(req.companyId!, {
      clientId: typeof b.client_id === 'string' ? b.client_id : undefined,
      clientSecret: typeof b.client_secret === 'string' ? b.client_secret : undefined,
      webhookSecret: typeof b.webhook_secret === 'string' ? b.webhook_secret : undefined,
      autoSyncEnabled: typeof b.auto_sync_enabled === 'boolean' ? b.auto_sync_enabled : undefined,
      autoAnalyzeEnabled:
        typeof b.auto_analyze_enabled === 'boolean' ? b.auto_analyze_enabled : undefined,
    })
    await audit(req, 'zoom.credentials.updated', {
      updatedClientId: Boolean(b.client_id && String(b.client_id).trim()),
      updatedClientSecret: Boolean(b.client_secret && String(b.client_secret).trim()),
      updatedWebhookSecret: Boolean(b.webhook_secret && String(b.webhook_secret).trim()),
    })
    const data = await getPublicZoomSettings(req.companyId!)
    res.json({ data })
  } catch (err) {
    handleZoomError(res, err, 'Failed to save Zoom settings.')
  }
})

zoomRouter.delete('/zoom/settings/credentials', async (req: AuthRequest, res: Response) => {
  try {
    await removeZoomCredentials(req.companyId!)
    await audit(req, 'zoom.credentials.removed', {})
    const data = await getPublicZoomSettings(req.companyId!)
    res.json({ data })
  } catch (err) {
    handleZoomError(res, err, 'Failed to remove Zoom credentials.')
  }
})

zoomRouter.post('/zoom/oauth/start', async (req: AuthRequest, res: Response) => {
  try {
    const redirectAfter =
      typeof req.body?.redirect_after === 'string' ? req.body.redirect_after : '/admin/settings/zoom'
    const { authorizeUrl } = await createZoomOAuthAuthorizationUrl(
      req.companyId!,
      req.user!.id,
      redirectAfter
    )
    res.json({ authorize_url: authorizeUrl })
  } catch (err) {
    handleZoomError(res, err, 'Failed to start Zoom OAuth authorization.')
  }
})

zoomRouter.post('/zoom/settings/test', async (req: AuthRequest, res: Response) => {
  try {
    const result = await testZoomConnection(req.companyId!)
    if (!result.ok) {
      res.status(result.status || 422).json({
        ok: false,
        stage: result.stage,
        message: result.error || 'Zoom connection test failed.',
      })
      return
    }
    res.json({
      ok: true,
      user: result.user,
      scopes: result.scopes,
      capabilities: result.capabilities,
    })
  } catch (err) {
    handleZoomError(res, err, 'Zoom connection test failed.')
  }
})

zoomRouter.post('/zoom/disconnect', async (req: AuthRequest, res: Response) => {
  try {
    await disconnectZoom(req.companyId!)
    await audit(req, 'zoom.oauth.disconnected', {})
    const data = await getPublicZoomSettings(req.companyId!)
    res.json({ data })
  } catch (err) {
    handleZoomError(res, err, 'Failed to disconnect Zoom.')
  }
})

// =========================================================================
// SYNC & BACKGROUND JOBS
// =========================================================================

zoomRouter.get('/zoom/status', async (req: AuthRequest, res: Response) => {
  try {
    const [status, settings] = await Promise.all([
      getPublicZoomStatus(req.companyId!),
      getPublicZoomSettings(req.companyId!),
    ])
    res.json({
      data: {
        ...status,
        capabilities: settings.capabilities,
        counts: settings.counts,
        sync_summary: settings.status.last_sync_summary,
        last_sync_error: settings.status.last_sync_error,
        last_reconciled_at: settings.status.last_reconciled_at,
        sync_interval_minutes: settings.environment.sync_interval_minutes,
      },
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom status.')
  }
})

zoomRouter.post('/zoom/sync', async (req: AuthRequest, res: Response) => {
  try {
    const rawScope = String(req.body?.scope || 'all').trim()
    const scope: 'all' | 'meetings' | 'chats' | 'contacts' | 'hub' =
      rawScope === 'meetings' || rawScope === 'chats' || rawScope === 'contacts' || rawScope === 'hub'
        ? rawScope
        : 'all'
    const immediate = req.body?.immediate === true

    const status = await getPublicZoomStatus(req.companyId!)
    if (!status.connected) {
      res.status(412).json({ message: 'Connect Zoom in Settings → Zoom Integration before syncing.' })
      return
    }

    await audit(req, 'zoom.sync.triggered', { scope, immediate })

    if (immediate) {
      const result = await runFullZoomSync(req.companyId!, scope)
      res.json({ ok: true, mode: 'immediate', ...result })
      return
    }

    const job = await enqueueZoomJob({
      companyId: req.companyId!,
      jobType: 'full_sync',
      dedupeKey: `manual:${scope}`,
      payload: { scope },
      triggeredBy: 'manual',
      createdBy: req.user!.id,
    })
    res.status(202).json({
      ok: true,
      mode: 'queued',
      job_id: job.id,
      deduplicated: job.deduplicated,
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to trigger Zoom sync.')
  }
})

zoomRouter.get('/zoom/jobs', async (req: AuthRequest, res: Response) => {
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20))
  const rows = await pool.query(
    `SELECT id, job_type, status, attempts, max_attempts, triggered_by,
            run_after, started_at, completed_at, last_error, result_json, created_at
     FROM zoom_sync_jobs
     WHERE company_id = $1
     ORDER BY id DESC
     LIMIT $2`,
    [req.companyId, limit]
  )
  res.json({ data: rows.rows })
})

// =========================================================================
// MEETINGS, CALENDAR, LAUNCH, SEARCH & LINKING
// =========================================================================

zoomRouter.get('/zoom/meetings', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    if (isAssistantKey(req) && !hasAssistantScope(req,'meets:read') && Object.keys(req.query).some(k=>!['view','from','to','page','limit'].includes(k))) return res.sendStatus(403)
    const view = String(req.query.view || 'all').trim().toLowerCase() // 'history' | 'upcoming' | 'all'
    const search = String(req.query.search || '').trim()
    const from = String(req.query.from || '').trim()
    const to = String(req.query.to || '').trim()
    const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null
    const projectId = req.query.project_id ? parseInt(String(req.query.project_id), 10) : null
    const colabSlug = String(req.query.colab_project_slug || '').trim()
    const hasTranscript = req.query.has_transcript === 'true' || req.query.has_transcript === '1'
    const hasSummary = req.query.has_summary === 'true' || req.query.has_summary === '1'
    const hasRecording = req.query.has_recording === 'true' || req.query.has_recording === '1'
    const unlinkedOnly = req.query.unlinked_only === 'true' || req.query.unlinked_only === '1'
    const analysisStatus = String(req.query.analysis_status || '').trim()
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '25'), 10) || 25))
    const offset = (page - 1) * limit

    const params: any[] = [companyId]
    const clauses: string[] = ['m.company_id = $1']

    if (view === 'history') {
      clauses.push('m.is_past = TRUE')
    } else if (view === 'upcoming') {
      clauses.push(`m.is_past = FALSE AND m.status <> 'cancelled'`)
    }

    if (customerId && Number.isFinite(customerId)) {
      params.push(customerId)
      clauses.push(`m.customer_id = $${params.length}`)
    }
    if (projectId && Number.isFinite(projectId)) {
      params.push(projectId)
      clauses.push(`m.project_id = $${params.length}`)
    }
    if (colabSlug) {
      params.push(colabSlug)
      clauses.push(`m.colab_project_slug = $${params.length}`)
    }
    if (from) {
      params.push(from)
      clauses.push(`COALESCE(m.start_time, m.created_at) >= $${params.length}::timestamptz`)
    }
    if (to) {
      params.push(to.length === 10 ? `${to}T23:59:59.999Z` : to)
      clauses.push(`COALESCE(m.start_time, m.created_at) <= $${params.length}::timestamptz`)
    }
    if (hasTranscript) clauses.push('m.has_transcript = TRUE')
    if (hasSummary) clauses.push('m.has_ai_summary = TRUE')
    if (hasRecording) clauses.push('m.has_recording = TRUE')
    if (unlinkedOnly) {
      clauses.push('m.customer_id IS NULL AND m.project_id IS NULL AND m.colab_project_slug IS NULL')
    }
    if (analysisStatus) {
      params.push(analysisStatus)
      clauses.push(`m.ai_analysis_status = $${params.length}`)
    }

    let snippetSelect = `NULL::text AS search_snippet`
    if (search) {
      const ftsIdx = params.push(search)
      const likeIdx = params.push(`%${search}%`)
      clauses.push(`(
        to_tsvector(
          'english',
          coalesce(m.topic,'') || ' ' || coalesce(m.agenda,'') || ' ' ||
          coalesce(m.ai_summary_title,'') || ' ' || coalesce(m.ai_summary_overview,'') || ' ' ||
          coalesce(m.ai_notes,'') || ' ' || coalesce(m.transcript_text,'')
        ) @@ websearch_to_tsquery('english', $${ftsIdx})
        OR m.topic ILIKE $${likeIdx}
        OR m.ai_summary_overview ILIKE $${likeIdx}
        OR m.ai_notes ILIKE $${likeIdx}
        OR m.transcript_text ILIKE $${likeIdx}
        OR m.participants_json::text ILIKE $${likeIdx}
      )`)
      snippetSelect = `ts_headline(
        'english',
        COALESCE(NULLIF(m.ai_summary_overview, ''), NULLIF(m.transcript_text, ''), NULLIF(m.ai_notes, ''), m.topic),
        websearch_to_tsquery('english', $${ftsIdx}),
        'MaxWords=28, MinWords=10, StartSel=[[, StopSel=]]'
      ) AS search_snippet`
    }

    const where = clauses.join(' AND ')
    const totalRes = await queryOne<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM zoom_meetings m WHERE ${where}`,
      params
    )

    const orderBy =
      view === 'upcoming'
        ? 'm.start_time ASC NULLS LAST, m.id DESC'
        : 'COALESCE(m.start_time, m.created_at) DESC, m.id DESC'

    params.push(limit, offset)
    const rowsRes = await pool.query(
      `SELECT m.id, m.company_id, m.zoom_meeting_key, m.zoom_meeting_id, m.zoom_meeting_uuid,
              m.topic, m.agenda, m.meeting_type, m.status, m.is_past,
              m.host_id, m.host_email, m.host_name,
              m.start_time, m.end_time, m.duration_minutes, m.timezone,
              m.join_url, m.participant_count,
              m.has_recording, m.recording_share_url,
              m.has_transcript, m.transcript_source,
              m.has_ai_summary, m.ai_summary_title, m.ai_summary_overview,
              m.ai_analysis_status, m.ai_analysis_model, m.ai_analyzed_at,
              m.customer_id, m.project_id, m.colab_project_slug, m.colab_project_name,
              m.suggested_links_json, m.generated_colab_project_slug, m.last_synced_at,
              m.created_at, m.updated_at,
              CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name, 'email', c.email) ELSE NULL END AS customer,
              CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'status', p.status) ELSE NULL END AS project,
              (SELECT COUNT(*)::int FROM zoom_action_items ai WHERE ai.meeting_id = m.id AND ai.approval_status = 'pending') AS pending_action_items_count,
              (SELECT COUNT(*)::int FROM zoom_action_items ai WHERE ai.meeting_id = m.id) AS total_action_items_count,
              ${snippetSelect}
       FROM zoom_meetings m
       LEFT JOIN customers c ON c.id = m.customer_id AND c.company_id = m.company_id
       LEFT JOIN projects p ON p.id = m.project_id AND p.company_id = m.company_id
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    )

    res.json({
      data: isAssistantKey(req) && !hasAssistantScope(req,'meets:read') ? rowsRes.rows.map(({id,topic,start_time,end_time,duration_minutes,timezone,status,is_past}:any)=>({id,topic,start_time,end_time,duration_minutes,timezone,status,is_past})) : rowsRes.rows,
      meta: {
        total: totalRes?.cnt || 0,
        current_page: page,
        per_page: limit,
        last_page: Math.max(1, Math.ceil((totalRes?.cnt || 0) / limit)),
      },
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom meetings.')
  }
})

zoomRouter.post('/zoom/meetings', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const mode = b.mode === 'instant' ? 'instant' : 'scheduled'
    if (mode === 'scheduled' && !b.start_time) {
      res.status(422).json({ message: 'Start date and time are required to schedule a meeting.' })
      return
    }

    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id,
      projectId: b.project_id,
      colabProjectSlug: b.colab_project_slug,
    })

    const created = await launchOrScheduleZoomMeeting(req.companyId!, req.user!.id, {
      mode,
      topic: String(b.topic || '').trim(),
      agenda: typeof b.agenda === 'string' ? b.agenda : undefined,
      start_time: b.start_time ? String(b.start_time) : undefined,
      duration: b.duration ? Number(b.duration) : 45,
      timezone: typeof b.timezone === 'string' ? b.timezone : 'UTC',
      auto_recording: b.auto_recording,
      waiting_room: Boolean(b.waiting_room),
      customer_id: links.customerId ?? null,
      project_id: links.projectId ?? null,
      colab_project_slug: links.colabProjectSlug ?? null,
      colab_project_name: links.colabProjectName ?? null,
    })

    await audit(req, 'zoom.meeting.created', {
      mode,
      meetingId: created.meeting?.id,
      zoomMeetingId: created.meeting?.zoom_meeting_id,
    })

    if (isAssistantKey(req)) return res.status(201).json({data:{id:created.meeting?.id,topic:created.meeting?.topic,start_time:created.meeting?.start_time},join_url:created.join_url})
    res.status(201).json({
      data: created.meeting,
      start_url: created.start_url,
      join_url: created.join_url,
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to create Zoom meeting.')
  }
})

zoomRouter.get('/zoom/meetings/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }

    const meeting = await queryOne<any>(
      `SELECT m.*,
              CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name, 'email', c.email) ELSE NULL END AS customer,
              CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'status', p.status) ELSE NULL END AS project
       FROM zoom_meetings m
       LEFT JOIN customers c ON c.id = m.customer_id AND c.company_id = m.company_id
       LEFT JOIN projects p ON p.id = m.project_id AND p.company_id = m.company_id
       WHERE m.id = $1 AND m.company_id = $2`,
      [id, req.companyId]
    )
    if (!meeting) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }

    const [actionItemsRes, chatChannel] = await Promise.all([
      pool.query(
        `SELECT * FROM zoom_action_items
         WHERE company_id = $1 AND meeting_id = $2
         ORDER BY CASE approval_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'converted' THEN 2 ELSE 3 END, id ASC`,
        [req.companyId, id]
      ),
      queryOne<any>(
        `SELECT * FROM zoom_chat_channels
         WHERE company_id = $1 AND meeting_id = $2
         ORDER BY id DESC LIMIT 1`,
        [req.companyId, id]
      ),
    ])

    let chatMessages: any[] = []
    if (chatChannel) {
      const msgRes = await pool.query(
        `SELECT * FROM zoom_chat_messages
         WHERE company_id = $1 AND channel_id = $2
         ORDER BY sent_at ASC, id ASC
         LIMIT 300`,
        [req.companyId, chatChannel.id]
      )
      chatMessages = msgRes.rows
    }

    res.json({
      data: {
        ...(isAssistantKey(req) ? Object.fromEntries(Object.entries(meeting).filter(([k])=>! /start_url|token|secret|password|passcode|raw|download_url/i.test(k))) : meeting),
        action_items: actionItemsRes.rows,
        meeting_chat_channel: chatChannel,
        meeting_chat_messages: chatMessages,
      },
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load meeting details.')
  }
})

zoomRouter.patch('/zoom/meetings/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }

    const b = req.body || {}
    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id,
      projectId: b.project_id,
      colabProjectSlug: b.colab_project_slug,
    })

    const nextCustomerId = links.customerId !== undefined ? links.customerId : existing.customer_id
    const nextProjectId = links.projectId !== undefined ? links.projectId : existing.project_id
    const nextColabSlug =
      links.colabProjectSlug !== undefined ? links.colabProjectSlug : existing.colab_project_slug
    const nextColabName =
      links.colabProjectSlug !== undefined
        ? links.colabProjectName ?? null
        : b.colab_project_name !== undefined
        ? b.colab_project_name
        : existing.colab_project_name
    const nextNotes = b.ai_notes !== undefined ? String(b.ai_notes || '') : existing.ai_notes
    if (isAssistantKey(req) && b.generated_colab_project_slug !== undefined) return res.sendStatus(403)
    const nextGeneratedSlug =
      b.generated_colab_project_slug !== undefined
        ? b.generated_colab_project_slug
          ? String(b.generated_colab_project_slug).trim()
          : null
        : existing.generated_colab_project_slug

    const updated = await queryOne<any>(
      `UPDATE zoom_meetings
       SET customer_id = $1,
           project_id = $2,
           colab_project_slug = $3,
           colab_project_name = $4,
           ai_notes = $5,
           generated_colab_project_slug = $6,
           updated_at = NOW()
       WHERE id = $7 AND company_id = $8
       RETURNING *`,
      [
        nextCustomerId,
        nextProjectId,
        nextColabSlug,
        nextColabName,
        nextNotes,
        nextGeneratedSlug,
        id,
        req.companyId,
      ]
    )

    // Keep linked meeting chat & derived Hub items aligned with meeting associations
    await Promise.all([
      pool.query(
        `UPDATE zoom_chat_channels
         SET customer_id = $1, project_id = $2, colab_project_slug = $3, updated_at = NOW()
         WHERE company_id = $4 AND meeting_id = $5`,
        [nextCustomerId, nextProjectId, nextColabSlug, req.companyId, id]
      ),
      pool
        .query(
          `UPDATE zoom_hub_items
           SET customer_id = $1, project_id = $2, colab_project_slug = $3, colab_project_name = $4, updated_at = NOW()
           WHERE company_id = $5 AND meeting_id = $6`,
          [nextCustomerId, nextProjectId, nextColabSlug, nextColabName, req.companyId, id]
        )
        .catch(() => {}),
    ])

    if (b.ai_notes !== undefined) {
      await materializeMeetingHubItems(req.companyId!, id).catch(() => {})
    }

    await computeMeetingSuggestions(req.companyId!, id).catch(() => {})
    await audit(req, 'zoom.meeting.linked', {
      meetingId: id,
      customerId: nextCustomerId,
      projectId: nextProjectId,
      colabProjectSlug: nextColabSlug,
    })

    res.json({ data: isAssistantKey(req) ? {id:updated?.id,topic:updated?.topic,customer_id:updated?.customer_id,project_id:updated?.project_id,colab_project_slug:updated?.colab_project_slug,ai_notes:updated?.ai_notes} : updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to update meeting.')
  }
})

zoomRouter.post('/zoom/meetings/:id/launch-url', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const out = await refreshZoomLaunchUrl(req.companyId!, id)
    if (!out) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }
    res.json(out)
  } catch (err) {
    handleZoomError(res, err, 'Failed to resolve Zoom launch URL.')
  }
})

zoomRouter.post('/zoom/meetings/:id/sync', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }
    const result = await syncSingleMeetingArtifacts(req.companyId!, {
      meetingDbId: id,
      zoomMeetingId: existing.zoom_meeting_id,
      zoomMeetingUuid: existing.zoom_meeting_uuid,
      isPast: existing.is_past,
    })
    res.json({
      data: result.meeting,
      warnings: result.warnings,
      has_transcript: result.hasTranscript,
      has_ai_summary: result.hasAiSummary,
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to sync meeting from Zoom.')
  }
})

zoomRouter.post('/zoom/meetings/:id/analyze', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT id FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }
    const result = await analyzeMeetingWithExistingAi(req.companyId!, id)
    res.json({ data: result })
  } catch (err) {
    handleZoomError(res, err, 'Failed to analyze meeting.')
  }
})

zoomRouter.get('/zoom/meetings/:id/project-brief', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const brief = await buildMeetingProjectBrief(req.companyId!, id)
    if (!brief) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }
    res.json({ data: brief })
  } catch (err) {
    handleZoomError(res, err, 'Failed to build meeting project brief.')
  }
})

// =========================================================================
// ACTION ITEMS & POST-MEETING APPROVALS
// =========================================================================

zoomRouter.get('/zoom/approvals', async (req: AuthRequest, res: Response) => {
  try {
    const status = String(req.query.status || 'pending').trim()
    const itemType = String(req.query.item_type || '').trim()
    const meetingId = req.query.meeting_id ? parseInt(String(req.query.meeting_id), 10) : null

    const params: any[] = [req.companyId]
    const clauses: string[] = ['ai.company_id = $1']

    if (status && status !== 'all') {
      params.push(status)
      clauses.push(`ai.approval_status = $${params.length}`)
    }
    if (itemType && itemType !== 'all') {
      params.push(itemType)
      clauses.push(`ai.item_type = $${params.length}`)
    }
    if (meetingId && Number.isFinite(meetingId)) {
      params.push(meetingId)
      clauses.push(`ai.meeting_id = $${params.length}`)
    }

    const rows = await pool.query(
      `SELECT ai.*,
              m.topic AS meeting_topic, m.start_time AS meeting_start_time,
              m.customer_id AS meeting_customer_id, m.project_id AS meeting_project_id,
              m.colab_project_slug AS meeting_colab_project_slug,
              m.colab_project_name AS meeting_colab_project_name,
              m.suggested_links_json AS meeting_suggested_links,
              c.name AS customer_name
       FROM zoom_action_items ai
       JOIN zoom_meetings m ON m.id = ai.meeting_id AND m.company_id = ai.company_id
       LEFT JOIN customers c ON c.id = m.customer_id AND c.company_id = m.company_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY ai.created_at DESC, ai.id DESC
       LIMIT 200`,
      params
    )

    res.json({ data: rows.rows })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load approval queue.')
  }
})

zoomRouter.post('/zoom/meetings/:id/action-items', async (req: AuthRequest, res: Response) => {
  try {
    const meetingId = parseInt(String(req.params.id), 10)
    const meeting = await queryOne<any>(
      'SELECT id FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [meetingId, req.companyId]
    )
    if (!meeting) {
      res.status(404).json({ message: 'Meeting not found.' })
      return
    }
    const b = req.body || {}
    const title = String(b.title || '').trim()
    if (!title) {
      res.status(422).json({ message: 'Action item title is required.' })
      return
    }
    const itemType = ['action_item', 'decision', 'requirement', 'deliverable', 'scope_change'].includes(
      b.item_type
    )
      ? b.item_type
      : 'action_item'
    const priority = ['low', 'medium', 'high'].includes(b.priority) ? b.priority : 'medium'
    const dedupeHash = sha256Hex(`${meetingId}:manual:${Date.now()}:${title}`)

    const created = await queryOne<any>(
      `INSERT INTO zoom_action_items (
         company_id, meeting_id, item_type, source, title, detail,
         assignee_name, assignee_email, due_hint, priority,
         approval_status, dedupe_hash, created_at, updated_at
       ) VALUES ($1,$2,$3,'manual',$4,$5,$6,$7,$8,$9,'pending',$10,NOW(),NOW())
       RETURNING *`,
      [
        req.companyId,
        meetingId,
        itemType,
        title.slice(0, 290),
        b.detail ? String(b.detail).trim() : null,
        b.assignee_name ? String(b.assignee_name).trim() : null,
        b.assignee_email ? String(b.assignee_email).trim() : null,
        b.due_hint ? String(b.due_hint).trim() : null,
        priority,
        dedupeHash,
      ]
    )
    res.status(201).json({ data: created })
  } catch (err) {
    handleZoomError(res, err, 'Failed to add action item.')
  }
})

zoomRouter.patch('/zoom/action-items/:itemId', async (req: AuthRequest, res: Response) => {
  try {
    const itemId = parseInt(String(req.params.itemId), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_action_items WHERE id = $1 AND company_id = $2',
      [itemId, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Action item not found.' })
      return
    }
    const b = req.body || {}
    const updated = await queryOne<any>(
      `UPDATE zoom_action_items
       SET title = COALESCE(NULLIF($1, ''), title),
           detail = COALESCE($2, detail),
           item_type = COALESCE($3, item_type),
           assignee_name = COALESCE($4, assignee_name),
           due_hint = COALESCE($5, due_hint),
           priority = COALESCE($6, priority),
           updated_at = NOW()
       WHERE id = $7 AND company_id = $8
       RETURNING *`,
      [
        b.title !== undefined ? String(b.title).trim().slice(0, 290) : null,
        b.detail !== undefined ? String(b.detail) : null,
        ['action_item', 'decision', 'requirement', 'deliverable', 'scope_change'].includes(b.item_type)
          ? b.item_type
          : null,
        b.assignee_name !== undefined ? String(b.assignee_name).trim() || null : null,
        b.due_hint !== undefined ? String(b.due_hint).trim() || null : null,
        ['low', 'medium', 'high'].includes(b.priority) ? b.priority : null,
        itemId,
        req.companyId,
      ]
    )
    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to update action item.')
  }
})

zoomRouter.post('/zoom/action-items/:itemId/approve', async (req: AuthRequest, res: Response) => {
  try {
    const itemId = parseInt(String(req.params.itemId), 10)
    const b = req.body || {}
    const updated = await approveZoomActionItem(req, req.companyId!, itemId, {
      convertToTask: b.convert_to_task !== false,
      targetColabProjectSlug:
        b.target_colab_project_slug !== undefined ? b.target_colab_project_slug : undefined,
      targetColabSectionId: b.target_colab_section_id ? Number(b.target_colab_section_id) : null,
      sectionName: typeof b.section_name === 'string' ? b.section_name : null,
      targetProjectId: b.target_project_id !== undefined ? b.target_project_id : undefined,
    })
    if (!updated) {
      res.status(404).json({ message: 'Action item not found.' })
      return
    }
    await audit(req, 'zoom.action_item.approved', {
      itemId,
      status: updated.approval_status,
      colabSlug: updated.target_colab_project_slug,
      projectId: updated.target_project_id,
    })
    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to approve action item.')
  }
})

zoomRouter.post('/zoom/action-items/:itemId/reject', async (req: AuthRequest, res: Response) => {
  try {
    const itemId = parseInt(String(req.params.itemId), 10)
    const updated = await queryOne<any>(
      `UPDATE zoom_action_items
       SET approval_status = 'rejected', approved_by = $1, approved_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND company_id = $3
       RETURNING *`,
      [req.user!.id, itemId, req.companyId]
    )
    if (!updated) {
      res.status(404).json({ message: 'Action item not found.' })
      return
    }
    await audit(req, 'zoom.action_item.rejected', { itemId })
    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to reject action item.')
  }
})

zoomRouter.post(
  '/zoom/meetings/:id/action-items/approve-bulk',
  async (req: AuthRequest, res: Response) => {
    try {
      const meetingId = parseInt(String(req.params.id), 10)
      const b = req.body || {}
      const ids: number[] = Array.isArray(b.item_ids)
        ? b.item_ids.map((n: any) => Number(n)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
        : []
      if (ids.length === 0) {
        res.status(422).json({ message: 'Select at least one item to approve.' })
        return
      }

      const validRes = await pool.query<{ id: number }>(
        `SELECT id FROM zoom_action_items
         WHERE company_id = $1 AND meeting_id = $2 AND id = ANY($3::bigint[])`,
        [req.companyId, meetingId, ids]
      )

      const results: any[] = []
      for (const row of validRes.rows) {
        const updated = await approveZoomActionItem(req, req.companyId!, Number(row.id), {
          convertToTask: b.convert_to_task !== false,
          targetColabProjectSlug:
            b.target_colab_project_slug !== undefined ? b.target_colab_project_slug : undefined,
          targetColabSectionId: b.target_colab_section_id ? Number(b.target_colab_section_id) : null,
          sectionName: typeof b.section_name === 'string' ? b.section_name : null,
          targetProjectId: b.target_project_id !== undefined ? b.target_project_id : undefined,
        })
        if (updated) results.push(updated)
      }

      await audit(req, 'zoom.action_item.approved', {
        meetingId,
        count: results.length,
        colabSlug: b.target_colab_project_slug || null,
        projectId: b.target_project_id || null,
      })

      res.json({ data: results, approved_count: results.length })
    } catch (err) {
      handleZoomError(res, err, 'Failed to bulk approve action items.')
    }
  }
)

// =========================================================================
// CHATS (Team Chat Channels, DMs & In-Meeting Chats)
// =========================================================================

zoomRouter.get('/zoom/chats', async (req: AuthRequest, res: Response) => {
  try {
    const kind = String(req.query.kind || 'all').trim()
    const search = String(req.query.search || '').trim()

    const params: any[] = [req.companyId]
    const clauses: string[] = ['ch.company_id = $1']
    if (kind && kind !== 'all') {
      params.push(kind)
      clauses.push(`ch.channel_kind = $${params.length}`)
    }
    if (search) {
      params.push(`%${search}%`)
      clauses.push(
        `(ch.name ILIKE $${params.length} OR ch.last_message_preview ILIKE $${params.length} OR ch.contact_email ILIKE $${params.length})`
      )
    }

    const rows = await pool.query(
      `SELECT ch.*,
              m.topic AS meeting_topic,
              c.name AS customer_name,
              p.name AS project_name,
              (SELECT COUNT(*)::int FROM zoom_chat_messages msg WHERE msg.channel_id = ch.id AND msg.company_id = ch.company_id) AS message_count
       FROM zoom_chat_channels ch
       LEFT JOIN zoom_meetings m ON m.id = ch.meeting_id AND m.company_id = ch.company_id
       LEFT JOIN customers c ON c.id = ch.customer_id AND c.company_id = ch.company_id
       LEFT JOIN projects p ON p.id = ch.project_id AND p.company_id = ch.company_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY COALESCE(ch.last_message_at, ch.updated_at) DESC, ch.id DESC
       LIMIT 100`,
      params
    )

    res.json({ data: rows.rows })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom chats.')
  }
})

zoomRouter.get('/zoom/chats/:channelId/messages', async (req: AuthRequest, res: Response) => {
  try {
    const channelId = parseInt(String(req.params.channelId), 10)
    const channel = await queryOne<any>(
      'SELECT * FROM zoom_chat_channels WHERE id = $1 AND company_id = $2',
      [channelId, req.companyId]
    )
    if (!channel) {
      res.status(404).json({ message: 'Chat channel not found.' })
      return
    }
    const search = String(req.query.search || '').trim()
    const limit = Math.min(300, Math.max(1, parseInt(String(req.query.limit || '150'), 10) || 150))

    const params: any[] = [req.companyId, channelId]
    let where = 'company_id = $1 AND channel_id = $2'
    if (search) {
      params.push(`%${search}%`)
      where += ` AND (message_text ILIKE $${params.length} OR sender_name ILIKE $${params.length})`
    }
    params.push(limit)

    const rows = await pool.query(
      `SELECT * FROM zoom_chat_messages
       WHERE ${where}
       ORDER BY sent_at ASC, id ASC
       LIMIT $${params.length}`,
      params
    )

    res.json({ channel, data: rows.rows })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load chat messages.')
  }
})

zoomRouter.patch('/zoom/chats/:channelId', async (req: AuthRequest, res: Response) => {
  try {
    const channelId = parseInt(String(req.params.channelId), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_chat_channels WHERE id = $1 AND company_id = $2',
      [channelId, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Chat channel not found.' })
      return
    }

    const b = req.body || {}
    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id,
      projectId: b.project_id,
      colabProjectSlug: b.colab_project_slug,
    })

    const updated = await queryOne<any>(
      `UPDATE zoom_chat_channels
       SET customer_id = $1, project_id = $2, colab_project_slug = $3, updated_at = NOW()
       WHERE id = $4 AND company_id = $5
       RETURNING *`,
      [
        links.customerId !== undefined ? links.customerId : existing.customer_id,
        links.projectId !== undefined ? links.projectId : existing.project_id,
        links.colabProjectSlug !== undefined ? links.colabProjectSlug : existing.colab_project_slug,
        channelId,
        req.companyId,
      ]
    )

    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to update chat channel links.')
  }
})

// =========================================================================
// CONTACTS (Internal, External & Participant Contacts + Workx Client Link)
// =========================================================================

zoomRouter.get('/zoom/contacts', async (req: AuthRequest, res: Response) => {
  try {
    const contactType = String(req.query.type || 'all').trim()
    const search = String(req.query.search || '').trim()
    const unlinkedOnly = req.query.unlinked_only === 'true' || req.query.unlinked_only === '1'

    const params: any[] = [req.companyId]
    const clauses: string[] = ['zc.company_id = $1']
    if (contactType && contactType !== 'all') {
      params.push(contactType)
      clauses.push(`zc.contact_type = $${params.length}`)
    }
    if (unlinkedOnly) {
      clauses.push('zc.customer_id IS NULL')
    }
    if (search) {
      params.push(`%${search}%`)
      clauses.push(
        `(zc.display_name ILIKE $${params.length} OR zc.email ILIKE $${params.length} OR zc.company_name ILIKE $${params.length} OR c.name ILIKE $${params.length})`
      )
    }

    const rows = await pool.query(
      `SELECT zc.*,
              CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name, 'email', c.email) ELSE NULL END AS customer,
              CASE WHEN sc.id IS NOT NULL THEN json_build_object('id', sc.id, 'name', sc.name, 'email', sc.email) ELSE NULL END AS suggested_customer
       FROM zoom_contacts zc
       LEFT JOIN customers c ON c.id = zc.customer_id AND c.company_id = zc.company_id
       LEFT JOIN customers sc ON sc.id = zc.suggested_customer_id AND sc.company_id = zc.company_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY zc.customer_id NULLS LAST, zc.display_name ASC
       LIMIT 300`,
      params
    )

    res.json({ data: rows.rows })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom contacts.')
  }
})

zoomRouter.patch('/zoom/contacts/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_contacts WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Contact not found.' })
      return
    }

    const links = await validateCompanyLinks(req.companyId!, {
      customerId: req.body?.customer_id,
    })

    const nextCustomerId = links.customerId !== undefined ? links.customerId : existing.customer_id
    const updated = await queryOne<any>(
      `UPDATE zoom_contacts
       SET customer_id = $1::bigint,
           suggested_customer_id = CASE WHEN $1::bigint IS NOT NULL THEN NULL ELSE suggested_customer_id END,
           suggestion_reason = CASE WHEN $1::bigint IS NOT NULL THEN NULL ELSE suggestion_reason END,
           updated_at = NOW()
       WHERE id = $2 AND company_id = $3
       RETURNING *`,
      [nextCustomerId, id, req.companyId]
    )

    if (nextCustomerId === null) {
      await computeContactSuggestions(req.companyId!).catch(() => {})
    }

    await audit(req, 'zoom.contact.linked', {
      contactId: id,
      customerId: nextCustomerId,
    })

    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to associate Zoom contact.')
  }
})

// =========================================================================
// CANVAS & HUB ITEMS (Docs, Notes, Files, Recordings, Transcripts, Whiteboards, Clips)
// =========================================================================

zoomRouter.get('/zoom/hub/items', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const kind = String(req.query.kind || 'all').trim().toLowerCase()
    const search = String(req.query.search || '').trim()
    const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null
    const projectId = req.query.project_id ? parseInt(String(req.query.project_id), 10) : null
    const colabSlug = String(req.query.colab_project_slug || '').trim()
    const meetingId = req.query.meeting_id ? parseInt(String(req.query.meeting_id), 10) : null
    const parentExternalId = String(req.query.parent_external_id || '').trim()
    const unlinkedOnly = req.query.unlinked_only === 'true' || req.query.unlinked_only === '1'
    const hasContent = req.query.has_content === 'true' || req.query.has_content === '1'
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '24'), 10) || 24))
    const offset = (page - 1) * limit

    const params: any[] = [companyId]
    const clauses: string[] = ['h.company_id = $1']

    if (kind && kind !== 'all') {
      params.push(kind)
      clauses.push(`h.item_kind = $${params.length}`)
    }
    if (customerId && Number.isFinite(customerId)) {
      params.push(customerId)
      clauses.push(`h.customer_id = $${params.length}`)
    }
    if (projectId && Number.isFinite(projectId)) {
      params.push(projectId)
      clauses.push(`h.project_id = $${params.length}`)
    }
    if (colabSlug) {
      params.push(colabSlug)
      clauses.push(`h.colab_project_slug = $${params.length}`)
    }
    if (meetingId && Number.isFinite(meetingId)) {
      params.push(meetingId)
      clauses.push(`h.meeting_id = $${params.length}`)
    }
    if (parentExternalId) {
      params.push(parentExternalId)
      clauses.push(`h.parent_external_id = $${params.length}`)
    }
    if (unlinkedOnly) {
      clauses.push('h.customer_id IS NULL AND h.project_id IS NULL AND h.colab_project_slug IS NULL')
    }
    if (hasContent) {
      clauses.push(`(h.content_text IS NOT NULL AND h.content_text <> '')`)
    }

    let snippetSelect = `NULL::text AS search_snippet`
    if (search) {
      const ftsIdx = params.push(search)
      const likeIdx = params.push(`%${search}%`)
      clauses.push(`(
        to_tsvector(
          'english',
          coalesce(h.title, '') || ' ' || coalesce(h.description, '') || ' ' ||
          coalesce(h.folder_path, '') || ' ' || coalesce(h.user_notes, '') || ' ' ||
          coalesce(h.content_text, '')
        ) @@ websearch_to_tsquery('english', $${ftsIdx})
        OR h.title ILIKE $${likeIdx}
        OR h.description ILIKE $${likeIdx}
        OR h.folder_path ILIKE $${likeIdx}
        OR h.user_notes ILIKE $${likeIdx}
        OR h.content_text ILIKE $${likeIdx}
        OR h.owner_name ILIKE $${likeIdx}
        OR h.owner_email ILIKE $${likeIdx}
      )`)
      snippetSelect = `ts_headline(
        'english',
        COALESCE(NULLIF(h.content_text, ''), NULLIF(h.user_notes, ''), NULLIF(h.description, ''), h.title),
        websearch_to_tsquery('english', $${ftsIdx}),
        'MaxWords=28, MinWords=10, StartSel=[[, StopSel=]]'
      ) AS search_snippet`
    }

    const where = clauses.join(' AND ')
    const [totalRes, kindCountsRes] = await Promise.all([
      queryOne<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM zoom_hub_items h WHERE ${where}`, params),
      pool.query<{ item_kind: string; cnt: number }>(
        `SELECT item_kind, COUNT(*)::int AS cnt FROM zoom_hub_items WHERE company_id = $1 GROUP BY item_kind`,
        [companyId]
      ),
    ])

    const countsByKind: Record<string, number> = {}
    let totalAllKinds = 0
    for (const row of kindCountsRes.rows) {
      countsByKind[row.item_kind] = Number(row.cnt || 0)
      totalAllKinds += Number(row.cnt || 0)
    }

    params.push(limit, offset)
    const rowsRes = await pool.query(
      `SELECT h.id, h.company_id, h.zoom_item_key, h.zoom_external_id, h.source_api,
              h.item_kind, h.sub_type, h.title, h.description,
              h.parent_external_id, h.folder_path,
              h.owner_id, h.owner_name, h.owner_email,
              h.mime_type, h.file_extension, h.file_size,
              h.web_url, h.download_url,
              (h.local_storage_path IS NOT NULL) AS has_local_file,
              h.content_format,
              (h.content_text IS NOT NULL AND h.content_text <> '') AS has_content,
              LEFT(COALESCE(h.content_text, h.description, ''), 260) AS content_preview,
              h.content_synced_at, h.content_error, h.user_notes,
              h.ai_analysis_status, h.ai_analysis_model, h.ai_analyzed_at,
              h.meeting_id, h.chat_channel_id,
              h.customer_id, h.project_id, h.colab_project_slug, h.colab_project_name,
              h.suggested_links_json, h.generated_colab_project_slug, h.synced_to_colab_file_id,
              h.tags_json, h.zoom_created_at, h.zoom_modified_at, h.last_synced_at,
              h.created_at, h.updated_at,
              CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name, 'email', c.email) ELSE NULL END AS customer,
              CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'status', p.status) ELSE NULL END AS project,
              CASE WHEN m.id IS NOT NULL THEN json_build_object('id', m.id, 'topic', m.topic, 'start_time', m.start_time) ELSE NULL END AS meeting,
              ${snippetSelect}
       FROM zoom_hub_items h
       LEFT JOIN customers c ON c.id = h.customer_id AND c.company_id = h.company_id
       LEFT JOIN projects p ON p.id = h.project_id AND p.company_id = h.company_id
       LEFT JOIN zoom_meetings m ON m.id = h.meeting_id AND m.company_id = h.company_id
       WHERE ${where}
       ORDER BY COALESCE(h.zoom_modified_at, h.created_at) DESC, h.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    )

    res.json({
      data: rowsRes.rows,
      meta: {
        total: totalRes?.cnt || 0,
        total_all: totalAllKinds,
        counts_by_kind: countsByKind,
        current_page: page,
        per_page: limit,
        last_page: Math.max(1, Math.ceil((totalRes?.cnt || 0) / limit)),
      },
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom Canvas & Hub items.')
  }
})

zoomRouter.post('/zoom/hub/items/link-bulk', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const itemIds: number[] = Array.isArray(b.item_ids)
      ? b.item_ids.map((n: any) => Number(n)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      : []
    const meetingIds: number[] = Array.isArray(b.meeting_ids)
      ? b.meeting_ids.map((n: any) => Number(n)).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      : []

    if (itemIds.length === 0 && meetingIds.length === 0) {
      res.status(422).json({ message: 'Select at least one Hub item or meeting to link.' })
      return
    }

    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id,
      projectId: b.project_id,
      colabProjectSlug: b.colab_project_slug,
    })

    const markGenerated = Boolean(b.mark_generated && links.colabProjectSlug)
    let updatedHubCount = 0
    let updatedMeetingsCount = 0

    if (itemIds.length > 0) {
      const sets: string[] = ['updated_at = NOW()']
      const vals: any[] = []
      if (links.customerId !== undefined) {
        vals.push(links.customerId)
        sets.push(`customer_id = $${vals.length}`)
      }
      if (links.projectId !== undefined) {
        vals.push(links.projectId)
        sets.push(`project_id = $${vals.length}`)
      }
      if (links.colabProjectSlug !== undefined) {
        vals.push(links.colabProjectSlug)
        sets.push(`colab_project_slug = $${vals.length}`)
        vals.push(links.colabProjectName ?? null)
        sets.push(`colab_project_name = $${vals.length}`)
      }
      if (markGenerated && links.colabProjectSlug) {
        vals.push(links.colabProjectSlug)
        sets.push(`generated_colab_project_slug = $${vals.length}`)
      }
      vals.push(req.companyId, itemIds)
      const r = await pool.query(
        `UPDATE zoom_hub_items SET ${sets.join(', ')}
         WHERE company_id = $${vals.length - 1} AND id = ANY($${vals.length}::bigint[])`,
        vals
      )
      updatedHubCount = r.rowCount || 0
    }

    if (meetingIds.length > 0) {
      const sets: string[] = ['updated_at = NOW()']
      const vals: any[] = []
      if (links.customerId !== undefined) {
        vals.push(links.customerId)
        sets.push(`customer_id = $${vals.length}`)
      }
      if (links.projectId !== undefined) {
        vals.push(links.projectId)
        sets.push(`project_id = $${vals.length}`)
      }
      if (links.colabProjectSlug !== undefined) {
        vals.push(links.colabProjectSlug)
        sets.push(`colab_project_slug = $${vals.length}`)
        vals.push(links.colabProjectName ?? null)
        sets.push(`colab_project_name = $${vals.length}`)
      }
      if (markGenerated && links.colabProjectSlug) {
        vals.push(links.colabProjectSlug)
        sets.push(`generated_colab_project_slug = $${vals.length}`)
      }
      vals.push(req.companyId, meetingIds)
      const r = await pool.query(
        `UPDATE zoom_meetings SET ${sets.join(', ')}
         WHERE company_id = $${vals.length - 1} AND id = ANY($${vals.length}::bigint[])`,
        vals
      )
      updatedMeetingsCount = r.rowCount || 0
    }

    await audit(req, 'zoom.hub_item.linked_bulk', {
      itemIds,
      meetingIds,
      customerId: links.customerId ?? null,
      projectId: links.projectId ?? null,
      colabProjectSlug: links.colabProjectSlug ?? null,
    })

    res.json({
      ok: true,
      updated_hub_items: updatedHubCount,
      updated_meetings: updatedMeetingsCount,
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to bulk-link Zoom items.')
  }
})

zoomRouter.post(
  '/zoom/hub/import',
  maybeMultipartHubFile,
  async (req: AuthRequest, res: Response) => {
    try {
      const b = req.body || {}
      const mode = String(b.mode || (req.file ? 'upload' : b.zoom_url_or_id ? 'zoom_id' : 'note')).trim()

      const links = await validateCompanyLinks(req.companyId!, {
        customerId: b.customer_id === '' ? null : b.customer_id,
        projectId: b.project_id === '' ? null : b.project_id,
        colabProjectSlug: b.colab_project_slug === '' ? null : b.colab_project_slug,
      })

      if (mode === 'zoom_id') {
        const result = await importZoomHubItemByUrlOrId(req.companyId!, req.user!.id, {
          zoomUrlOrId: String(b.zoom_url_or_id || ''),
          itemKind: ['auto', 'canvas', 'note', 'whiteboard', 'clip'].includes(b.item_kind)
            ? b.item_kind
            : 'auto',
          title: b.title || null,
          description: b.description || null,
          userNotes: b.user_notes || null,
          customerId: links.customerId ?? null,
          projectId: links.projectId ?? null,
          colabProjectSlug: links.colabProjectSlug ?? null,
          colabProjectName: links.colabProjectName ?? null,
        })
        await audit(req, 'zoom.hub_item.imported', {
          mode: 'zoom_id',
          hubItemId: result.item?.id,
        })
        if (result.item) {
          result.item.has_local_file = Boolean(result.item.local_storage_path)
          delete result.item.local_storage_path
        }
        res.status(201).json({ data: result.item, warning: result.warning || null })
        return
      }

      const validKinds: ZoomHubItemKind[] = [
        'canvas',
        'note',
        'file',
        'recording',
        'transcript',
        'whiteboard',
        'folder',
      ]
      const itemKind = validKinds.includes(b.item_kind) ? (b.item_kind as ZoomHubItemKind) : undefined

      const created = await createLocalOrUploadedHubItem(req.companyId!, req.user!.id, {
        title: b.title || null,
        itemKind,
        description: b.description || null,
        contentText: b.content_text || null,
        userNotes: b.user_notes || null,
        webUrl: b.web_url || null,
        file: req.file || null,
        customerId: links.customerId ?? null,
        projectId: links.projectId ?? null,
        colabProjectSlug: links.colabProjectSlug ?? null,
        colabProjectName: links.colabProjectName ?? null,
      })
      await audit(req, 'zoom.hub_item.imported', {
        mode: req.file ? 'upload' : 'note',
        hubItemId: created?.id,
      })
      if (created) {
        created.has_local_file = Boolean(created.local_storage_path)
        delete created.local_storage_path
      }
      res.status(201).json({ data: created })
    } catch (err) {
      handleZoomError(res, err, 'Failed to import Zoom Hub item.')
    }
  }
)

zoomRouter.get('/zoom/hub/items/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }
    const item = await queryOne<any>(
      `SELECT h.*,
              (h.local_storage_path IS NOT NULL) AS has_local_file,
              (h.content_text IS NOT NULL AND h.content_text <> '') AS has_content,
              CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name, 'email', c.email) ELSE NULL END AS customer,
              CASE WHEN p.id IS NOT NULL THEN json_build_object('id', p.id, 'name', p.name, 'status', p.status) ELSE NULL END AS project,
              CASE WHEN m.id IS NOT NULL THEN json_build_object('id', m.id, 'topic', m.topic, 'start_time', m.start_time) ELSE NULL END AS meeting
       FROM zoom_hub_items h
       LEFT JOIN customers c ON c.id = h.customer_id AND c.company_id = h.company_id
       LEFT JOIN projects p ON p.id = h.project_id AND p.company_id = h.company_id
       LEFT JOIN zoom_meetings m ON m.id = h.meeting_id AND m.company_id = h.company_id
       WHERE h.id = $1 AND h.company_id = $2`,
      [id, req.companyId]
    )
    if (!item) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }
    // Never leak internal server storage path
    delete item.local_storage_path
    res.json({ data: item })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load Zoom Hub item.')
  }
})

zoomRouter.patch('/zoom/hub/items/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }

    const b = req.body || {}
    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id,
      projectId: b.project_id,
      colabProjectSlug: b.colab_project_slug,
    })

    const nextCustomerId = links.customerId !== undefined ? links.customerId : existing.customer_id
    const nextProjectId = links.projectId !== undefined ? links.projectId : existing.project_id
    const nextColabSlug =
      links.colabProjectSlug !== undefined ? links.colabProjectSlug : existing.colab_project_slug
    const nextColabName =
      links.colabProjectSlug !== undefined
        ? links.colabProjectName ?? null
        : b.colab_project_name !== undefined
        ? b.colab_project_name
        : existing.colab_project_name
    const nextTitle =
      b.title !== undefined && String(b.title).trim()
        ? String(b.title).trim().slice(0, 490)
        : existing.title
    const nextDesc = b.description !== undefined ? String(b.description || '') : existing.description
    const nextNotes = b.user_notes !== undefined ? String(b.user_notes || '') : existing.user_notes
    const nextContent =
      b.content_text !== undefined && existing.source_api === 'manual_import'
        ? String(b.content_text || '')
        : existing.content_text
    const nextGeneratedSlug =
      b.generated_colab_project_slug !== undefined
        ? b.generated_colab_project_slug
          ? String(b.generated_colab_project_slug).trim()
          : null
        : existing.generated_colab_project_slug

    const updated = await queryOne<any>(
      `UPDATE zoom_hub_items
       SET title = $1,
           description = $2,
           user_notes = $3,
           content_text = $4,
           customer_id = $5,
           project_id = $6,
           colab_project_slug = $7,
           colab_project_name = $8,
           generated_colab_project_slug = $9,
           updated_at = NOW()
       WHERE id = $10 AND company_id = $11
       RETURNING *`,
      [
        nextTitle,
        nextDesc,
        nextNotes,
        nextContent,
        nextCustomerId,
        nextProjectId,
        nextColabSlug,
        nextColabName,
        nextGeneratedSlug,
        id,
        req.companyId,
      ]
    )

    await computeHubItemSuggestions(req.companyId!, id).catch(() => {})
    await audit(req, 'zoom.hub_item.linked', {
      hubItemId: id,
      customerId: nextCustomerId,
      projectId: nextProjectId,
      colabProjectSlug: nextColabSlug,
    })

    if (updated) delete updated.local_storage_path
    res.json({ data: updated })
  } catch (err) {
    handleZoomError(res, err, 'Failed to update Zoom Hub item.')
  }
})

zoomRouter.delete('/zoom/hub/items/:id', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const deleted = await queryOne<any>(
      'DELETE FROM zoom_hub_items WHERE id = $1 AND company_id = $2 RETURNING id, local_storage_path',
      [id, req.companyId]
    )
    if (!deleted) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }
    deleteLocalHubFileIfPresent(req.companyId!, deleted.local_storage_path)
    await audit(req, 'zoom.hub_item.deleted', { hubItemId: id })
    res.json({ ok: true })
  } catch (err) {
    handleZoomError(res, err, 'Failed to delete Zoom Hub item.')
  }
})

zoomRouter.post('/zoom/hub/items/:id/fetch-content', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const result = await refreshSingleHubItemContent(req.companyId!, id)
    if (!result.item) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }
    delete result.item.local_storage_path
    res.json({ data: result.item, warning: result.warning || null })
  } catch (err) {
    handleZoomError(res, err, 'Failed to refresh Hub item content from Zoom.')
  }
})

zoomRouter.post('/zoom/hub/items/:id/analyze', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT id FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Zoom Hub item not found.' })
      return
    }
    const result = await analyzeHubItemWithExistingAi(req.companyId!, id)
    res.json({ data: result })
  } catch (err) {
    handleZoomError(res, err, 'Failed to analyze Hub item with AI.')
  }
})

zoomRouter.post('/zoom/hub/items/:id/push-to-colab', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const b = req.body || {}
    const colabSlug = String(b.colab_project_slug || '').trim()
    if (!colabSlug) {
      res.status(422).json({ message: 'Select a target Colab project.' })
      return
    }
    const mode = b.mode === 'upload' || b.mode === 'link' ? b.mode : 'auto'
    const out = await pushHubItemToColabFiles(req, req.companyId!, id, colabSlug, {
      category: typeof b.category === 'string' ? b.category : undefined,
      mode,
    })
    await audit(req, 'zoom.hub_item.pushed_to_colab', {
      hubItemId: id,
      colabSlug,
      colabFileId: out.file?.id || null,
    })
    if (out.item) delete out.item.local_storage_path
    res.json({ data: out.item, file: out.file })
  } catch (err) {
    handleZoomError(res, err, 'Failed to push Hub item to Colab project files.')
  }
})

zoomRouter.get('/zoom/hub/items/:id/download', async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const dl = await downloadHubItemBinary(req.companyId!, id)
    res.setHeader('Content-Type', dl.mimeType)
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${dl.filename.replace(/"/g, '')}"`
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(dl.buffer)
  } catch (err) {
    handleZoomError(res, err, 'Failed to download Zoom Hub item.')
  }
})

// =========================================================================
// MULTI-SOURCE AI PROJECT BUILDER & PROJECT-LEVEL ZOOM CONTEXT
// =========================================================================

zoomRouter.post('/zoom/ai/project-brief', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const hubItemIds: number[] = Array.isArray(b.hub_item_ids)
      ? b.hub_item_ids.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      : []
    const meetingIds: number[] = Array.isArray(b.meeting_ids)
      ? b.meeting_ids.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0)
      : []

    if (hubItemIds.length === 0 && meetingIds.length === 0) {
      res.status(422).json({ message: 'Select at least one Zoom Hub item or meeting.' })
      return
    }

    const brief = await buildMultiSourceProjectBrief(req.companyId!, {
      hubItemIds,
      meetingIds,
      includeBinaryAttachment: b.include_binary_attachment !== false,
    })
    res.json({ data: brief })
  } catch (err) {
    handleZoomError(res, err, 'Failed to compile multi-source AI project brief.')
  }
})

zoomRouter.post('/zoom/ai/create-local-project', async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    const links = await validateCompanyLinks(req.companyId!, {
      customerId: b.customer_id === '' ? null : b.customer_id,
    })

    const proj = await createLocalProjectFromZoomBrief(req.companyId!, req.user!.id, {
      name: String(b.name || ''),
      customerId: links.customerId ?? null,
      description: b.description || null,
      scope: b.scope || null,
      deliverables: b.deliverables || null,
      timeline: b.timeline || null,
      terms: b.terms || null,
      status: b.status || 'ACTIVE',
      sections: Array.isArray(b.sections) ? b.sections : undefined,
      hubItemIds: Array.isArray(b.hub_item_ids) ? b.hub_item_ids : undefined,
      meetingIds: Array.isArray(b.meeting_ids) ? b.meeting_ids : undefined,
    })

    await audit(req, 'zoom.ai.local_project_created', {
      projectId: proj?.id,
      hubItemCount: Array.isArray(b.hub_item_ids) ? b.hub_item_ids.length : 0,
      meetingCount: Array.isArray(b.meeting_ids) ? b.meeting_ids.length : 0,
    })

    res.status(201).json({ data: proj })
  } catch (err) {
    handleZoomError(res, err, 'Failed to create local project from Zoom brief.')
  }
})

zoomRouter.get('/zoom/project-context', async (req: AuthRequest, res: Response) => {
  try {
    const companyId = req.companyId!
    const colabSlug = String(req.query.colab_project_slug || '').trim()
    const projectId = req.query.project_id ? parseInt(String(req.query.project_id), 10) : null

    if (!colabSlug && (!projectId || !Number.isFinite(projectId))) {
      res.status(422).json({ message: 'Provide colab_project_slug or project_id.' })
      return
    }

    const meetingWhere = colabSlug
      ? 'm.company_id = $1 AND m.colab_project_slug = $2'
      : 'm.company_id = $1 AND m.project_id = $2'
    const hubWhere = colabSlug
      ? 'h.company_id = $1 AND h.colab_project_slug = $2'
      : 'h.company_id = $1 AND h.project_id = $2'
    const targetVal = colabSlug || projectId

    const [meetingsRes, hubRes] = await Promise.all([
      pool.query(
        `SELECT m.id, m.topic, m.status, m.is_past, m.start_time, m.duration_minutes,
                m.participant_count, m.has_recording, m.recording_share_url,
                m.has_transcript, m.has_ai_summary, m.ai_summary_overview,
                m.customer_id, m.project_id, m.colab_project_slug, m.colab_project_name,
                (SELECT COUNT(*)::int FROM zoom_action_items ai WHERE ai.meeting_id = m.id AND ai.approval_status = 'pending') AS pending_action_items_count
         FROM zoom_meetings m
         WHERE ${meetingWhere}
         ORDER BY COALESCE(m.start_time, m.created_at) DESC
         LIMIT 50`,
        [companyId, targetVal]
      ),
      pool.query(
        `SELECT h.id, h.zoom_item_key, h.zoom_external_id, h.source_api,
                h.item_kind, h.sub_type, h.title, h.description, h.folder_path,
                h.owner_name, h.owner_email, h.file_extension, h.file_size,
                h.web_url, h.download_url,
                (h.local_storage_path IS NOT NULL) AS has_local_file,
                (h.content_text IS NOT NULL AND h.content_text <> '') AS has_content,
                LEFT(COALESCE(h.content_text, h.description, ''), 220) AS content_preview,
                h.user_notes, h.ai_analysis_status, h.meeting_id,
                h.customer_id, h.project_id, h.colab_project_slug, h.colab_project_name,
                h.synced_to_colab_file_id, h.zoom_modified_at, h.created_at
         FROM zoom_hub_items h
         WHERE ${hubWhere}
         ORDER BY COALESCE(h.zoom_modified_at, h.created_at) DESC, h.id DESC
         LIMIT 100`,
        [companyId, targetVal]
      ),
    ])

    res.json({
      data: {
        meetings: meetingsRes.rows,
        hub_items: hubRes.rows,
      },
    })
  } catch (err) {
    handleZoomError(res, err, 'Failed to load linked Zoom project context.')
  }
})
