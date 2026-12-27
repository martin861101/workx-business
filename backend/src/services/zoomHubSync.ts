import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { colabFetchJson, getCompanyColabConfig } from './colab'
import {
  isAllowedZoomDownloadUrl,
  updateZoomCapabilities,
  ZoomApiError,
  zoomDownloadBuffer,
  zoomDownloadText,
  zoomPaginate,
  zoomRequestJson,
} from './zoomClient'
import { parseVttTranscript } from './zoomAnalysis'
import { computeHubItemSuggestions } from './zoomMatcher'

export type ZoomHubItemKind =
  | 'canvas'
  | 'note'
  | 'file'
  | 'recording'
  | 'transcript'
  | 'whiteboard'
  | 'folder'

export type ZoomHubSourceApi =
  | 'zoom_hub'
  | 'zoom_docs'
  | 'zoom_docs_archive'
  | 'zoom_whiteboard'
  | 'zoom_clips'
  | 'zoom_chat_files'
  | 'zoom_recording'
  | 'zoom_meeting_summary'
  | 'zoom_transcript'
  | 'zoom_archive'
  | 'manual_import'

const TEXT_READABLE_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'csv',
  'json',
  'vtt',
  'html',
  'htm',
  'xml',
  'log',
])

const GEMINI_BINARY_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
])

const MAX_TEXT_DOWNLOAD_BYTES = 512 * 1024
const MAX_UPLOAD_BYTES = 16 * 1024 * 1024

function safeIsoDate(raw: unknown): string | null {
  if (!raw) return null
  const d = new Date(String(raw))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getFileExt(nameOrExt: string | null | undefined): string {
  const s = String(nameOrExt || '').trim()
  if (!s) return ''
  if (!s.includes('.') && s.length <= 12) return s.toLowerCase().replace(/^\./, '')
  const ext = path.extname(s).replace(/^\./, '').toLowerCase()
  return ext.slice(0, 24)
}

function guessMimeFromExt(ext: string): string {
  const map: Record<string, string> = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
    csv: 'text/csv',
    json: 'application/json',
    vtt: 'text/vtt',
    html: 'text/html',
    xml: 'application/xml',
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp4: 'video/mp4',
    m4a: 'audio/mp4',
  }
  return map[ext.toLowerCase()] || 'application/octet-stream'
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

export function isGeminiBinaryExtension(ext: string | null | undefined): boolean {
  return GEMINI_BINARY_EXTENSIONS.has(getFileExt(ext))
}

export function isTextReadableExtension(ext: string | null | undefined): boolean {
  return TEXT_READABLE_EXTENSIONS.has(getFileExt(ext))
}

/**
 * Recursively extracts readable text/markdown from Zoom Docs Archive JSON payloads.
 */
export function extractTextFromArchiveJson(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return extractTextFromArchiveJson(JSON.parse(trimmed))
      } catch {
        return trimmed
      }
    }
    return trimmed
  }

  const lines: string[] = []
  let charCount = 0
  const maxChars = 150_000

  function walk(node: any, depth: number) {
    if (!node || depth > 24 || charCount >= maxChars) return
    if (typeof node === 'string') {
      const s = node.trim()
      if (s) {
        lines.push(s)
        charCount += s.length + 1
      }
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1)
      return
    }
    if (typeof node === 'object') {
      if (typeof node.markdown === 'string' && node.markdown.trim()) {
        lines.push(node.markdown.trim())
        charCount += node.markdown.length + 1
        return
      }
      if (typeof node.file_content === 'string' && node.file_content.trim()) {
        lines.push(node.file_content.trim())
        charCount += node.file_content.length + 1
        return
      }
      for (const k of ['title', 'heading', 'text', 'plain_text', 'label', 'summary', 'overview', 'body']) {
        if (typeof node[k] === 'string' && node[k].trim()) {
          const val = node[k].trim()
          lines.push(val)
          charCount += val.length + 1
        }
      }
      if (typeof node.content === 'string' && node.content.trim()) {
        lines.push(node.content.trim())
        charCount += node.content.length + 1
      } else if (node.content && typeof node.content === 'object') {
        walk(node.content, depth + 1)
      }
      for (const k of ['blocks', 'children', 'elements', 'sections', 'items', 'nodes', 'paragraphs', 'rows', 'cells', 'document', 'data']) {
        if (node[k]) walk(node[k], depth + 1)
      }
    }
  }

  walk(raw, 0)
  return lines.join('\n').trim().slice(0, maxChars)
}

export interface UpsertZoomHubItemInput {
  zoomItemKey: string
  zoomExternalId: string
  sourceApi: ZoomHubSourceApi
  itemKind: ZoomHubItemKind
  subType?: string | null
  title?: string | null
  description?: string | null
  parentExternalId?: string | null
  folderPath?: string | null
  ownerId?: string | null
  ownerName?: string | null
  ownerEmail?: string | null
  mimeType?: string | null
  fileExtension?: string | null
  fileSize?: number | null
  webUrl?: string | null
  downloadUrl?: string | null
  localStoragePath?: string | null
  contentFormat?: string | null
  contentText?: string | null
  contentSyncedAt?: string | null
  contentError?: string | null
  userNotes?: string | null
  meetingId?: number | null
  chatChannelId?: number | null
  customerId?: number | null
  projectId?: number | null
  colabProjectSlug?: string | null
  colabProjectName?: string | null
  tags?: string[] | null
  rawPayload?: any
  zoomCreatedAt?: string | null
  zoomModifiedAt?: string | null
  createdBy?: number | null
}

