import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { Router, Response } from 'express'
import { pool, queryOne, withTransaction } from '../db/pool'
import { AuthRequest, authAdminOrApiKey, authTelemetryNode } from '../middleware/auth'
import { env } from '../config/env'
import { decryptBuffer, encryptBuffer, randomToken, sha256Hex } from '../utils/crypto'

const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain']
    if (allowed.includes(file.mimetype)) cb(null, true)
    else cb(new Error('Unsupported proof file type.'))
  },
})

export const telemetryRouter = Router()

// ---------------- AGENT ROUTES (Bearer Node Token) ----------------

telemetryRouter.get('/telemetry/projects/active', authTelemetryNode, async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT id, name, status, repository_identifier, capture_proofs_enabled
     FROM projects WHERE company_id = $1 AND telemetry_enabled = TRUE ORDER BY id DESC`,
    [req.telemetryNode!.company_id]
  )
  res.json({ projects: rows.rows })
})

telemetryRouter.post('/telemetry/heartbeat', authTelemetryNode, async (req: AuthRequest, res: Response) => {
  const node = req.telemetryNode!
  const events = req.body?.events
  if (!Array.isArray(events) || events.length === 0 || events.length > 100) {
    res.status(422).json({ message: 'events must be an array of 1..100 items.' })
    return
  }

  const results: any[] = []
  for (const ev of events) {
    if (!ev.event_id || !ev.project_id || !ev.started_at || !ev.ended_at) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'missing_fields' })
      continue
    }

    const project = await queryOne<any>(
      'SELECT * FROM projects WHERE id = $1 AND company_id = $2 AND telemetry_enabled = TRUE',
      [ev.project_id, node.company_id]
    )
    if (!project) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'project_unavailable' })
      continue
    }

    const dup = await queryOne(
      'SELECT id FROM project_telemetry_logs WHERE telemetry_node_id = $1 AND event_uuid = $2',
      [node.id, String(ev.event_id)]
    )
    if (dup) {
      results.push({ event_id: ev.event_id, status: 'duplicate' })
      continue
    }

    const start = new Date(ev.started_at)
    const end = new Date(ev.ended_at)
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'invalid_timestamps' })
      continue
    }

    const duration = Math.round((end.getTime() - start.getTime()) / 1000)
    if (duration < 1 || duration > 21600) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'invalid_duration' })
      continue
    }

    if (end.getTime() > Date.now() + 300 * 1000) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'clock_ahead' })
      continue
    }

    const overlap = await queryOne(
      `SELECT id FROM project_telemetry_logs
       WHERE telemetry_node_id = $1 AND project_id = $2 AND start_time < $3 AND end_time > $4`,
      [node.id, project.id, end.toISOString(), start.toISOString()]
    )
    if (overlap) {
      results.push({ event_id: ev.event_id, status: 'rejected', reason: 'overlapping_activity' })
      continue
    }

    const allowedMeta: Record<string, any> = {}
    if (ev.metadata && typeof ev.metadata === 'object') {
      for (const key of ['activity_kind', 'editor', 'agent_version']) {
        if (ev.metadata[key] !== undefined) allowedMeta[key] = ev.metadata[key]
      }
    }

    const title =
      String(ev.commit_message || ev.workspace_label || 'Captured activity')
        .trim()
        .slice(0, 255) || 'Captured activity'

    const sessionId = await withTransaction(async (client) => {
      const logIns = await client.query<{ id: number }>(
        `INSERT INTO project_telemetry_logs (
          company_id, project_id, telemetry_node_id, event_uuid, event_type,
          start_time, end_time, duration_seconds, repository_identifier, branch_name,
          commit_hash, commit_message, workspace_label, metadata_json, received_at, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,NOW(),NOW(),NOW()) RETURNING id`,
        [
          node.company_id,
          project.id,
          node.id,
          String(ev.event_id),
          ev.event_type || 'activity',
          start.toISOString(),
          end.toISOString(),
          duration,
          ev.repository_identifier || null,
          ev.branch || null,
          ev.commit_hash || null,
          ev.commit_message || null,
          ev.workspace_label || null,
          Object.keys(allowedMeta).length > 0 ? JSON.stringify(allowedMeta) : null,
        ]
      )
      const sessIns = await client.query<{ id: number }>(
        `INSERT INTO project_work_sessions (
          company_id, project_id, telemetry_node_id, telemetry_log_id,
          start_time, end_time, duration_seconds, title, commit_hash,
          review_status, client_visible, billable, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING',FALSE,TRUE,NOW(),NOW()) RETURNING id`,
        [
          node.company_id,
          project.id,
          node.id,
          logIns.rows[0].id,
          start.toISOString(),
          end.toISOString(),
          duration,
          title,
          ev.commit_hash || null,
        ]
      )
      return sessIns.rows[0].id
    })

    results.push({ event_id: ev.event_id, status: 'accepted', session_id: sessionId })
  }

  await pool.query(
    'UPDATE telemetry_nodes SET last_seen_at = NOW(), last_ip = $1, agent_version = COALESCE($2, agent_version), updated_at = NOW() WHERE id = $3',
    [req.ip, req.headers['x-telemetry-agent-version'] || null, node.id]
  )

  res.status(202).json({
    accepted: results.filter((r) => r.status === 'accepted').length,
    duplicates: results.filter((r) => r.status === 'duplicate').length,
    rejected: results.filter((r) => r.status === 'rejected').length,
    results,
  })
})

