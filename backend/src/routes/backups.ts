import fs from 'fs'
import path from 'path'
import { Router, Response } from 'express'
import { AuthRequest } from '../middleware/auth'
import { audit } from '../services/credentials'
import {
  BackupError,
  deleteR2Backup,
  downloadR2Backup,
  getBackupConfigRow,
  getLocalBackupDir,
  getPublicBackupConfig,
  listBackupRuns,
  listLocalBackups,
  listR2Backups,
  runBackup,
  sanitizeErrorMessage,
  saveBackupConfig,
  testR2Connection,
} from '../services/backups'

export const backupsRouter = Router()

function handleBackupError(res: Response, err: unknown, fallbackStatus = 500) {
  if (err instanceof BackupError) {
    res.status(err.status).json({ message: err.publicMessage })
    return
  }
  res.status(fallbackStatus).json({ message: sanitizeErrorMessage(err) })
}

backupsRouter.get('/backups/config', async (_req: AuthRequest, res: Response) => {
  try {
    const config = await getPublicBackupConfig()
    res.json({ data: config })
  } catch (err) {
    handleBackupError(res, err)
  }
})

backupsRouter.put('/backups/config', async (req: AuthRequest, res: Response) => {
  try {
    const config = await saveBackupConfig(req.body || {})
    await audit(req, 'backup.config.updated', {
      storage_type: config.storage_type,
      frequency: config.frequency,
      cron_expression: config.cron_expression,
      timezone: config.timezone,
      retention_count: config.retention_count,
      keep_local_copy: config.keep_local_copy,
      has_r2_credentials: config.has_r2_credentials,
    })
    res.json({ data: config })
  } catch (err) {
    handleBackupError(res, err, 422)
  }
})

backupsRouter.post('/backups/test-r2', async (req: AuthRequest, res: Response) => {
  try {
    const result = await testR2Connection(req.body || {})
    res.json(result)
  } catch (err) {
    handleBackupError(res, err, 422)
  }
})

backupsRouter.get('/backups', async (_req: AuthRequest, res: Response) => {
  try {
    const localFiles = listLocalBackups()
    const [r2Result, runs] = await Promise.all([listR2Backups(), listBackupRuns(25)])
    res.json({
      data: localFiles,
      r2: r2Result.files,
      r2_configured: r2Result.configured,
      r2_bucket: r2Result.bucket,
      r2_error: r2Result.error,
      runs,
    })
  } catch (err) {
    handleBackupError(res, err)
  }
})

backupsRouter.post('/backups', async (req: AuthRequest, res: Response) => {
  try {
    const override = req.body?.storage_type
    if (override !== undefined && override !== 'local' && override !== 'r2') {
      res.status(422).json({ message: 'Storage type must be local or r2.' })
      return
    }
    const result = await runBackup('manual', override)
    if (result) {
      await audit(req, 'backup.created', {
        filename: result.filename,
        storage_type: result.storage_type,
        size: result.size,
        r2_bucket: result.r2_bucket,
        r2_key: result.r2_key,
      })
    }
    res.status(201).json({ data: result })
  } catch (err) {
    handleBackupError(res, err)
  }
})

backupsRouter.get('/download-backup', async (req: AuthRequest, res: Response) => {
  const source = String(req.query.source || 'local').toLowerCase()
  if (source === 'r2') {
    try {
      const cfg = await getBackupConfigRow()
      const rawKey = req.query.key
        ? String(req.query.key)
        : req.query.file_name
        ? `${cfg.r2_prefix ? `${cfg.r2_prefix}/` : ''}${path.basename(String(req.query.file_name))}`
        : ''
      const downloaded = await downloadR2Backup(rawKey)
      res.setHeader('Content-Type', 'application/sql; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${downloaded.filename}"`)
      if (downloaded.contentLength) {
        res.setHeader('Content-Length', String(downloaded.contentLength))
      }
      const body = downloaded.body
      if (typeof body?.pipe === 'function') {
        body.on('error', (streamErr: unknown) => {
          if (!res.headersSent) handleBackupError(res, streamErr, 502)
          else res.destroy()
        })
        body.pipe(res)
        return
      }
      if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
        res.send(Buffer.from(body))
        return
      }
      if (typeof body?.transformToByteArray === 'function') {
        res.send(Buffer.from(await body.transformToByteArray()))
        return
      }
      res.status(502).json({ message: 'Unsupported backup stream response from R2.' })
      return
    } catch (err) {
      handleBackupError(res, err, 404)
      return
    }
  }

  const name = path.basename(String(req.query.file_name || ''))
  const filePath = path.join(getLocalBackupDir(), name)
  if (!name.endsWith('.sql') || !fs.existsSync(filePath)) {
    res.status(404).send('Backup not found')
    return
  }
  res.download(filePath, name)
})

backupsRouter.delete('/backups/:name', async (req: AuthRequest, res: Response) => {
  const source = String(req.query.source || 'local').toLowerCase()
  if (source === 'r2') {
    try {
      const cfg = await getBackupConfigRow()
      const rawKey = req.query.key
        ? String(req.query.key)
        : `${cfg.r2_prefix ? `${cfg.r2_prefix}/` : ''}${path.basename(String(req.params.name || ''))}`
      await deleteR2Backup(rawKey)
      await audit(req, 'backup.deleted', { source: 'r2', key: rawKey })
      res.json({ success: true })
      return
    } catch (err) {
      handleBackupError(res, err, 422)
      return
    }
  }

  const name = path.basename(String(req.params.name || ''))
  const filePath = path.join(getLocalBackupDir(), name)
  if (name.endsWith('.sql') && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath)
    await audit(req, 'backup.deleted', { source: 'local', filename: name })
  }
  res.json({ success: true })
})