export async function upsertZoomHubItem(
  companyId: number,
  input: UpsertZoomHubItemInput
): Promise<any> {
  const title = String(input.title || 'Untitled Item').trim().slice(0, 490) || 'Untitled Item'
  const tagsJson = JSON.stringify(Array.isArray(input.tags) ? input.tags.filter(Boolean).slice(0, 25) : [])
  const hasNewContent = typeof input.contentText === 'string' && input.contentText.length > 0
  const contentSyncedIso = hasNewContent ? input.contentSyncedAt || new Date().toISOString() : safeIsoDate(input.contentSyncedAt)

  return queryOne<any>(
    `INSERT INTO zoom_hub_items (
       company_id, zoom_item_key, zoom_external_id, source_api, item_kind, sub_type,
       title, description, parent_external_id, folder_path,
       owner_id, owner_name, owner_email,
       mime_type, file_extension, file_size,
       web_url, download_url, local_storage_path,
       content_format, content_text, content_synced_at, content_error, user_notes,
       meeting_id, chat_channel_id,
       customer_id, project_id, colab_project_slug, colab_project_name,
       tags_json, raw_payload_json, zoom_created_at, zoom_modified_at,
       last_synced_at, created_by, created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
       $20,$21,$22::timestamptz,$23,$24,$25,$26,$27,$28,$29,$30,
       $31::jsonb,$32::jsonb,$33::timestamptz,$34::timestamptz,NOW(),$35,NOW(),NOW()
     )
     ON CONFLICT (company_id, zoom_item_key) DO UPDATE SET
       zoom_external_id = COALESCE(NULLIF(EXCLUDED.zoom_external_id, ''), zoom_hub_items.zoom_external_id),
       source_api = EXCLUDED.source_api,
       item_kind = EXCLUDED.item_kind,
       sub_type = COALESCE(EXCLUDED.sub_type, zoom_hub_items.sub_type),
       title = COALESCE(NULLIF(EXCLUDED.title, ''), zoom_hub_items.title),
       description = COALESCE(EXCLUDED.description, zoom_hub_items.description),
       parent_external_id = COALESCE(EXCLUDED.parent_external_id, zoom_hub_items.parent_external_id),
       folder_path = COALESCE(EXCLUDED.folder_path, zoom_hub_items.folder_path),
       owner_id = COALESCE(EXCLUDED.owner_id, zoom_hub_items.owner_id),
       owner_name = COALESCE(EXCLUDED.owner_name, zoom_hub_items.owner_name),
       owner_email = COALESCE(EXCLUDED.owner_email, zoom_hub_items.owner_email),
       mime_type = COALESCE(EXCLUDED.mime_type, zoom_hub_items.mime_type),
       file_extension = COALESCE(EXCLUDED.file_extension, zoom_hub_items.file_extension),
       file_size = GREATEST(zoom_hub_items.file_size, COALESCE(EXCLUDED.file_size, 0)),
       web_url = COALESCE(EXCLUDED.web_url, zoom_hub_items.web_url),
       download_url = COALESCE(EXCLUDED.download_url, zoom_hub_items.download_url),
       local_storage_path = COALESCE(EXCLUDED.local_storage_path, zoom_hub_items.local_storage_path),
       content_format = COALESCE(EXCLUDED.content_format, zoom_hub_items.content_format),
       content_text = CASE
         WHEN EXCLUDED.content_text IS NOT NULL AND EXCLUDED.content_text <> '' THEN EXCLUDED.content_text
         ELSE zoom_hub_items.content_text
       END,
       content_synced_at = COALESCE(EXCLUDED.content_synced_at, zoom_hub_items.content_synced_at),
       content_error = CASE
         WHEN EXCLUDED.content_text IS NOT NULL AND EXCLUDED.content_text <> '' THEN NULL
         ELSE COALESCE(EXCLUDED.content_error, zoom_hub_items.content_error)
       END,
       user_notes = COALESCE(zoom_hub_items.user_notes, EXCLUDED.user_notes),
       meeting_id = COALESCE(EXCLUDED.meeting_id, zoom_hub_items.meeting_id),
       chat_channel_id = COALESCE(EXCLUDED.chat_channel_id, zoom_hub_items.chat_channel_id),
       customer_id = COALESCE(zoom_hub_items.customer_id, EXCLUDED.customer_id),
       project_id = COALESCE(zoom_hub_items.project_id, EXCLUDED.project_id),
       colab_project_slug = COALESCE(zoom_hub_items.colab_project_slug, EXCLUDED.colab_project_slug),
       colab_project_name = COALESCE(zoom_hub_items.colab_project_name, EXCLUDED.colab_project_name),
       tags_json = CASE
         WHEN jsonb_array_length(EXCLUDED.tags_json) > 0 THEN EXCLUDED.tags_json
         ELSE zoom_hub_items.tags_json
       END,
       raw_payload_json = COALESCE(EXCLUDED.raw_payload_json, zoom_hub_items.raw_payload_json),
       zoom_created_at = COALESCE(EXCLUDED.zoom_created_at, zoom_hub_items.zoom_created_at),
       zoom_modified_at = COALESCE(EXCLUDED.zoom_modified_at, zoom_hub_items.zoom_modified_at),
       last_synced_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      companyId,
      input.zoomItemKey.slice(0, 250),
      String(input.zoomExternalId || '').slice(0, 250),
      input.sourceApi,
      input.itemKind,
      input.subType || null,
      title,
      input.description ?? null,
      input.parentExternalId ?? null,
      input.folderPath ? String(input.folderPath).slice(0, 490) : null,
      input.ownerId || null,
      input.ownerName || null,
      input.ownerEmail ? String(input.ownerEmail).trim().toLowerCase() : null,
      input.mimeType || null,
      input.fileExtension ? getFileExt(input.fileExtension) : null,
      Math.max(0, Number(input.fileSize || 0)),
      input.webUrl || null,
      input.downloadUrl || null,
      input.localStoragePath || null,
      input.contentFormat || null,
      input.contentText ?? null,
      contentSyncedIso,
      input.contentError ?? null,
      input.userNotes ?? null,
      input.meetingId ?? null,
      input.chatChannelId ?? null,
      input.customerId ?? null,
      input.projectId ?? null,
      input.colabProjectSlug ?? null,
      input.colabProjectName ?? null,
      tagsJson,
      input.rawPayload ? JSON.stringify(input.rawPayload) : null,
      safeIsoDate(input.zoomCreatedAt),
      safeIsoDate(input.zoomModifiedAt),
      input.createdBy ?? null,
    ]
  )
}

function classifyZoomDocsFileType(rawType: string | null | undefined, fileName?: string | null): {
  itemKind: ZoomHubItemKind
  subType: string
} {
  const t = String(rawType || '').trim().toLowerCase()
  if (t === 'folder' || t === 'shared_folder' || t === 'directory') {
    return { itemKind: 'folder', subType: t || 'folder' }
  }
  if (t.includes('note')) {
    return { itemKind: 'note', subType: t || 'my_notes' }
  }
  if (
    ['doc', 'docs', 'paper_doc', 'paper', 'spreadsheet', 'sheet', 'presentation', 'slides', 'data_table', 'canvas'].includes(t)
  ) {
    return { itemKind: 'canvas', subType: t }
  }
  if (t === 'whiteboard') {
    return { itemKind: 'whiteboard', subType: 'whiteboard' }
  }
  if (t === 'clip' || t === 'video') {
    return { itemKind: 'recording', subType: t }
  }
  const ext = getFileExt(fileName)
  if (ext && ['pdf', 'docx', 'doc', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'zip', 'csv', 'txt', 'md'].includes(ext)) {
    return { itemKind: 'file', subType: ext }
  }
  return { itemKind: 'canvas', subType: t || 'doc' }
}

/**
 * Fetches Zoom Canvas / Hub document content (Markdown or CSV) using Hub API first,
 * with fallback to /docs/files/{fileId}/content and async /docs/exports.
 */
export async function fetchCanvasOrHubContent(
  companyId: number,
  fileId: string,
  subType?: string | null
): Promise<{ content: string; format: 'markdown' | 'csv'; fileName?: string | null }> {
  const cleanId = String(fileId || '').trim()
  if (!cleanId) {
    throw new ZoomApiError(400, 'Missing Zoom file ID.')
  }
  const st = String(subType || '').toLowerCase()
  const format: 'markdown' | 'csv' = st === 'spreadsheet' || st === 'sheet' || st === 'data_table' ? 'csv' : 'markdown'
  const encodedId = encodeURIComponent(cleanId)

  // 1. Primary: Zoom Hub Content Export API (`GET /v2/hub/files/{fileId}/content?format=...`)
  let lastError: any = null
  try {
    const res = await zoomRequestJson<any>(companyId, `/hub/files/${encodedId}/content`, {
      query: { format },
      maxRetries: 1,
      timeoutMs: 15000,
    })
    const content = String(res?.file_content ?? res?.content ?? '').trim()
    await updateZoomCapabilities(companyId, { hub_content: { available: true } })
    return { content, format, fileName: res?.file_name || null }
  } catch (err: any) {
    lastError = err
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        hub_content: { available: false, reason: err.publicMessage },
      })
    }
  }

  // 2. Fallback 1: Direct Canvas/Docs content endpoint (`GET /v2/docs/files/{fileId}/content`)
  try {
    const res = await zoomRequestJson<any>(companyId, `/docs/files/${encodedId}/content`, {
      query: { format },
      maxRetries: 1,
      timeoutMs: 15000,
    })
    const content = String(res?.file_content ?? res?.content ?? '').trim()
    await updateZoomCapabilities(companyId, { hub_content: { available: true } })
    return { content, format, fileName: res?.file_name || null }
  } catch (err: any) {
    lastError = err
  }

  // 3. Fallback 2: Async Zoom Docs export (`POST /v2/docs/exports` -> poll status -> download)
  try {
    const created = await zoomRequestJson<any>(companyId, '/docs/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: cleanId, format }),
      maxRetries: 1,
      timeoutMs: 15000,
    })
    const exportId = String(created?.export_id || created?.exportId || created?.id || '').trim()
    if (exportId) {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) await sleep(1200)
        const statusRes = await zoomRequestJson<any>(
          companyId,
          `/docs/exports/${encodeURIComponent(exportId)}/status`,
          { maxRetries: 1, timeoutMs: 12000 }
        )
        const stStr = String(statusRes?.status || '').toLowerCase()
        const dlUrl = String(statusRes?.download_url || statusRes?.downloadUrl || '').trim()
        if (dlUrl) {
          const text = await zoomDownloadText(companyId, dlUrl)
          await updateZoomCapabilities(companyId, { hub_content: { available: true } })
          return { content: text.trim(), format, fileName: statusRes?.file_name || null }
        }
        if (['failed', 'error', 'cancelled'].includes(stStr)) {
          throw new ZoomApiError(502, statusRes?.message || 'Zoom Canvas export failed.')
        }
      }
    }
  } catch (err: any) {
    lastError = err
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        hub_content: { available: false, reason: err.publicMessage },
      })
    }
  }

  if (lastError instanceof ZoomApiError) throw lastError
  throw new ZoomApiError(502, lastError?.message || 'Unable to fetch Zoom Canvas/Hub file content.')
}

// =========================================================================
// Source 1: Zoom Hub Shared Folders, Canvas/Docs Tree & Docs Archives
// =========================================================================

export async function syncZoomCanvasAndSharedFolders(companyId: number): Promise<{
  count: number
  contentSynced: number
  warnings: string[]
  touchedIds: number[]
}> {
  const warnings: string[] = []
  const touchedIds: number[] = []
  let count = 0
  let contentSynced = 0
  let anyCanvasAvailable = false
  let scopeReason: string | null = null

  const queue: Array<{ parentId: string; folderPath: string; depth: number }> = [
    { parentId: 'root', folderPath: 'My Canvas & Docs', depth: 0 },
  ]
  const visitedParents = new Set<string>()

  // 1A. Shared Folders (`GET /v2/hub/shared_folders`)
  try {
    const sharedFolders = await zoomPaginate<any>(
      companyId,
      '/hub/shared_folders',
      'shared_folders',
      { page_size: 50 },
      5
    )
    anyCanvasAvailable = true
    for (const sf of sharedFolders) {
      const sfId = String(sf?.shared_folder_id || sf?.id || '').trim()
      if (!sfId) continue
      const sfName = String(sf?.shared_folder_name || sf?.name || 'Shared Folder').trim()
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `hub_shared_folder:${sfId}`,
        zoomExternalId: sfId,
        sourceApi: 'zoom_hub',
        itemKind: 'folder',
        subType: 'shared_folder',
        title: sfName,
        folderPath: 'Zoom Hub / Shared Folders',
        webUrl: sf?.shared_folder_link || sf?.link || null,
        rawPayload: sf,
        zoomCreatedAt: sf?.created_time || sf?.created_at || null,
        zoomModifiedAt: sf?.modified_time || sf?.updated_at || null,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
      queue.push({ parentId: sfId, folderPath: `Shared / ${sfName}`, depth: 0 })
    }
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      scopeReason = err.publicMessage
    } else if (!(err instanceof ZoomApiError && err.isNotFound)) {
      warnings.push(`Zoom Hub shared folders: ${err?.publicMessage || err?.message}`)
    }
  }

  // 1B. Bounded BFS over `GET /v2/docs/files/{parentId}/children`
  let discoveredCount = 0
  const maxItems = 200
  const maxDepth = 4
  const maxContentFetches = 25
  let contentFetchesAttempted = 0

  while (queue.length > 0 && discoveredCount < maxItems) {
    const node = queue.shift()!
    if (visitedParents.has(node.parentId) || node.depth > maxDepth) continue
    visitedParents.add(node.parentId)

    let children: any[] = []
    try {
      let nextPageToken = ''
      for (let page = 0; page < 5; page++) {
        const res = await zoomRequestJson<any>(
          companyId,
          `/docs/files/${encodeURIComponent(node.parentId)}/children`,
          {
            query: {
              page_size: 50,
              ...(nextPageToken ? { next_page_token: nextPageToken } : {}),
            },
            maxRetries: 1,
            timeoutMs: 15000,
          }
        )
        anyCanvasAvailable = true
        const batch = Array.isArray(res?.files)
          ? res.files
          : Array.isArray(res?.children)
          ? res.children
          : Array.isArray(res?.items)
          ? res.items
          : []
        children.push(...batch)
        nextPageToken = String(res?.next_page_token || '').trim()
        if (!nextPageToken || batch.length === 0) break
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
        scopeReason = scopeReason || err.publicMessage
        if (node.parentId === 'root') break
        continue
      }
      if (!(err instanceof ZoomApiError && err.isNotFound)) {
        warnings.push(`Zoom Canvas (${node.folderPath}): ${err?.publicMessage || err?.message}`)
      }
      continue
    }

    for (const child of children) {
      if (discoveredCount >= maxItems) break
      const fileId = String(child?.file_id || child?.id || '').trim()
      if (!fileId) continue
      discoveredCount++

      const fileName = String(child?.file_name || child?.name || child?.title || 'Untitled Canvas Doc').trim()
      const { itemKind, subType } = classifyZoomDocsFileType(child?.file_type || child?.type, fileName)
      const zoomMod = safeIsoDate(child?.modified_time || child?.updated_at || child?.last_modified_time)
      const zoomCreated = safeIsoDate(child?.created_time || child?.created_at)

      const itemKey =
        itemKind === 'note'
          ? `zoom_note:${fileId}`
          : itemKind === 'folder'
          ? `canvas_folder:${fileId}`
          : `canvas:${fileId}`

      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: itemKey,
        zoomExternalId: fileId,
        sourceApi: 'zoom_docs',
        itemKind,
        subType,
        title: fileName,
        parentExternalId: node.parentId === 'root' ? null : node.parentId,
        folderPath: node.folderPath,
        ownerId: child?.owner_id || child?.creator_id || null,
        ownerName: child?.owner_name || child?.creator_name || null,
        ownerEmail: child?.owner_email || null,
        fileExtension: itemKind === 'file' ? getFileExt(fileName) : subType === 'spreadsheet' || subType === 'data_table' ? 'csv' : 'md',
        fileSize: Number(child?.file_size || 0),
        webUrl: child?.file_url || child?.file_link || child?.url || child?.share_url || null,
        downloadUrl: child?.download_url || null,
        rawPayload: child,
        zoomCreatedAt: zoomCreated,
        zoomModifiedAt: zoomMod,
      })

      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }

      if (itemKind === 'folder' && node.depth < maxDepth) {
        queue.push({
          parentId: fileId,
          folderPath: `${node.folderPath} / ${fileName}`,
          depth: node.depth + 1,
        })
      } else if (
        saved &&
        (itemKind === 'canvas' || itemKind === 'note') &&
        contentFetchesAttempted < maxContentFetches
      ) {
        const needsFetch =
          !saved.content_text ||
          !saved.content_synced_at ||
          (zoomMod && new Date(zoomMod).getTime() > new Date(saved.content_synced_at).getTime())
        if (needsFetch) {
          contentFetchesAttempted++
          try {
            const exported = await fetchCanvasOrHubContent(companyId, fileId, subType)
            if (exported.content) {
              await pool.query(
                `UPDATE zoom_hub_items
                 SET content_text = $1,
                     content_format = $2,
                     content_synced_at = NOW(),
                     content_error = NULL,
                     title = COALESCE(NULLIF($3, ''), title),
                     updated_at = NOW()
                 WHERE id = $4 AND company_id = $5`,
                [exported.content, exported.format, exported.fileName || null, saved.id, companyId]
              )
              contentSynced++
            }
          } catch (contentErr: any) {
            const msg =
              contentErr instanceof ZoomApiError
                ? contentErr.publicMessage
                : String(contentErr?.message || 'Unable to export content')
            await pool
              .query(
                `UPDATE zoom_hub_items SET content_error = $1, updated_at = NOW() WHERE id = $2 AND company_id = $3`,
                [msg.slice(0, 400), saved.id, companyId]
              )
              .catch(() => {})
            if (contentErr instanceof ZoomApiError && contentErr.isScopeOrPlanError) {
              contentFetchesAttempted = maxContentFetches // stop retrying if scope missing
            }
          }
        }
      }
    }
  }

  // 1C. Zoom Docs Archives (`GET /v2/docs/archives`) — captures My Notes & Docs archives
  const chunks = build30DayDateChunks(Math.min(env.zoom.lookbackDays, 90))
  for (const chunk of chunks) {
    try {
      const archives = await zoomPaginate<any>(
        companyId,
        '/docs/archives',
        'archives',
        {
          from: `${chunk.from}T00:00:00Z`,
          to: `${chunk.to}T23:59:59Z`,
          products: 'docs,my_notes,meeting_summary',
          page_size: 50,
        },
        3
      )
      anyCanvasAvailable = true
      for (const arc of archives) {
        const fileId = String(arc?.file_id || arc?.id || '').trim()
        if (!fileId) continue
        const product = String(arc?.product || 'docs').toLowerCase()
        const itemKind: ZoomHubItemKind =
          product === 'my_notes' || product === 'meeting_summary' ? 'note' : 'canvas'
        const itemKey = itemKind === 'note' ? `zoom_note:${fileId}` : `canvas:${fileId}`

        let extractedText: string | null = null
        let titleFromArchive: string | null = arc?.file_name || arc?.title || null
        if (arc?.download_url && isAllowedZoomDownloadUrl(String(arc.download_url))) {
          try {
            const rawText = await zoomDownloadText(companyId, String(arc.download_url))
            try {
              const parsed = JSON.parse(rawText)
              if (!titleFromArchive && (parsed?.title || parsed?.file_name || parsed?.name)) {
                titleFromArchive = String(parsed.title || parsed.file_name || parsed.name)
              }
              extractedText = extractTextFromArchiveJson(parsed)
            } catch {
              extractedText = rawText.trim()
            }
          } catch {
            // Keep archive metadata even if download fails
          }
        }

        const saved = await upsertZoomHubItem(companyId, {
          zoomItemKey: itemKey,
          zoomExternalId: fileId,
          sourceApi: 'zoom_docs_archive',
          itemKind,
          subType: product,
          title:
            titleFromArchive ||
            (product === 'my_notes'
              ? `Zoom Note (${fileId.slice(0, 8)})`
              : product === 'meeting_summary'
              ? `Meeting Summary Note (${fileId.slice(0, 8)})`
              : `Canvas Doc (${fileId.slice(0, 8)})`),
          folderPath:
            product === 'my_notes'
              ? 'Zoom Hub / My Notes'
              : product === 'meeting_summary'
              ? 'Zoom Hub / Meeting Summaries'
              : 'Zoom Hub / Canvas Docs',
          fileExtension: 'md',
          contentFormat: extractedText ? 'markdown' : null,
          contentText: extractedText,
          rawPayload: arc,
          zoomModifiedAt: arc?.archive_time || null,
        })
        if (saved) {
          count++
          touchedIds.push(Number(saved.id))
          if (extractedText) contentSynced++
        }
      }
    } catch (err: any) {
      if (err instanceof ZoomApiError && (err.isScopeOrPlanError || err.isNotFound)) {
        break
      }
      warnings.push(`Zoom Docs archives (${chunk.from}..${chunk.to}): ${err?.publicMessage || err?.message}`)
      break
    }
  }

  if (anyCanvasAvailable) {
    await updateZoomCapabilities(companyId, { canvas_hub: { available: true } })
  } else if (scopeReason) {
    await updateZoomCapabilities(companyId, {
      canvas_hub: { available: false, reason: scopeReason },
    })
    warnings.push(`Zoom Canvas & Hub unavailable: ${scopeReason}`)
  }

  return { count, contentSynced, warnings: [...new Set(warnings)], touchedIds }
}

// =========================================================================
// Source 2: Zoom Whiteboards (`GET /v2/whiteboards`)
// =========================================================================

export async function syncZoomWhiteboards(companyId: number): Promise<{
  count: number
  warnings: string[]
  touchedIds: number[]
}> {
  const warnings: string[] = []
  const touchedIds: number[] = []
  let count = 0

  try {
    const whiteboards = await zoomPaginate<any>(
      companyId,
      '/whiteboards',
      'whiteboards',
      { page_size: 50 },
      5
    )
    await updateZoomCapabilities(companyId, { whiteboards: { available: true } })

    for (const wb of whiteboards) {
      const wbId = String(wb?.whiteboard_id || wb?.id || '').trim()
      if (!wbId) continue
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `whiteboard:${wbId}`,
        zoomExternalId: wbId,
        sourceApi: 'zoom_whiteboard',
        itemKind: 'whiteboard',
        subType: 'whiteboard',
        title: String(wb?.name || wb?.title || 'Untitled Whiteboard').trim(),
        folderPath: 'Zoom Hub / Whiteboards',
        ownerId: wb?.owner_id || null,
        ownerName: wb?.created_by_display_name || wb?.owner_name || null,
        ownerEmail: wb?.owner_email || null,
        webUrl: wb?.share_link || wb?.url || wb?.web_url || null,
        rawPayload: wb,
        zoomCreatedAt: wb?.created_at || null,
        zoomModifiedAt: wb?.modified_at || wb?.updated_at || wb?.created_at || null,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        whiteboards: { available: false, reason: err.publicMessage },
      })
      warnings.push(`Zoom Whiteboards unavailable: ${err.publicMessage}`)
    } else if (!(err instanceof ZoomApiError && err.isNotFound)) {
      warnings.push(`Zoom Whiteboards sync: ${err?.publicMessage || err?.message}`)
    }
  }

  return { count, warnings, touchedIds }
}

// =========================================================================
// Source 3: Zoom Clips (`GET /v2/clips`)
// =========================================================================

export async function syncZoomClips(companyId: number): Promise<{
  count: number
  warnings: string[]
  touchedIds: number[]
}> {
  const warnings: string[] = []
  const touchedIds: number[] = []
  let count = 0

  try {
    const clips = await zoomPaginate<any>(companyId, '/clips', 'clips', { page_size: 50 }, 5)
    await updateZoomCapabilities(companyId, { clips: { available: true } })

    for (const clip of clips) {
      const clipId = String(clip?.clip_id || clip?.id || '').trim()
      if (!clipId) continue
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `clip:${clipId}`,
        zoomExternalId: clipId,
        sourceApi: 'zoom_clips',
        itemKind: 'recording',
        subType: 'clip',
        title: String(clip?.title || clip?.name || 'Untitled Clip').trim(),
        description: clip?.description ? String(clip.description).trim() : null,
        folderPath: 'Zoom Hub / Clips',
        ownerId: clip?.owner_id || clip?.user_id || null,
        ownerName: clip?.owner_name || clip?.creator_name || null,
        ownerEmail: clip?.owner_email || null,
        fileExtension: 'mp4',
        mimeType: 'video/mp4',
        fileSize: Number(clip?.file_size || 0),
        webUrl: clip?.share_url || clip?.play_url || clip?.link || null,
        downloadUrl: clip?.download_url || `${env.zoom.apiBaseUrl}/clips/${encodeURIComponent(clipId)}/download`,
        tags: Array.isArray(clip?.tags) ? clip.tags.map((t: any) => String(t)) : [],
        rawPayload: clip,
        zoomCreatedAt: clip?.created_at || clip?.create_time || null,
        zoomModifiedAt: clip?.updated_at || clip?.modified_at || clip?.created_at || null,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        clips: { available: false, reason: err.publicMessage },
      })
      warnings.push(`Zoom Clips unavailable: ${err.publicMessage}`)
    } else if (!(err instanceof ZoomApiError && err.isNotFound)) {
      warnings.push(`Zoom Clips sync: ${err?.publicMessage || err?.message}`)
    }
  }

  return { count, warnings, touchedIds }
}

// =========================================================================
// Source 4: Zoom Team Chat Shared Files (`GET /v2/chat/users/me/files` + synced message files)
// =========================================================================

export async function syncZoomChatFiles(companyId: number): Promise<{
  count: number
  contentSynced: number
  warnings: string[]
  touchedIds: number[]
}> {
  const warnings: string[] = []
  const touchedIds: number[] = []
  let count = 0
  let contentSynced = 0
  let textDownloads = 0
  const maxTextDownloads = 25

  // 4A. Official Team Chat files endpoint (`GET /v2/chat/users/me/files`)
  try {
    let nextPageToken = ''
    const allFiles: any[] = []
    for (let page = 0; page < 5; page++) {
      const res = await zoomRequestJson<any>(companyId, '/chat/users/me/files', {
        query: {
          page_size: 50,
          ...(nextPageToken ? { next_page_token: nextPageToken } : {}),
        },
        maxRetries: 1,
        timeoutMs: 15000,
      })
      await updateZoomCapabilities(companyId, { chat_files: { available: true } })
      const batch = Array.isArray(res?.files)
        ? res.files
        : Array.isArray(res?.chat_files)
        ? res.chat_files
        : []
      allFiles.push(...batch)
      nextPageToken = String(res?.next_page_token || '').trim()
      if (!nextPageToken || batch.length === 0) break
    }

    for (const f of allFiles) {
      const fileId = String(f?.file_id || f?.id || '').trim()
      if (!fileId) continue
      const fileName = String(f?.file_name || f?.name || `Chat File ${fileId.slice(0, 8)}`).trim()
      const ext = getFileExt(fileName)
      const fileSize = Number(f?.file_size || f?.size || 0)
      const dlUrl = String(f?.download_url || '').trim() || null
      const webUrl = String(f?.file_url || f?.share_url || dlUrl || '').trim() || null
      const channelName = f?.channel_name || f?.session_name || null

      let contentText: string | null = null
      let contentFormat: string | null = isTextReadableExtension(ext) ? (ext === 'md' || ext === 'markdown' ? 'markdown' : ext === 'csv' ? 'csv' : 'text') : 'binary'

      if (
        dlUrl &&
        isTextReadableExtension(ext) &&
        fileSize <= MAX_TEXT_DOWNLOAD_BYTES &&
        textDownloads < maxTextDownloads &&
        isAllowedZoomDownloadUrl(dlUrl)
      ) {
        textDownloads++
        try {
          const txt = await zoomDownloadText(companyId, dlUrl)
          if (txt.trim()) {
            contentText = ext === 'vtt' ? parseVttTranscript(txt) || txt.trim() : txt.trim()
            contentSynced++
          }
        } catch {
          // Non-fatal; file metadata still persisted
        }
      }

      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `chat_file:${fileId}`,
        zoomExternalId: fileId,
        sourceApi: 'zoom_chat_files',
        itemKind: 'file',
        subType: ext || 'file',
        title: fileName,
        folderPath: channelName ? `Team Chat / ${channelName}` : 'Team Chat Files',
        ownerId: f?.sender_member_id || f?.sender_id || null,
        ownerName: f?.sender_display_name || f?.sender_name || null,
        ownerEmail: f?.sender_email || (f?.sender && String(f.sender).includes('@') ? String(f.sender) : null),
        mimeType: f?.mime_type || guessMimeFromExt(ext),
        fileExtension: ext || null,
        fileSize,
        webUrl,
        downloadUrl: dlUrl,
        contentFormat,
        contentText,
        rawPayload: f,
        zoomCreatedAt: f?.date_time || f?.created_at || f?.timestamp || null,
        zoomModifiedAt: f?.date_time || f?.modified_at || f?.created_at || null,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }
  } catch (err: any) {
    if (err instanceof ZoomApiError && err.isScopeOrPlanError) {
      await updateZoomCapabilities(companyId, {
        chat_files: { available: false, reason: err.publicMessage },
      })
      warnings.push(`Zoom Team Chat files unavailable: ${err.publicMessage}`)
    } else if (!(err instanceof ZoomApiError && err.isNotFound)) {
      warnings.push(`Zoom Team Chat files sync: ${err?.publicMessage || err?.message}`)
    }
  }

  // 4B. Also index any files already captured inside synced `zoom_chat_messages.files_json`
  try {
    const msgFilesRes = await pool.query<any>(
      `SELECT m.id AS msg_id, m.channel_id, m.sender_id, m.sender_name, m.sender_email,
              m.sent_at, m.files_json,
              ch.name AS channel_name, ch.customer_id, ch.project_id, ch.colab_project_slug
       FROM zoom_chat_messages m
       JOIN zoom_chat_channels ch ON ch.id = m.channel_id AND ch.company_id = m.company_id
       WHERE m.company_id = $1 AND jsonb_array_length(m.files_json) > 0
       ORDER BY m.sent_at DESC
       LIMIT 100`,
      [companyId]
    )
    for (const row of msgFilesRes.rows) {
      const filesArr = Array.isArray(row.files_json) ? row.files_json : []
      for (let idx = 0; idx < filesArr.length; idx++) {
        const f = filesArr[idx]
        const fileId = String(f?.file_id || f?.id || `msg-${row.msg_id}-${idx}`).trim()
        const fileName = String(f?.file_name || f?.name || 'Chat Attachment').trim()
        const ext = getFileExt(fileName)
        const dlUrl = String(f?.download_url || '').trim() || null
        const saved = await upsertZoomHubItem(companyId, {
          zoomItemKey: `chat_file:${fileId}`,
          zoomExternalId: fileId,
          sourceApi: 'zoom_chat_files',
          itemKind: 'file',
          subType: ext || 'file',
          title: fileName,
          folderPath: row.channel_name ? `Team Chat / ${row.channel_name}` : 'Team Chat Files',
          ownerId: row.sender_id || null,
          ownerName: row.sender_name || null,
          ownerEmail: row.sender_email || null,
          mimeType: guessMimeFromExt(ext),
          fileExtension: ext || null,
          fileSize: Number(f?.file_size || 0),
          webUrl: dlUrl,
          downloadUrl: dlUrl,
          contentFormat: isTextReadableExtension(ext) ? 'text' : 'binary',
          chatChannelId: Number(row.channel_id),
          customerId: row.customer_id ? Number(row.customer_id) : null,
          projectId: row.project_id ? Number(row.project_id) : null,
          colabProjectSlug: row.colab_project_slug || null,
          rawPayload: f,
          zoomCreatedAt: row.sent_at,
          zoomModifiedAt: row.sent_at,
        })
        if (saved) {
          count++
          touchedIds.push(Number(saved.id))
        }
      }
    }
  } catch {
    // Non-fatal
  }

  return { count, contentSynced, warnings: [...new Set(warnings)], touchedIds }
}

// =========================================================================
// Source 5: Materialize Synced Zoom Meeting Summaries, Notes, Transcripts & Recordings
// =========================================================================

function friendlyRecordingLabel(recordingType?: string | null, fileType?: string | null): string {
  const raw = String(recordingType || fileType || 'Recording').trim()
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export async function materializeMeetingHubItems(
  companyId: number,
  meetingId?: number
): Promise<{ count: number; touchedIds: number[] }> {
  const params: any[] = [companyId]
  let where = 'company_id = $1'
  if (meetingId) {
    params.push(meetingId)
    where += ' AND id = $2'
  }

  const meetingsRes = await pool.query<any>(
    `SELECT * FROM zoom_meetings WHERE ${where} ORDER BY COALESCE(start_time, created_at) DESC LIMIT 200`,
    params
  )

  let count = 0
  const touchedIds: number[] = []

  for (const m of meetingsRes.rows) {
    const meetingTopic = String(m.topic || 'Zoom Meeting').trim()
    const folderPath = `Meeting / ${meetingTopic}`
    const meetingDate = m.start_time || m.created_at || null

    // 5A. AI Summary & Meeting Notes
    const summaryDetails: any[] = Array.isArray(m.ai_summary_details_json) ? m.ai_summary_details_json : []
    const nextSteps: string[] = Array.isArray(m.zoom_next_steps_json) ? m.zoom_next_steps_json : []
    const noteParts: string[] = []
    if (m.ai_summary_overview) noteParts.push(`## Summary\n${String(m.ai_summary_overview).trim()}`)
    if (summaryDetails.length > 0) {
      noteParts.push(
        `## Key Discussion Points\n${summaryDetails
          .map((d) => `- **${d.label || d.title || 'Topic'}**: ${d.summary || d.detail || ''}`)
          .join('\n')}`
      )
    }
    if (nextSteps.length > 0) {
      noteParts.push(`## Next Steps\n${nextSteps.map((s) => `- ${s}`).join('\n')}`)
    }
    if (m.ai_notes && String(m.ai_notes).trim()) {
      const notesTrim = String(m.ai_notes).trim()
      if (!m.ai_summary_overview || notesTrim !== String(m.ai_summary_overview).trim()) {
        noteParts.push(`## Meeting Notes\n${notesTrim}`)
      }
    }

    if (m.has_ai_summary || noteParts.length > 0) {
      const compiledNotes = noteParts.join('\n\n').trim()
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `meeting_summary:${m.zoom_meeting_key}`,
        zoomExternalId: String(m.zoom_meeting_uuid || m.zoom_meeting_id),
        sourceApi: 'zoom_meeting_summary',
        itemKind: 'note',
        subType: 'meeting_summary',
        title: m.ai_summary_title ? String(m.ai_summary_title).trim() : `${meetingTopic} — Summary & Notes`,
        description: m.ai_summary_overview ? String(m.ai_summary_overview).slice(0, 400) : null,
        folderPath,
        ownerId: m.host_id || null,
        ownerName: m.host_name || null,
        ownerEmail: m.host_email || null,
        mimeType: 'text/markdown',
        fileExtension: 'md',
        fileSize: Buffer.byteLength(compiledNotes, 'utf8'),
        webUrl: m.recording_share_url || m.join_url || null,
        contentFormat: 'markdown',
        contentText: compiledNotes || null,
        contentSyncedAt: m.ai_summary_synced_at || m.updated_at || null,
        meetingId: Number(m.id),
        customerId: m.customer_id ? Number(m.customer_id) : null,
        projectId: m.project_id ? Number(m.project_id) : null,
        colabProjectSlug: m.colab_project_slug || null,
        colabProjectName: m.colab_project_name || null,
        zoomCreatedAt: meetingDate,
        zoomModifiedAt: m.ai_summary_synced_at || meetingDate,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }

    // 5B. Meeting Transcript
    if (m.has_transcript && m.transcript_text && String(m.transcript_text).trim()) {
      const trText = String(m.transcript_text).trim()
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `meeting_transcript:${m.zoom_meeting_key}`,
        zoomExternalId: String(m.zoom_meeting_uuid || m.zoom_meeting_id),
        sourceApi: 'zoom_transcript',
        itemKind: 'transcript',
        subType: m.transcript_source || 'vtt',
        title: `${meetingTopic} — Transcript`,
        description: trText.slice(0, 320),
        folderPath,
        ownerId: m.host_id || null,
        ownerName: m.host_name || null,
        ownerEmail: m.host_email || null,
        mimeType: 'text/plain',
        fileExtension: 'txt',
        fileSize: Buffer.byteLength(trText, 'utf8'),
        webUrl: m.recording_share_url || null,
        contentFormat: 'text',
        contentText: trText,
        contentSyncedAt: m.transcript_synced_at || m.updated_at || null,
        meetingId: Number(m.id),
        customerId: m.customer_id ? Number(m.customer_id) : null,
        projectId: m.project_id ? Number(m.project_id) : null,
        colabProjectSlug: m.colab_project_slug || null,
        colabProjectName: m.colab_project_name || null,
        zoomCreatedAt: meetingDate,
        zoomModifiedAt: m.transcript_synced_at || meetingDate,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }

    // 5C. Cloud Recording Media Files
    const recFiles: any[] = Array.isArray(m.recording_files_json) ? m.recording_files_json : []
    const mediaFiles = recFiles.filter((rf) => {
      const ft = String(rf?.file_type || '').toUpperCase()
      const rt = String(rf?.recording_type || '').toLowerCase()
      return ft !== 'TRANSCRIPT' && ft !== 'CHAT' && rt !== 'audio_transcript' && rt !== 'chat_file'
    })

    if (mediaFiles.length > 0) {
      for (let idx = 0; idx < mediaFiles.length; idx++) {
        const rf = mediaFiles[idx]
        const rfId = String(rf?.id || idx).trim()
        const ext = getFileExt(rf?.file_extension || rf?.file_type || 'mp4')
        const label = friendlyRecordingLabel(rf?.recording_type, rf?.file_type)
        const saved = await upsertZoomHubItem(companyId, {
          zoomItemKey: `recording_file:${m.zoom_meeting_key}:${rfId}`,
          zoomExternalId: rfId,
          sourceApi: 'zoom_recording',
          itemKind: 'recording',
          subType: String(rf?.recording_type || rf?.file_type || 'recording'),
          title: `${meetingTopic} (${label})`,
          description: m.ai_summary_overview ? String(m.ai_summary_overview).slice(0, 320) : null,
          folderPath,
          ownerId: m.host_id || null,
          ownerName: m.host_name || null,
          ownerEmail: m.host_email || null,
          mimeType: guessMimeFromExt(ext),
          fileExtension: ext || null,
          fileSize: Number(rf?.file_size || 0),
          webUrl: rf?.play_url || m.recording_share_url || null,
          downloadUrl: rf?.download_url || null,
          contentFormat: 'binary',
          meetingId: Number(m.id),
          customerId: m.customer_id ? Number(m.customer_id) : null,
          projectId: m.project_id ? Number(m.project_id) : null,
          colabProjectSlug: m.colab_project_slug || null,
          colabProjectName: m.colab_project_name || null,
          rawPayload: rf,
          zoomCreatedAt: rf?.recording_start || meetingDate,
          zoomModifiedAt: rf?.recording_end || rf?.recording_start || meetingDate,
        })
        if (saved) {
          count++
          touchedIds.push(Number(saved.id))
        }
      }
    } else if (m.has_recording && m.recording_share_url) {
      const saved = await upsertZoomHubItem(companyId, {
        zoomItemKey: `recording_file:${m.zoom_meeting_key}:share`,
        zoomExternalId: String(m.zoom_meeting_uuid || m.zoom_meeting_id),
        sourceApi: 'zoom_recording',
        itemKind: 'recording',
        subType: 'cloud_recording',
        title: `${meetingTopic} (Cloud Recording)`,
        description: m.ai_summary_overview ? String(m.ai_summary_overview).slice(0, 320) : null,
        folderPath,
        ownerId: m.host_id || null,
        ownerName: m.host_name || null,
        ownerEmail: m.host_email || null,
        webUrl: m.recording_share_url,
        meetingId: Number(m.id),
        customerId: m.customer_id ? Number(m.customer_id) : null,
        projectId: m.project_id ? Number(m.project_id) : null,
        colabProjectSlug: m.colab_project_slug || null,
        colabProjectName: m.colab_project_name || null,
        zoomCreatedAt: meetingDate,
        zoomModifiedAt: meetingDate,
      })
      if (saved) {
        count++
        touchedIds.push(Number(saved.id))
      }
    }
  }

  return { count, touchedIds }
}