telemetryRouter.post(
  '/projects/:project/proof',
  authTelemetryNode,
  proofUpload.single('file'),
  async (req: AuthRequest, res: Response) => {
    const node = req.telemetryNode!
    const projectId = parseInt(String(req.params.project), 10)
    const project = await queryOne<any>(
      'SELECT * FROM projects WHERE id = $1 AND company_id = $2',
      [projectId, node.company_id]
    )
    if (!project || !project.telemetry_enabled || !project.capture_proofs_enabled) {
      res.status(403).json({ message: 'Proof capture is not enabled for this project.' })
      return
    }
    if (!req.file) {
      res.status(422).json({ message: 'Proof file is required.' })
      return
    }

    const publicId = crypto.randomUUID()
    const fileHash = sha256Hex(req.file.buffer)
    const encryptedBuf = encryptBuffer(req.file.buffer)
    const proofsDir = path.join(env.storageDir, 'proofs', String(project.company_id), String(project.id))
    fs.mkdirSync(proofsDir, { recursive: true })
    const storagePath = path.join(String(project.company_id), String(project.id), `${publicId}.enc`)
    fs.writeFileSync(path.join(env.storageDir, 'proofs', storagePath), encryptedBuf)

    const ins = await queryOne(
      `INSERT INTO project_proof_artifacts (
        public_id, company_id, project_id, telemetry_node_id, telemetry_log_id,
        kind, disk, storage_path, original_name, mime_type, size_bytes, file_hash,
        encrypted, review_status, client_visible, captured_at, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,'local',$7,$8,$9,$10,$11,TRUE,'PENDING',FALSE,$12,NOW(),NOW()) RETURNING *`,
      [
        publicId,
        project.company_id,
        project.id,
        node.id,
        req.body?.telemetry_log_id ? Number(req.body.telemetry_log_id) : null,
        req.body?.kind || 'screenshot',
        storagePath,
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        fileHash,
        req.body?.captured_at || new Date().toISOString(),
      ]
    )

    res.status(201).json({ artifact: ins })
  }
)

// ---------------- ADMIN ROUTES ----------------

telemetryRouter.get('/telemetry/nodes', authAdminOrApiKey, async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    `SELECT id, public_id, company_id, name, platform, agent_version, last_ip, last_seen_at, revoked_at, created_at,
            (revoked_at IS NULL) AS is_active
     FROM telemetry_nodes WHERE company_id = $1 ORDER BY created_at DESC`,
    [req.companyId]
  )
  res.json({ nodes: rows.rows })
})

telemetryRouter.post('/telemetry/nodes', authAdminOrApiKey, async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.name) {
    res.status(422).json({ message: 'Node name is required.' })
    return
  }
  const plainToken = `ctn_${randomToken(24)}`
  const tokenHash = sha256Hex(plainToken)
  const publicId = crypto.randomUUID()

  const node = await queryOne<any>(
    `INSERT INTO telemetry_nodes (
      public_id, company_id, created_by, token_hash, name, platform, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())
    RETURNING id, public_id, company_id, name, platform, created_at`,
    [publicId, req.companyId, req.user!.id, tokenHash, b.name, b.platform || 'linux']
  )

  res.status(201).json({ node: { ...node, is_active: true }, token: plainToken })
})

telemetryRouter.delete('/telemetry/nodes/:node', authAdminOrApiKey, async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.node), 10)
  await pool.query(
    'UPDATE telemetry_nodes SET revoked_at = NOW(), updated_at = NOW() WHERE id = $1 AND company_id = $2',
    [id, req.companyId]
  )
  res.json({ success: true })
})

