import { getCompanyColabConfig,colabFetchJson } from '../services/colab'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { Router, Request, Response, NextFunction } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { env } from '../config/env'
import { randomHash } from '../utils/crypto'

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

const uploadAttachment = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_BYTES },
})

function maybeMultipartAttachment(req: Request, res: Response, next: NextFunction) {
  if (req.is('multipart/form-data')) {
    uploadAttachment.single('file')(req, res, next)
    return
  }
  next()
}

export type AttachmentDocType = 'invoice' | 'estimate'

function getDocTypeFromPath(req: Request): AttachmentDocType | null {
  if (req.path.startsWith('/invoices/')) return 'invoice'
  if (req.path.startsWith('/estimates/')) return 'estimate'
  return null
}

async function verifyDocumentOwnership(
  docType: AttachmentDocType,
  docId: number,
  companyId: number
): Promise<boolean> {
  const table = docType === 'invoice' ? 'invoices' : 'estimates'
  const row = await queryOne(`SELECT id FROM ${table} WHERE id = $1 AND company_id = $2`, [
    docId,
    companyId,
  ])
  return Boolean(row)
}

export function serializeAttachment(row: any) {
  return {
    ...row,
    downloadUrl: `/attachments/${row.unique_hash}?company=${row.company_id}`,
  }
}

export async function getDocumentAttachments(
  companyId: number,
  docType: AttachmentDocType,
  docId: number
) {
  const res = await pool.query(
    `SELECT * FROM document_attachments
     WHERE company_id = $1 AND document_type = $2 AND document_id = $3
     ORDER BY id ASC`,
    [companyId, docType, docId]
  )
  return res.rows.map(serializeAttachment)
}

export async function copyDocumentAttachments(
  companyId: number,
  fromType: AttachmentDocType,
  fromId: number,
  toType: AttachmentDocType,
  toId: number,
  userId?: number | null
) {
  const rows = await pool.query(
    `SELECT * FROM document_attachments WHERE company_id = $1 AND document_type = $2 AND document_id = $3 ORDER BY id ASC`,
    [companyId, fromType, fromId]
  )
  for (const r of rows.rows) {
    await pool.query(
      `INSERT INTO document_attachments (
        company_id, document_type, document_id, source, title, file_name, mime_type,
        size_bytes, storage_path, colab_project_slug, colab_file_id, colab_source_type,
        external_url, unique_hash, created_by, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())`,
      [
        companyId,
        toType,
        toId,
        r.source,
        r.title,
        r.file_name,
        r.mime_type,
        r.size_bytes,
        r.storage_path,
        r.colab_project_slug,
        r.colab_file_id,
        r.colab_source_type,
        r.external_url,
        randomHash(24),
        userId ?? r.created_by ?? null,
      ]
    )
  }
}