// =========================================================================
// Orchestrator: Full Hub & Canvas Sync
// =========================================================================

export async function syncZoomHubItems(companyId: number): Promise<{
  count: number
  canvasCount: number
  whiteboardsCount: number
  clipsCount: number
  chatFilesCount: number
  meetingItemsCount: number
  contentSynced: number
  warnings: string[]
}> {
  const [canvasRes, wbRes, clipsRes, chatFilesRes, meetingRes] = await Promise.all([
    syncZoomCanvasAndSharedFolders(companyId),
    syncZoomWhiteboards(companyId),
    syncZoomClips(companyId),
    syncZoomChatFiles(companyId),
    materializeMeetingHubItems(companyId),
  ])

  const warnings = [
    ...canvasRes.warnings,
    ...wbRes.warnings,
    ...clipsRes.warnings,
    ...chatFilesRes.warnings,
  ]

  const allTouched = [
    ...new Set([
      ...canvasRes.touchedIds,
      ...wbRes.touchedIds,
      ...clipsRes.touchedIds,
      ...chatFilesRes.touchedIds,
      ...meetingRes.touchedIds,
    ]),
  ].slice(0, 40)

  for (const id of allTouched) {
    await computeHubItemSuggestions(companyId, id).catch(() => {})
  }

  return {
    count:
      canvasRes.count +
      wbRes.count +
      clipsRes.count +
      chatFilesRes.count +
      meetingRes.count,
    canvasCount: canvasRes.count,
    whiteboardsCount: wbRes.count,
    clipsCount: clipsRes.count,
    chatFilesCount: chatFilesRes.count,
    meetingItemsCount: meetingRes.count,
    contentSynced: canvasRes.contentSynced + chatFilesRes.contentSynced,
    warnings: [...new Set(warnings)].slice(0, 15),
  }
}

