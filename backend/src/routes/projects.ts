import { isAssistantKey } from '../middleware/assistantScopes'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { env } from '../config/env'
import { randomHash } from '../utils/crypto'
import { dispatchWebhookEvent } from '../services/webhooks'

const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true)
    } else {
      cb(new Error('Only PDF files are allowed (max 10MB).'))
    }
  },
})

export const projectsRouter = Router()

projectsRouter.get('/projects', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const search = String(req.query.search || '').trim()
  const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null

  const params: any[] = [companyId]
  let where = 'p.company_id = $1'
  if (customerId) {
    params.push(customerId)
    where += ` AND p.customer_id = $${params.length}`
  }
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (p.name ILIKE $${params.length} OR c.name ILIKE $${params.length})`
  }

  const rows = await pool.query(
    `SELECT p.*,
            json_build_object('id', c.id, 'name', c.name) AS customer,
            (SELECT m.file_name FROM media m WHERE m.model_type LIKE '%Project' AND m.model_id = p.id AND m.collection_name = 'project_details' ORDER BY m.id DESC LIMIT 1) AS uploaded_pdf_name
     FROM projects p
     LEFT JOIN customers c ON c.id = p.customer_id
     WHERE ${where}
     ORDER BY p.id DESC`,
    params
  )

  if (req.user!.role==='billing') return res.json({data:rows.rows.map(({id,name,customer_id})=>({id,name,customer_id}))})
  res.json({
    data: rows.rows.map((r) => ({
      ...r,
      projectPdfUrl: `/projects/pdf/${r.unique_hash}`,
    })),
  })
})

projectsRouter.get('/projects/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const proj = await queryOne<any>(
    `SELECT p.*,
            json_build_object('id', c.id, 'name', c.name) AS customer,
            (SELECT m.file_name FROM media m WHERE m.model_type LIKE '%Project' AND m.model_id = p.id AND m.collection_name = 'project_details' ORDER BY m.id DESC LIMIT 1) AS uploaded_pdf_name
     FROM projects p
     LEFT JOIN customers c ON c.id = p.customer_id
     WHERE p.id = $1 AND p.company_id = $2`,
    [id, req.companyId]
  )
  if (!proj) {
    res.status(404).json({ message: 'Project not found' })
    return
  }
  res.json({
    data: { ...proj, projectPdfUrl: `/projects/pdf/${proj.unique_hash}` },
  })
})

async function saveProjectPdfMedia(projectId: number, file: Express.Multer.File) {
  await pool.query(
    `DELETE FROM media WHERE model_type LIKE '%Project' AND model_id = $1 AND collection_name = 'project_details'`,
    [projectId]
  )
  const ins = await queryOne<{ id: number }>(
    `INSERT INTO media (model_type, model_id, collection_name, name, file_name, mime_type, disk, size, created_at, updated_at)
     VALUES ('Crater\\Models\\Project', $1, 'project_details', $2, $3, 'application/pdf', 'public', $4, NOW(), NOW())
     RETURNING id`,
    [projectId, path.parse(file.originalname).name, file.originalname, file.size]
  )
  if (ins) {
    const dir = path.join(env.storageDir, 'uploads', String(ins.id))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, file.originalname), file.buffer)
  }
}

projectsRouter.post('/projects', uploadPdf.single('pdf'), async (req: AuthRequest, res: Response) => {
  try {
    const b = req.body || {}
    if (isAssistantKey(req) && ['telemetry_enabled','capture_proofs_enabled','repository_identifier'].some(k=>Object.hasOwn(b,k))) return res.sendStatus(403)
    if (b.customer_id && !await queryOne('SELECT 1 FROM customers WHERE company_id=$1 AND id=$2',[req.companyId,b.customer_id])) return res.sendStatus(422)
    if (!b.name) {
      res.status(422).json({ message: 'Project name is required.' })
      return
    }
    const hasDetails = Boolean(
      b.description || b.scope || b.deliverables || b.timeline || b.terms || req.file
    )
    if (!hasDetails) {
      res.status(422).json({
        message: 'Provide at least one structured detail field or upload a PDF.',
      })
      return
    }

    const proj = await queryOne<any>(
      `INSERT INTO projects (
        name, description, scope, deliverables, timeline, terms, status,
        telemetry_enabled, capture_proofs_enabled, repository_identifier, hourly_rate,
        unique_hash, customer_id, company_id, creator_id, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),NOW()) RETURNING *`,
      [
        b.name,
        b.description || null,
        b.scope || null,
        b.deliverables || null,
        b.timeline || null,
        b.terms || null,
        b.status || 'DRAFT',
        b.telemetry_enabled === true || b.telemetry_enabled === 'true' || b.telemetry_enabled === '1',
        b.capture_proofs_enabled === true || b.capture_proofs_enabled === 'true' || b.capture_proofs_enabled === '1',
        b.repository_identifier || null,
        b.hourly_rate ? Number(b.hourly_rate) : null,
        randomHash(20),
        b.customer_id ? Number(b.customer_id) : null,
        req.companyId,
        req.user!.id,
      ]
    )

    if (req.file && proj) {
      await saveProjectPdfMedia(proj.id, req.file)
    }

    dispatchWebhookEvent(req.companyId!, 'project.created', proj)
    res.status(201).json({ data: { ...proj, projectPdfUrl: `/projects/pdf/${proj.unique_hash}` } })
  } catch (err: any) {
    console.error('[Projects] Create error:', err)
    res.status(422).json({ message: err?.message || 'Failed to create project.' })
  }
})

projectsRouter.put('/projects/:id', uploadPdf.single('pdf'), async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(String(req.params.id), 10)
    const existing = await queryOne<any>(
      'SELECT * FROM projects WHERE id = $1 AND company_id = $2',
      [id, req.companyId]
    )
    if (!existing) {
      res.status(404).json({ message: 'Project not found' })
      return
    }
    const b = req.body || {}
    if (isAssistantKey(req) && ['telemetry_enabled','capture_proofs_enabled','repository_identifier'].some(k=>Object.hasOwn(b,k))) return res.sendStatus(403)
    if (b.customer_id && !await queryOne('SELECT 1 FROM customers WHERE company_id=$1 AND id=$2',[req.companyId,b.customer_id])) return res.sendStatus(422)
    const updated = await queryOne<any>(
      `UPDATE projects SET
        name=$1, description=$2, scope=$3, deliverables=$4, timeline=$5, terms=$6, status=$7,
        telemetry_enabled=$8, capture_proofs_enabled=$9, repository_identifier=$10, hourly_rate=$11,
        customer_id=$12, updated_at=NOW()
       WHERE id=$13 AND company_id=$14 RETURNING *`,
      [
        b.name ?? existing.name,
        b.description !== undefined ? b.description : existing.description,
        b.scope !== undefined ? b.scope : existing.scope,
        b.deliverables !== undefined ? b.deliverables : existing.deliverables,
        b.timeline !== undefined ? b.timeline : existing.timeline,
        b.terms !== undefined ? b.terms : existing.terms,
        b.status ?? existing.status,
        b.telemetry_enabled !== undefined
          ? b.telemetry_enabled === true || b.telemetry_enabled === 'true' || b.telemetry_enabled === '1'
          : existing.telemetry_enabled,
        b.capture_proofs_enabled !== undefined
          ? b.capture_proofs_enabled === true || b.capture_proofs_enabled === 'true' || b.capture_proofs_enabled === '1'
          : existing.capture_proofs_enabled,
        b.repository_identifier !== undefined ? b.repository_identifier : existing.repository_identifier,
        b.hourly_rate !== undefined ? (b.hourly_rate ? Number(b.hourly_rate) : null) : existing.hourly_rate,
        b.customer_id !== undefined ? (b.customer_id ? Number(b.customer_id) : null) : existing.customer_id,
        id,
        req.companyId,
      ]
    )

    if (req.file) {
      await saveProjectPdfMedia(id, req.file)
    }

    res.json({ data: { ...updated, projectPdfUrl: `/projects/pdf/${updated.unique_hash}` } })
  } catch (err: any) {
    res.status(422).json({ message: err?.message || 'Failed to update project.' })
  }
})

projectsRouter.delete('/projects/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  // Deleting a project preserves linked estimates/invoices and clears their project_id
  await pool.query('UPDATE estimates SET project_id = NULL WHERE project_id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  await pool.query('UPDATE invoices SET project_id = NULL WHERE project_id = $1 AND company_id = $2', [
    id,
    req.companyId,
  ])
  await pool.query('DELETE FROM projects WHERE id = $1 AND company_id = $2', [id, req.companyId])
  res.json({ success: true })
})