async function cleanupOrphanedAttachmentFile(storagePath: string | null | undefined) {
  if (!storagePath) return
  const ref = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM document_attachments WHERE storage_path = $1`,
    [storagePath]
  )
  if ((ref?.cnt || 0) === 0) {
    const abs = path.resolve(env.storageDir, 'uploads', 'attachments', storagePath)
    const root = path.resolve(env.storageDir, 'uploads', 'attachments')
    if (abs.startsWith(root + path.sep) && fs.existsSync(abs)) {
      try {
        fs.unlinkSync(abs)
      } catch {}
    }
  }
}

export async function deleteDocumentAttachments(
  companyId: number,
  docType: AttachmentDocType,
  docIds: number[]
) {
  if (!docIds.length) return
  const deleted = await pool.query<{ storage_path: string | null }>(
    `DELETE FROM document_attachments
     WHERE company_id = $1 AND document_type = $2 AND document_id = ANY($3::int[])
     RETURNING storage_path`,
    [companyId, docType, docIds]
  )
  for (const row of deleted.rows) {
    await cleanupOrphanedAttachmentFile(row.storage_path)
  }
}

export const attachmentsRouter = Router()

attachmentsRouter.get(
  ['/invoices/:id/attachments', '/estimates/:id/attachments'],
  async (req: AuthRequest, res: Response) => {
    const docType = getDocTypeFromPath(req)
    const docId = parseInt(String(req.params.id), 10)
    if (!docType || !Number.isFinite(docId)) {
      res.status(400).json({ message: 'Invalid document reference.' })
      return
    }
    const owns = await verifyDocumentOwnership(docType, docId, req.companyId!)
    if (!owns) {
      res.status(404).json({ message: 'Document not found.' })
      return
    }
    const items = await getDocumentAttachments(req.companyId!, docType, docId)
    res.json({ data: items })
  }
)

attachmentsRouter.post(
  ['/invoices/:id/attachments', '/estimates/:id/attachments'],
  maybeMultipartAttachment,
  async (req: AuthRequest, res: Response) => {
    try {
      const docType = getDocTypeFromPath(req)
      const docId = parseInt(String(req.params.id), 10)
      const companyId = req.companyId!
      if (!docType || !Number.isFinite(docId)) {
        res.status(400).json({ message: 'Invalid document reference.' })
        return
      }
      const owns = await verifyDocumentOwnership(docType, docId, companyId)
      if (!owns) {
        res.status(404).json({ message: 'Document not found.' })
        return
      }

      if (req.file) {
        const uniqueHash = randomHash(24)
        const safeName =
          path
            .basename(req.file.originalname || 'attachment')
            .replace(/[^a-zA-Z0-9._ -]/g, '_')
            .slice(0, 120) || 'attachment'
        const relDir = String(companyId)
        const relPath = path.join(relDir, `${uniqueHash}-${safeName}`)
        const absDir = path.join(env.storageDir, 'uploads', 'attachments', relDir)
        fs.mkdirSync(absDir, { recursive: true })
        fs.writeFileSync(path.join(env.storageDir, 'uploads', 'attachments', relPath), req.file.buffer)

        const title = String(req.body?.title || '').trim().slice(0, 255) || safeName
        const row = await queryOne<any>(
          `INSERT INTO document_attachments (
            company_id, document_type, document_id, source, title, file_name, mime_type,
            size_bytes, storage_path, unique_hash, created_by, created_at
          ) VALUES ($1,$2,$3,'upload',$4,$5,$6,$7,$8,$9,$10,NOW()) RETURNING *`,
          [
            companyId,
            docType,
            docId,
            title,
            safeName,
            req.file.mimetype || 'application/octet-stream',
            req.file.size,
            relPath,
            uniqueHash,
            req.user!.id,
          ]
        )
        res.status(201).json({ data: serializeAttachment(row) })
        return
      }

      const b = req.body || {}
      if (b.source === 'colab') {
        const slug = String(b.colab_project_slug || '').trim().slice(0, 160)
        const colabFileId = parseInt(String(b.colab_file_id || ''), 10)
        const title = String(b.title || '').trim().slice(0, 255)
        if (!slug || !Number.isFinite(colabFileId) || !title) {
          res.status(422).json({
            message: 'colab_project_slug, colab_file_id, and title are required.',
          })
          return
        }

        if (req.user!.role==='billing' || req.apiKey || !/^[a-z0-9-]+$/.test(slug)) return res.sendStatus(403)
        const config=await getCompanyColabConfig(companyId)
        if (!config) return res.sendStatus(412)
        const {file}=await colabFetchJson(config,`/projects/${slug}/files/${colabFileId}`,{headers:{'X-Shared-File':'1'}})
        if (!file?.shared) return res.sendStatus(403)
        const existing = await queryOne<any>(
          `SELECT * FROM document_attachments
           WHERE company_id = $1 AND document_type = $2 AND document_id = $3
             AND source = 'colab' AND colab_project_slug = $4 AND colab_file_id = $5`,
          [companyId, docType, docId, slug, colabFileId]
        )
        if (existing) {
          res.status(200).json({ data: serializeAttachment(existing) })
          return
        }

        const row = await queryOne<any>(
          `INSERT INTO document_attachments (
            company_id, document_type, document_id, source, title, file_name, mime_type,
            size_bytes, colab_project_slug, colab_file_id, colab_source_type, external_url,
            unique_hash, created_by, created_at
          ) VALUES ($1,$2,$3,'colab',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW()) RETURNING *`,
          [
            companyId,
            docType,
            docId,
            title,
            b.file_name ? String(b.file_name).slice(0, 255) : null,
            b.mime_type ? String(b.mime_type).slice(0, 255) : null,
            Number(b.size_bytes || 0),
            slug,
            colabFileId,
            file.sourceType,
            file.externalUrl || null,
            randomHash(24),
            req.user!.id,
          ]
        )
        res.status(201).json({ data: serializeAttachment(row) })
        return
      }

      res.status(400).json({ message: 'Provide a multipart file upload or source="colab" payload.' })
    } catch (err: any) {
      console.error('[Attachments] Create error:', err)
      res.status(500).json({ message: err?.message || 'Failed to attach file.' })
    }
  }
)

attachmentsRouter.delete(
  ['/invoices/:id/attachments/:attId', '/estimates/:id/attachments/:attId'],
  async (req: AuthRequest, res: Response) => {
    const docType = getDocTypeFromPath(req)
    const docId = parseInt(String(req.params.id), 10)
    const attId = parseInt(String(req.params.attId), 10)
    if (!docType || !Number.isFinite(docId) || !Number.isFinite(attId)) {
      res.status(400).json({ message: 'Invalid attachment reference.' })
      return
    }
    const deleted = await queryOne<{ storage_path: string | null }>(
      `DELETE FROM document_attachments
       WHERE id = $1 AND company_id = $2 AND document_type = $3 AND document_id = $4
       RETURNING storage_path`,
      [attId, req.companyId!, docType, docId]
    )
    if (!deleted) {
      res.status(404).json({ message: 'Attachment not found.' })
      return
    }
    await cleanupOrphanedAttachmentFile(deleted.storage_path)
    res.json({ success: true })
  }
)