// =========================================================================
// On-Demand Content Refresh, Manual URL/ID Import, Local Note / File Upload
// =========================================================================

export async function refreshSingleHubItemContent(
  companyId: number,
  hubItemId: number
): Promise<{ item: any; warning?: string | null }> {
  const item = await queryOne<any>(
    'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
    [hubItemId, companyId]
  )
  if (!item) return { item: null }

  if (item.meeting_id && ['zoom_meeting_summary', 'zoom_transcript', 'zoom_recording'].includes(item.source_api)) {
    await materializeMeetingHubItems(companyId, Number(item.meeting_id))
    const refreshed = await queryOne<any>(
      'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
      [hubItemId, companyId]
    )
    return { item: refreshed }
  }

  if (['zoom_docs', 'zoom_hub', 'zoom_docs_archive', 'manual_import'].includes(item.source_api) && ['canvas', 'note'].includes(item.item_kind) && item.zoom_external_id && !item.local_storage_path) {
    let warning: string | null = null
    // Try refreshing metadata first (best-effort)
    try {
      const meta = await zoomRequestJson<any>(
        companyId,
        `/docs/files/${encodeURIComponent(item.zoom_external_id)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
      if (meta) {
        await pool.query(
          `UPDATE zoom_hub_items
           SET title = COALESCE(NULLIF($1, ''), title),
               web_url = COALESCE($2, web_url),
               zoom_modified_at = COALESCE($3::timestamptz, zoom_modified_at),
               last_synced_at = NOW(),
               updated_at = NOW()
           WHERE id = $4 AND company_id = $5`,
          [
            meta.file_name || meta.name || meta.title || null,
            meta.file_url || meta.file_link || meta.url || null,
            safeIsoDate(meta.modified_time || meta.updated_at),
            hubItemId,
            companyId,
          ]
        )
      }
    } catch {
      // Non-fatal
    }

    try {
      const exported = await fetchCanvasOrHubContent(companyId, item.zoom_external_id, item.sub_type)
      await pool.query(
        `UPDATE zoom_hub_items
         SET content_text = COALESCE(NULLIF($1, ''), content_text),
             content_format = $2,
             content_synced_at = NOW(),
             content_error = NULL,
             title = COALESCE(NULLIF($3, ''), title),
             last_synced_at = NOW(),
             updated_at = NOW()
         WHERE id = $4 AND company_id = $5`,
        [exported.content, exported.format, exported.fileName || null, hubItemId, companyId]
      )
    } catch (err: any) {
      warning = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Content fetch failed')
      await pool.query(
        `UPDATE zoom_hub_items SET content_error = $1, updated_at = NOW() WHERE id = $2 AND company_id = $3`,
        [warning.slice(0, 400), hubItemId, companyId]
      )
    }

    await computeHubItemSuggestions(companyId, hubItemId).catch(() => {})
    const refreshed = await queryOne<any>(
      'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
      [hubItemId, companyId]
    )
    return { item: refreshed, warning }
  }

  if (item.source_api === 'zoom_chat_files' && item.zoom_external_id) {
    let dlUrl = item.download_url
    try {
      const fileInfo = await zoomRequestJson<any>(
        companyId,
        `/chat/files/${encodeURIComponent(item.zoom_external_id)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
      if (fileInfo?.download_url) {
        dlUrl = fileInfo.download_url
        await pool.query(
          `UPDATE zoom_hub_items
           SET download_url = $1,
               web_url = COALESCE(web_url, $1),
               title = COALESCE(NULLIF($2, ''), title),
               file_size = GREATEST(file_size, COALESCE($3, 0)),
               last_synced_at = NOW(),
               updated_at = NOW()
           WHERE id = $4 AND company_id = $5`,
          [dlUrl, fileInfo.file_name || null, Number(fileInfo.file_size || 0), hubItemId, companyId]
        )
      }
    } catch {
      // Non-fatal
    }

    let warning: string | null = null
    const ext = getFileExt(item.file_extension || item.title)
    if (dlUrl && isTextReadableExtension(ext) && isAllowedZoomDownloadUrl(dlUrl)) {
      try {
        const txt = await zoomDownloadText(companyId, dlUrl)
        const parsed = ext === 'vtt' ? parseVttTranscript(txt) || txt.trim() : txt.trim()
        await pool.query(
          `UPDATE zoom_hub_items
           SET content_text = $1,
               content_format = $2,
               content_synced_at = NOW(),
               content_error = NULL,
               updated_at = NOW()
           WHERE id = $3 AND company_id = $4`,
          [parsed, ext === 'md' || ext === 'markdown' ? 'markdown' : ext === 'csv' ? 'csv' : 'text', hubItemId, companyId]
        )
      } catch (err: any) {
        warning = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Unable to download file text')
      }
    }
    await computeHubItemSuggestions(companyId, hubItemId).catch(() => {})
    const refreshed = await queryOne<any>(
      'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
      [hubItemId, companyId]
    )
    return { item: refreshed, warning }
  }

  return { item }
}

export function parseZoomHubUrlOrId(rawInput: string): {
  externalId: string
  detectedKind: 'canvas' | 'note' | 'whiteboard' | 'clip'
  webUrl: string | null
} {
  const trimmed = String(rawInput || '').trim()
  if (!trimmed) {
    throw Object.assign(new Error('Enter a Zoom Canvas / Hub URL or File ID.'), { status: 422 })
  }

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      throw Object.assign(new Error('Invalid Zoom URL.'), { status: 422 })
    }
    const p = parsed.pathname
    // e.g. /wb/doc/<id> or /whiteboard/<id>
    const wbMatch = p.match(/\/(?:wb\/doc|whiteboard(?:s)?)\/([A-Za-z0-9_-]{6,120})/i)
    if (wbMatch) {
      return { externalId: wbMatch[1], detectedKind: 'whiteboard', webUrl: trimmed }
    }
    // e.g. /clips/share/<id> or /clips/<id>
    const clipMatch = p.match(/\/clips\/(?:share\/)?([A-Za-z0-9_-]{6,120})/i)
    if (clipMatch) {
      return { externalId: clipMatch[1], detectedKind: 'clip', webUrl: trimmed }
    }
    // e.g. /doc/<id>, /docs/<id>, /hub/file/<id>, /notes/<id>
    const docMatch = p.match(/\/(?:docs?|notes?|hub\/files?|canvas)\/(?:doc\/|d\/)?([A-Za-z0-9_-]{6,120})/i)
    if (docMatch) {
      const isNote = /\/notes?\//i.test(p)
      return { externalId: docMatch[1], detectedKind: isNote ? 'note' : 'canvas', webUrl: trimmed }
    }
    // Fallback: last non-empty path segment
    const segments = p.split('/').filter(Boolean)
    const lastSeg = segments[segments.length - 1] || parsed.searchParams.get('file_id') || parsed.searchParams.get('id') || ''
    if (!lastSeg) {
      throw Object.assign(new Error('Could not extract a Zoom File ID from that URL.'), { status: 422 })
    }
    return { externalId: lastSeg, detectedKind: 'canvas', webUrl: trimmed }
  }

  return { externalId: trimmed, detectedKind: 'canvas', webUrl: null }
}