telemetryRouter.get('/projects/:project/telemetry/report', authAdminOrApiKey, async (req: AuthRequest, res: Response) => {
  const projectId = parseInt(String(req.params.project), 10)
  const project = await queryOne<any>(
    `SELECT p.*, c.name AS customer_name FROM projects p
     LEFT JOIN customers c ON c.id = p.customer_id
     WHERE p.id = $1 AND p.company_id = $2`,
    [projectId, req.companyId]
  )
  if (!project) {
    res.status(404).json({ message: 'Project not found' })
    return
  }

  const toDate = req.query.to ? new Date(String(req.query.to)) : new Date()
  let fromDate = req.query.from ? new Date(String(req.query.from)) : new Date(toDate.getTime() - 13 * 86400000)
  if (toDate.getTime() - fromDate.getTime() > 62 * 86400000) {
    fromDate = new Date(toDate.getTime() - 62 * 86400000)
  }

  const fromIso = fromDate.toISOString()
  const toIso = new Date(toDate.getTime() + 86399000).toISOString()

  const [sessionsRes, artifactsRes, nodesRes] = await Promise.all([
    pool.query<any>(
      `SELECT s.*, n.name AS node_name, n.platform AS node_platform
       FROM project_work_sessions s
       LEFT JOIN telemetry_nodes n ON n.id = s.telemetry_node_id
       WHERE s.project_id = $1 AND s.start_time BETWEEN $2 AND $3
       ORDER BY s.start_time DESC LIMIT 250`,
      [projectId, fromIso, toIso]
    ),
    pool.query<any>(
      `SELECT a.*, n.name AS node_name
       FROM project_proof_artifacts a
       LEFT JOIN telemetry_nodes n ON n.id = a.telemetry_node_id
       WHERE a.project_id = $1 AND a.created_at BETWEEN $2 AND $3
       ORDER BY a.captured_at DESC LIMIT 100`,
      [projectId, fromIso, toIso]
    ),
    pool.query<any>(
      `SELECT id, public_id, name, platform, agent_version, last_seen_at, revoked_at,
              (revoked_at IS NULL) AS is_active
       FROM telemetry_nodes WHERE company_id = $1 ORDER BY created_at DESC`,
      [req.companyId]
    ),
  ])

  const sessions = sessionsRes.rows.map((s) => ({
    ...s,
    node: s.node_name,
    view_url: undefined,
  }))
  const artifacts = artifactsRes.rows.map((a) => ({
    ...a,
    node: a.node_name,
    view_url: `/api/v1/telemetry/artifacts/${a.public_id}`,
  }))

  const approved = sessions.filter((s) => s.review_status === 'APPROVED')
  const clientSessions = approved.filter((s) => s.client_visible)
  const clientArtifacts = artifacts.filter((a) => a.review_status === 'APPROVED' && a.client_visible)

  const nodeDistMap: Record<string, number> = {}
  for (const s of approved) {
    const key = s.node || 'Unknown node'
    nodeDistMap[key] = (nodeDistMap[key] || 0) + Number(s.duration_seconds || 0)
  }

  const dailyMap: Record<string, number> = {}
  for (const s of approved) {
    const d = new Date(s.start_time).toISOString().slice(0, 10)
    dailyMap[d] = (dailyMap[d] || 0) + Number(s.duration_seconds || 0)
  }
  const dailyDistribution: Array<{ date: string; seconds: number }> = []
  const cursor = new Date(fromDate)
  cursor.setUTCHours(0, 0, 0, 0)
  while (cursor <= toDate && dailyDistribution.length < 62) {
    const dStr = cursor.toISOString().slice(0, 10)
    dailyDistribution.push({ date: dStr, seconds: dailyMap[dStr] || 0 })
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  const buildFocus = (list: any[]) => ({
    completed: list.slice(0, 20).map((s) => ({
      title: s.title,
      summary: s.summary,
      date: new Date(s.start_time).toISOString().slice(0, 10),
    })),
    next: Array.from(new Set(list.map((s) => s.next_step).filter(Boolean))),
    blocked: Array.from(new Set(list.map((s) => s.blockers).filter(Boolean))),
  })

  res.json({
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      telemetry_enabled: Boolean(project.telemetry_enabled),
      capture_proofs_enabled: Boolean(project.capture_proofs_enabled),
      repository_identifier: project.repository_identifier,
      hourly_rate: project.hourly_rate,
      customer: project.customer_name,
    },
    range: {
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
    },
    metrics: {
      approved_seconds: approved.reduce((sum, s) => sum + Number(s.duration_seconds || 0), 0),
      pending_count: sessions.filter((s) => s.review_status === 'PENDING').length,
      approved_count: approved.length,
      client_visible_seconds: clientSessions.reduce((sum, s) => sum + Number(s.duration_seconds || 0), 0),
      proof_count: artifacts.length,
      proofs_pending_count: artifacts.filter((a) => a.review_status === 'PENDING').length,
      active_nodes: nodesRes.rows.filter(
        (n) => !n.revoked_at && n.last_seen_at && Date.now() - new Date(n.last_seen_at).getTime() < 600000
      ).length,
    },
    node_distribution: Object.entries(nodeDistMap).map(([name, seconds]) => ({ name, seconds })),
    daily_distribution: dailyDistribution,
    focus: buildFocus(approved),
    sessions,
    artifacts,
    nodes: nodesRes.rows,
    client_preview: {
      approved_seconds: clientSessions.reduce((sum, s) => sum + Number(s.duration_seconds || 0), 0),
      sessions: clientSessions,
      artifacts: clientArtifacts,
      focus: buildFocus(clientSessions),
    },
  })
})