export async function importZoomHubItemByUrlOrId(
  companyId: number,
  userId: number,
  input: {
    zoomUrlOrId: string
    itemKind?: 'auto' | 'canvas' | 'note' | 'whiteboard' | 'clip'
    title?: string | null
    description?: string | null
    userNotes?: string | null
    customerId?: number | null
    projectId?: number | null
    colabProjectSlug?: string | null
    colabProjectName?: string | null
  }
): Promise<{ item: any; warning?: string | null }> {
  const parsed = parseZoomHubUrlOrId(input.zoomUrlOrId)
  const chosenKind =
    input.itemKind && input.itemKind !== 'auto' ? input.itemKind : parsed.detectedKind

  let title = input.title ? String(input.title).trim() : ''
  let description = input.description ? String(input.description).trim() : null
  let webUrl = parsed.webUrl
  let downloadUrl: string | null = null
  let contentText: string | null = null
  let contentFormat: string | null = null
  let contentError: string | null = null
  let subType: string = chosenKind === 'clip' ? 'clip' : chosenKind === 'whiteboard' ? 'whiteboard' : chosenKind === 'note' ? 'my_notes' : 'doc'
  let rawPayload: any = null

  if (chosenKind === 'whiteboard') {
    try {
      const wb = await zoomRequestJson<any>(
        companyId,
        `/whiteboards/${encodeURIComponent(parsed.externalId)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
      rawPayload = wb
      title = title || wb?.name || wb?.title || `Zoom Whiteboard ${parsed.externalId.slice(0, 8)}`
      webUrl = webUrl || wb?.share_link || wb?.url || null
    } catch (err: any) {
      contentError = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Unable to fetch whiteboard metadata')
    }
  } else if (chosenKind === 'clip') {
    try {
      const clip = await zoomRequestJson<any>(
        companyId,
        `/clips/${encodeURIComponent(parsed.externalId)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
      rawPayload = clip
      title = title || clip?.title || clip?.name || `Zoom Clip ${parsed.externalId.slice(0, 8)}`
      description = description || clip?.description || null
      webUrl = webUrl || clip?.share_url || clip?.play_url || null
      downloadUrl = clip?.download_url || `${env.zoom.apiBaseUrl}/clips/${encodeURIComponent(parsed.externalId)}/download`
    } catch (err: any) {
      contentError = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Unable to fetch clip metadata')
    }
  } else {
    // Canvas Doc or Note
    try {
      const meta = await zoomRequestJson<any>(
        companyId,
        `/docs/files/${encodeURIComponent(parsed.externalId)}`,
        { maxRetries: 1, timeoutMs: 12000 }
      )
      rawPayload = meta
      title = title || meta?.file_name || meta?.name || meta?.title || ''
      webUrl = webUrl || meta?.file_url || meta?.file_link || meta?.url || null
      if (meta?.file_type) subType = String(meta.file_type).toLowerCase()
    } catch (err: any) {
      contentError = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Unable to fetch file metadata')
    }

    try {
      const exported = await fetchCanvasOrHubContent(companyId, parsed.externalId, subType)
      contentText = exported.content || null
      contentFormat = exported.format
      if (!title && exported.fileName) title = exported.fileName
      contentError = null
    } catch (err: any) {
      const msg = err instanceof ZoomApiError ? err.publicMessage : String(err?.message || 'Unable to fetch content from Zoom')
      contentError = contentError ? `${contentError}; ${msg}` : msg
    }
  }

  const finalKind: ZoomHubItemKind = chosenKind === 'clip' ? 'recording' : chosenKind
  const itemKey =
    chosenKind === 'whiteboard'
      ? `whiteboard:${parsed.externalId}`
      : chosenKind === 'clip'
      ? `clip:${parsed.externalId}`
      : chosenKind === 'note'
      ? `zoom_note:${parsed.externalId}`
      : `canvas:${parsed.externalId}`

  const saved = await upsertZoomHubItem(companyId, {
    zoomItemKey: itemKey,
    zoomExternalId: parsed.externalId,
    sourceApi: 'manual_import',
    itemKind: finalKind,
    subType,
    title: title || `Zoom ${finalKind === 'note' ? 'Note' : finalKind === 'whiteboard' ? 'Whiteboard' : finalKind === 'recording' ? 'Clip' : 'Canvas'} (${parsed.externalId.slice(0, 10)})`,
    description,
    folderPath: 'Imported from Zoom',
    fileExtension: contentFormat === 'csv' ? 'csv' : contentFormat === 'markdown' ? 'md' : chosenKind === 'clip' ? 'mp4' : null,
    webUrl,
    downloadUrl,
    contentFormat,
    contentText,
    contentError,
    userNotes: input.userNotes ?? null,
    customerId: input.customerId ?? null,
    projectId: input.projectId ?? null,
    colabProjectSlug: input.colabProjectSlug ?? null,
    colabProjectName: input.colabProjectName ?? null,
    rawPayload,
    createdBy: userId,
  })

  if (saved) {
    // Apply explicit links if item already existed and user passed links on import
    if (
      input.customerId !== undefined ||
      input.projectId !== undefined ||
      input.colabProjectSlug !== undefined
    ) {
      await pool.query(
        `UPDATE zoom_hub_items
         SET customer_id = COALESCE($1, customer_id),
             project_id = COALESCE($2, project_id),
             colab_project_slug = COALESCE($3, colab_project_slug),
             colab_project_name = COALESCE($4, colab_project_name),
             updated_at = NOW()
         WHERE id = $5 AND company_id = $6`,
        [
          input.customerId ?? null,
          input.projectId ?? null,
          input.colabProjectSlug ?? null,
          input.colabProjectName ?? null,
          saved.id,
          companyId,
        ]
      )
    }
    await computeHubItemSuggestions(companyId, Number(saved.id)).catch(() => {})
  }

  const finalRow = saved
    ? await queryOne<any>('SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2', [
        saved.id,
        companyId,
      ])
    : null

  return { item: finalRow, warning: contentError }
}

function sanitizeBaseName(name: string): string {
  const base = path.basename(String(name || 'file')).replace(/[^a-zA-Z0-9._-]+/g, '_')
  return base.slice(0, 120) || 'file'
}

export async function createLocalOrUploadedHubItem(
  companyId: number,
  userId: number,
  input: {
    title?: string | null
    itemKind?: ZoomHubItemKind
    description?: string | null
    contentText?: string | null
    userNotes?: string | null
    webUrl?: string | null
    file?: Express.Multer.File | null
    customerId?: number | null
    projectId?: number | null
    colabProjectSlug?: string | null
    colabProjectName?: string | null
  }
): Promise<any> {
  const uid = crypto.randomUUID()
  let file = input.file || null
  let localStoragePath: string | null = null
  let ext = ''
  let mimeType: string | null = null
  let fileSize = 0
  let contentText = input.contentText ? String(input.contentText).trim() : ''
  let contentFormat: string | null = contentText ? 'markdown' : null
  let itemKind: ZoomHubItemKind = input.itemKind || (file ? 'file' : 'note')
  let subType: string = itemKind === 'note' ? 'note' : itemKind === 'canvas' ? 'doc' : itemKind
  let title = input.title ? String(input.title).trim() : ''

  if (file) {
    if (file.size > MAX_UPLOAD_BYTES) {
      throw Object.assign(new Error('Uploaded file exceeds the 16 MB limit.'), { status: 413 })
    }
    ext = getFileExt(file.originalname)
    if (!TEXT_READABLE_EXTENSIONS.has(ext) && !GEMINI_BINARY_EXTENSIONS.has(ext)) {
      throw Object.assign(
        new Error('Unsupported file type. Upload MD, TXT, CSV, JSON, VTT, HTML, PDF, DOCX, or image files.'),
        { status: 422 }
      )
    }
    mimeType = file.mimetype || guessMimeFromExt(ext)
    fileSize = file.size
    title = title || path.parse(file.originalname).name || file.originalname
    subType = ext || 'file'
    if (ext === 'vtt' && !input.itemKind) itemKind = 'transcript'
    else if ((ext === 'md' || ext === 'markdown') && !input.itemKind) itemKind = 'canvas'

    const companyDir = path.resolve(env.storageDir, 'uploads', 'zoom-hub', String(companyId))
    fs.mkdirSync(companyDir, { recursive: true })
    const safeName = `${uid}-${sanitizeBaseName(file.originalname)}`
    const fullPath = path.join(companyDir, safeName)
    fs.writeFileSync(fullPath, file.buffer)
    localStoragePath = fullPath

    if (TEXT_READABLE_EXTENSIONS.has(ext)) {
      const rawUtf8 = file.buffer.toString('utf8').trim()
      const parsed = ext === 'vtt' ? parseVttTranscript(rawUtf8) || rawUtf8 : rawUtf8
      contentText = contentText ? `${contentText}\n\n${parsed}` : parsed
      contentFormat = ext === 'md' || ext === 'markdown' ? 'markdown' : ext === 'csv' ? 'csv' : ext === 'vtt' ? 'vtt' : 'text'
    } else {
      contentFormat = 'binary'
    }
  } else {
    if (!title && !contentText) {
      throw Object.assign(new Error('Provide a title and note content or upload a file.'), { status: 422 })
    }
    ext = 'md'
    mimeType = 'text/markdown'
    fileSize = Buffer.byteLength(contentText, 'utf8')
  }

  const saved = await upsertZoomHubItem(companyId, {
    zoomItemKey: `manual:${uid}`,
    zoomExternalId: uid,
    sourceApi: 'manual_import',
    itemKind,
    subType,
    title: title || 'Zoom Hub Note',
    description: input.description ? String(input.description).trim() : contentText ? contentText.slice(0, 300) : null,
    folderPath: file ? 'Uploaded to Hub' : 'Zoom Hub Notes',
    mimeType,
    fileExtension: ext || null,
    fileSize,
    webUrl: input.webUrl ? String(input.webUrl).trim() : null,
    localStoragePath,
    contentFormat,
    contentText: contentText || null,
    userNotes: input.userNotes ? String(input.userNotes).trim() : null,
    customerId: input.customerId ?? null,
    projectId: input.projectId ?? null,
    colabProjectSlug: input.colabProjectSlug ?? null,
    colabProjectName: input.colabProjectName ?? null,
    zoomCreatedAt: new Date().toISOString(),
    zoomModifiedAt: new Date().toISOString(),
    createdBy: userId,
  })

  if (saved) {
    await computeHubItemSuggestions(companyId, Number(saved.id)).catch(() => {})
    return queryOne<any>('SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2', [
      saved.id,
      companyId,
    ])
  }
  return saved
}

export async function downloadHubItemBinary(
  companyId: number,
  hubItemId: number
): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
  const item = await queryOne<any>(
    'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
    [hubItemId, companyId]
  )
  if (!item) {
    throw Object.assign(new Error('Zoom Hub item not found.'), { status: 404 })
  }

  const ext = getFileExt(item.file_extension || item.title) || (item.content_format === 'csv' ? 'csv' : 'md')
  const safeBase = sanitizeBaseName(item.title || 'zoom-hub-item')
  const filename = safeBase.toLowerCase().endsWith(`.${ext}`) ? safeBase : `${safeBase}.${ext}`

  // 1. Local uploaded file (strictly confined to company's zoom-hub directory)
  if (item.local_storage_path) {
    const expectedRoot = path.resolve(env.storageDir, 'uploads', 'zoom-hub', String(companyId)) + path.sep
    const resolved = path.resolve(String(item.local_storage_path))
    if (!resolved.startsWith(expectedRoot) || !fs.existsSync(resolved)) {
      throw Object.assign(new Error('Stored file could not be found.'), { status: 404 })
    }
    const buffer = fs.readFileSync(resolved)
    return {
      buffer,
      filename,
      mimeType: item.mime_type || guessMimeFromExt(ext),
    }
  }

  // 2. Downloadable Zoom URL (with refresh retry for chat files)
  if (item.download_url && isAllowedZoomDownloadUrl(String(item.download_url))) {
    try {
      const dl = await zoomDownloadBuffer(companyId, String(item.download_url), null, MAX_UPLOAD_BYTES)
      return {
        buffer: dl.buffer,
        filename,
        mimeType: item.mime_type || dl.contentType || guessMimeFromExt(ext),
      }
    } catch (err: any) {
      if (
        item.source_api === 'zoom_chat_files' &&
        item.zoom_external_id &&
        err instanceof ZoomApiError &&
        (err.status === 401 || err.status === 403 || err.status === 404)
      ) {
        const fileInfo = await zoomRequestJson<any>(
          companyId,
          `/chat/files/${encodeURIComponent(item.zoom_external_id)}`,
          { maxRetries: 1, timeoutMs: 12000 }
        )
        if (fileInfo?.download_url && isAllowedZoomDownloadUrl(String(fileInfo.download_url))) {
          await pool.query(
            'UPDATE zoom_hub_items SET download_url = $1, updated_at = NOW() WHERE id = $2 AND company_id = $3',
            [fileInfo.download_url, hubItemId, companyId]
          )
          const dl = await zoomDownloadBuffer(companyId, String(fileInfo.download_url), null, MAX_UPLOAD_BYTES)
          return {
            buffer: dl.buffer,
            filename,
            mimeType: item.mime_type || dl.contentType || guessMimeFromExt(ext),
          }
        }
      }
      throw err
    }
  }

  // 3. Extracted text content fallback
  if (item.content_text && String(item.content_text).trim()) {
    const buffer = Buffer.from(String(item.content_text), 'utf8')
    return {
      buffer,
      filename,
      mimeType: item.content_format === 'csv' ? 'text/csv; charset=utf-8' : 'text/markdown; charset=utf-8',
    }
  }

  throw Object.assign(new Error('This Hub item has no downloadable content or file yet.'), { status: 422 })
}

export function deleteLocalHubFileIfPresent(companyId: number, localStoragePath: string | null | undefined) {
  if (!localStoragePath) return
  try {
    const expectedRoot = path.resolve(env.storageDir, 'uploads', 'zoom-hub', String(companyId)) + path.sep
    const resolved = path.resolve(String(localStoragePath))
    if (resolved.startsWith(expectedRoot) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved)
    }
  } catch {
    // Non-fatal cleanup
  }
}