telemetryRouter.patch(
  '/projects/:project/telemetry/sessions/:session',
  authAdminOrApiKey,
  async (req: AuthRequest, res: Response) => {
    const projectId = parseInt(String(req.params.project), 10)
    const sessionId = parseInt(String(req.params.session), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM project_work_sessions WHERE id = $1 AND project_id = $2 AND company_id = $3',
      [sessionId, projectId, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Work session not found' })
      return
    }

    const b = req.body || {}
    const nextStatus = b.review_status || existing.review_status
    // Privacy guardrail: only APPROVED sessions may be client_visible
    if (b.client_visible === true && nextStatus !== 'APPROVED') {
      res.status(422).json({
        message: 'Only APPROVED work sessions can be marked client visible.',
      })
      return
    }
    const clientVisible =
      nextStatus === 'REJECTED' || nextStatus === 'PENDING'
        ? false
        : b.client_visible !== undefined
        ? Boolean(b.client_visible)
        : existing.client_visible

    const updated = await queryOne(
      `UPDATE project_work_sessions SET
        title=$1, summary=$2, next_step=$3, blockers=$4, review_status=$5,
        client_visible=$6, billable=$7,
        approved_by = CASE WHEN $5 = 'APPROVED' THEN $8 ELSE approved_by END,
        approved_at = CASE WHEN $5 = 'APPROVED' THEN COALESCE(approved_at, NOW()) ELSE NULL END,
        updated_at = NOW()
       WHERE id=$9 RETURNING *`,
      [
        b.title ?? existing.title,
        b.summary !== undefined ? b.summary : existing.summary,
        b.next_step !== undefined ? b.next_step : existing.next_step,
        b.blockers !== undefined ? b.blockers : existing.blockers,
        nextStatus,
        clientVisible,
        b.billable !== undefined ? Boolean(b.billable) : existing.billable,
        req.user!.id,
        sessionId,
      ]
    )
    res.json({ session: updated })
  }
)

telemetryRouter.patch(
  '/projects/:project/telemetry/artifacts/:artifact',
  authAdminOrApiKey,
  async (req: AuthRequest, res: Response) => {
    const projectId = parseInt(String(req.params.project), 10)
    const artifactId = parseInt(String(req.params.artifact), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM project_proof_artifacts WHERE id = $1 AND project_id = $2 AND company_id = $3',
      [artifactId, projectId, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Artifact not found' })
      return
    }
    const b = req.body || {}
    const nextStatus = b.review_status || existing.review_status
    if (b.client_visible === true && nextStatus !== 'APPROVED') {
      res.status(422).json({ message: 'Only APPROVED artifacts can be client visible.' })
      return
    }
    const clientVisible =
      nextStatus === 'REJECTED' || nextStatus === 'PENDING'
        ? false
        : b.client_visible !== undefined
        ? Boolean(b.client_visible)
        : existing.client_visible

    const updated = await queryOne(
      'UPDATE project_proof_artifacts SET review_status=$1, client_visible=$2, updated_at=NOW() WHERE id=$3 RETURNING *',
      [nextStatus, clientVisible, artifactId]
    )
    res.json({ artifact: updated })
  }
)

telemetryRouter.get(
  '/telemetry/artifacts/:artifactPublicId',
  authAdminOrApiKey,
  async (req: AuthRequest, res: Response) => {
    const artifact = await queryOne<any>(
      'SELECT * FROM project_proof_artifacts WHERE public_id = $1 AND company_id = $2',
      [req.params.artifactPublicId, req.companyId]
    )
    if (!artifact) {
      res.status(404).send('Not found')
      return
    }
    const fullPath = path.join(env.storageDir, 'proofs', artifact.storage_path)
    if (!fs.existsSync(fullPath)) {
      res.status(404).send('File missing')
      return
    }
    const raw = fs.readFileSync(fullPath)
    const content = artifact.encrypted ? decryptBuffer(raw) : raw
    res.setHeader('Content-Type', artifact.mime_type)
    res.setHeader('Content-Disposition', `inline; filename="${artifact.original_name}"`)
    res.send(content)
  }
)