// =========================================================================
// Push Hub Item into Hookitup Colab Project Files Tab
// =========================================================================

export async function pushHubItemToColabFiles(
  req: AuthRequest,
  companyId: number,
  hubItemId: number,
  colabSlug: string,
  options?: {
    category?: string
    mode?: 'auto' | 'upload' | 'link'
  }
): Promise<{ file: any; item: any }> {
  const cleanSlug = String(colabSlug || '').trim()
  if (!/^[a-z0-9-]+$/.test(cleanSlug)) {
    throw Object.assign(new Error('Invalid Colab project slug.'), { status: 422 })
  }

  const item = await queryOne<any>(
    'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
    [hubItemId, companyId]
  )
  if (!item) {
    throw Object.assign(new Error('Zoom Hub item not found.'), { status: 404 })
  }

  const cfg = await getCompanyColabConfig(companyId)
  if (!cfg) {
    throw Object.assign(new Error('Hookitup Colab is not connected for this company.'), { status: 412 })
  }
  cfg.actorId = req.user!.id

  const listData = await colabFetchJson<{ projects?: any[] }>(cfg, '/projects', { timeoutMs: 8000 })
  const matchedProject = (listData?.projects || []).find((p) => p.slug === cleanSlug)
  if (!matchedProject) {
    throw Object.assign(new Error('Colab project not found for this company.'), { status: 403 })
  }

  const category = options?.category?.trim() || (item.item_kind === 'canvas' || item.item_kind === 'note' ? 'Specs' : 'Reference')
  const mode = options?.mode || 'auto'
  const description = [
    item.description || '',
    item.folder_path ? `Zoom Source: ${item.folder_path}` : 'Synced from Zoom Canvas & Hub',
    item.web_url ? `Zoom URL: ${item.web_url}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 480)

  const prefersLink =
    mode === 'link' ||
    (mode === 'auto' &&
      ['recording', 'whiteboard', 'folder'].includes(item.item_kind) &&
      Boolean(item.web_url))

  let colabResp: { file?: any }

  if (prefersLink && item.web_url) {
    colabResp = await colabFetchJson<{ file?: any }>(
      cfg,
      `/projects/${encodeURIComponent(cleanSlug)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'external',
          url: item.web_url,
          title: item.title,
          category,
          description,
          author: req.user?.name || 'workx User',
          role: 'owner',
        }),
        timeoutMs: 30000,
      }
    )
  } else if (item.content_text && String(item.content_text).trim()) {
    const ext = item.content_format === 'csv' ? 'csv' : item.item_kind === 'transcript' ? 'txt' : 'md'
    const mime = ext === 'csv' ? 'text/csv' : ext === 'txt' ? 'text/plain' : 'text/markdown'
    const safeName = `${sanitizeBaseName(item.title)}.${ext}`
    const fullBody = [
      `# ${item.title}`,
      item.folder_path ? `_Source: Zoom (${item.folder_path})_` : '_Source: Zoom Canvas & Hub_',
      item.web_url ? `_Zoom Link: ${item.web_url}_` : '',
      '',
      String(item.content_text).trim(),
      item.user_notes && String(item.user_notes).trim()
        ? `\n\n## Workx Notes\n${String(item.user_notes).trim()}`
        : '',
    ]
      .filter((l) => l !== '')
      .join('\n')

    const form = new FormData()
    form.append('file', new Blob([Buffer.from(fullBody, 'utf8')], { type: mime }), safeName)
    form.append('title', item.title)
    form.append('category', category)
    form.append('description', description)
    form.append('author', req.user?.name || 'workx User')
    form.append('role', 'owner')

    colabResp = await colabFetchJson<{ file?: any }>(
      cfg,
      `/projects/${encodeURIComponent(cleanSlug)}/files`,
      {
        method: 'POST',
        body: form,
        timeoutMs: 45000,
      }
    )
  } else if (item.local_storage_path || item.download_url) {
    const dl = await downloadHubItemBinary(companyId, hubItemId)
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(dl.buffer)], { type: dl.mimeType }), dl.filename)
    form.append('title', item.title)
    form.append('category', category)
    form.append('description', description)
    form.append('author', req.user?.name || 'workx User')
    form.append('role', 'owner')

    colabResp = await colabFetchJson<{ file?: any }>(
      cfg,
      `/projects/${encodeURIComponent(cleanSlug)}/files`,
      {
        method: 'POST',
        body: form,
        timeoutMs: 60000,
      }
    )
  } else if (item.web_url) {
    colabResp = await colabFetchJson<{ file?: any }>(
      cfg,
      `/projects/${encodeURIComponent(cleanSlug)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'external',
          url: item.web_url,
          title: item.title,
          category,
          description,
          author: req.user?.name || 'workx User',
          role: 'owner',
        }),
        timeoutMs: 30000,
      }
    )
  } else {
    throw Object.assign(
      new Error('This Hub item has no extracted content, file, or external link to push to Colab.'),
      { status: 422 }
    )
  }

  const colabFileId = Number(colabResp?.file?.id || 0) || null
  const updated = await queryOne<any>(
    `UPDATE zoom_hub_items
     SET synced_to_colab_file_id = COALESCE($1, synced_to_colab_file_id),
         colab_project_slug = $2,
         colab_project_name = $3,
         updated_at = NOW()
     WHERE id = $4 AND company_id = $5
     RETURNING *`,
    [colabFileId, cleanSlug, matchedProject.name || cleanSlug, hubItemId, companyId]
  )

  return { file: colabResp?.file || null, item: updated }
}
