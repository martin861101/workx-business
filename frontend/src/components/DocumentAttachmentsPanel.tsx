import React, { useEffect, useRef, useState } from 'react'
import {
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderKanban,
  Link2,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { ColabFile, ColabProjectSummary, DocumentAttachment } from '../types'
import { Button, Card } from './ui/Primitives'
import { ColabDocumentViewerModal } from '../pages/colab/ColabDocumentViewerModal'
import { formatBytes } from '../pages/colab/colabUtils'
import { MAX_COLAB_FILE_BYTES, snapshotUploadFile } from '../utils/uploadFile'

export interface PendingColabAttachment {
  colab_project_slug: string
  colab_file_id: number
  title: string
  file_name?: string
  mime_type?: string
  size_bytes?: number
  colab_source_type?: string
  external_url?: string
}

export interface PendingAttachmentsState {
  uploads: File[]
  colabFiles: PendingColabAttachment[]
}

export async function flushPendingAttachments(
  docType: 'invoices' | 'estimates',
  docId: number,
  pending: PendingAttachmentsState
) {
  for (const f of pending.uploads) {
    const fd = new FormData()
    fd.append('file', f)
    fd.append('title', f.name)
    await api.post(`/${docType}/${docId}/attachments`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  }
  for (const c of pending.colabFiles) {
    await api.post(`/${docType}/${docId}/attachments`, {
      source: 'colab',
      ...c,
    })
  }
}

export function DocumentAttachmentsPanel({
  docType,
  documentId,
  colabProjectSlug,
  attachments = [],
  onChanged,
  pending,
  onPendingChange,
  compact = false,
}: {
  docType: 'invoices' | 'estimates'
  documentId?: number
  colabProjectSlug?: string | null
  attachments?: DocumentAttachment[]
  onChanged?: () => void
  pending?: PendingAttachmentsState
  onPendingChange?: (next: PendingAttachmentsState) => void
  compact?: boolean
}) {
  const { user,colabStatus } = useAuth()
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [uploading, setUploading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [colabProjects, setColabProjects] = useState<ColabProjectSummary[]>([])
  const [selectedSlug, setSelectedSlug] = useState(colabProjectSlug || '')
  const [colabFiles, setColabFiles] = useState<ColabFile[]>([])
  const [loadingColabFiles, setLoadingColabFiles] = useState(false)
  const [previewTarget, setPreviewTarget] = useState<{ slug: string; file: ColabFile } | null>(null)

  const isLive = Boolean(documentId)
  const pendingUploads = pending?.uploads || []
  const pendingColab = pending?.colabFiles || []

  useEffect(() => {
    if (colabProjectSlug) {
      setSelectedSlug(colabProjectSlug)
    }
  }, [colabProjectSlug])

  useEffect(() => {
    if (!pickerOpen || !colabStatus.connected) return
    api
      .get('/colab/projects')
      .then((res) => {
        const list: ColabProjectSummary[] = res.data.data || []
        setColabProjects(list)
        if (!selectedSlug && list[0]) {
          setSelectedSlug(list[0].slug)
        }
      })
      .catch(() => {})
  }, [pickerOpen, colabStatus.connected])

  useEffect(() => {
    if (!pickerOpen || !selectedSlug || !colabStatus.connected) {
      setColabFiles([])
      return
    }
    setLoadingColabFiles(true)
    api
      .get(`/colab/projects/${encodeURIComponent(selectedSlug)}`)
      .then((res) => setColabFiles((res.data.files || []).filter((file:ColabFile)=>file.shared)))
      .catch(() => setColabFiles([]))
      .finally(() => setLoadingColabFiles(false))
  }, [pickerOpen, selectedSlug, colabStatus.connected])

  const handleFilePick = async (fileList: FileList | null, resetInput?: () => void) => {
    if (!fileList || fileList.length === 0) {
      resetInput?.()
      return
    }
    const rawFiles = [...fileList]
    setUploading(true)
    try {
      const files: File[] = []
      for (const f of rawFiles) {
        files.push(await snapshotUploadFile(f, MAX_COLAB_FILE_BYTES))
      }
      resetInput?.()
      if (!isLive) {
        onPendingChange?.({
          uploads: [...pendingUploads, ...files],
          colabFiles: pendingColab,
        })
        return
      }
      for (const f of files) {
        const fd = new FormData()
        fd.append('file', f, f.name)
        fd.append('title', f.name)
        await api.post(`/${docType}/${documentId}/attachments`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      }
      toast.success(`Attached ${files.length} file${files.length === 1 ? '' : 's'}`)
      onChanged?.()
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message || err.message)
    } finally {
      resetInput?.()
      setUploading(false)
    }
  }

  const isColabFileLinked = (slug: string, fileId: number) => {
    if (isLive) {
      return attachments.some(
        (a) => a.source === 'colab' && a.colab_project_slug === slug && Number(a.colab_file_id) === Number(fileId)
      )
    }
    return pendingColab.some((c) => c.colab_project_slug === slug && Number(c.colab_file_id) === Number(fileId))
  }

  const handleLinkColabFile = async (file: ColabFile) => {
    if (!selectedSlug || isColabFileLinked(selectedSlug, file.id)) return
    const payload: PendingColabAttachment = {
      colab_project_slug: selectedSlug,
      colab_file_id: file.id,
      title: file.title,
      file_name: file.originalName || file.title,
      mime_type: file.mimeType || undefined,
      size_bytes: file.sizeBytes || 0,
      colab_source_type: file.sourceType,
      external_url: file.externalUrl || undefined,
    }

    if (!isLive) {
      onPendingChange?.({
        uploads: pendingUploads,
        colabFiles: [...pendingColab, payload],
      })
      toast.success(`Queued "${file.title}"`)
      return
    }

    try {
      await api.post(`/${docType}/${documentId}/attachments`, {
        source: 'colab',
        ...payload,
      })
      toast.success(`Linked "${file.title}"`)
      onChanged?.()
    } catch (err: any) {
      toast.error('Link failed', err?.response?.data?.message || err.message)
    }
  }

  const handleDeleteLive = async (att: DocumentAttachment) => {
    if (!confirm(`Remove "${att.title}" from this ${docType === 'invoices' ? 'invoice' : 'estimate'}?`)) return
    try {
      await api.delete(`/${docType}/${documentId}/attachments/${att.id}`)
      toast.success('Attachment removed')
      onChanged?.()
    } catch (err: any) {
      toast.error('Remove failed', err?.response?.data?.message || err.message)
    }
  }

  const openColabPreview = (att: DocumentAttachment) => {
    if (!att.colab_project_slug || !att.colab_file_id) return
    const synthFile: ColabFile = {
      id: att.colab_file_id,
      sourceType: att.colab_source_type === 'external' ? 'external' : 'upload',
      title: att.title,
      category: 'General',
      originalName: att.file_name || att.title,
      mimeType: att.mime_type || undefined,
      sizeBytes: att.size_bytes,
      externalUrl: att.external_url || undefined,
      role: 'owner',
      author: 'Colab',
      createdAt: att.created_at || new Date().toISOString(),
      contentUrl: `/api/v1/colab/projects/${att.colab_project_slug}/files/${att.colab_file_id}/content`,
      downloadUrl: `/api/v1/colab/projects/${att.colab_project_slug}/files/${att.colab_file_id}/content?download=1`,
      previewUrl: `/api/v1/colab/projects/${att.colab_project_slug}/files/${att.colab_file_id}/preview`,
    }
    setPreviewTarget({ slug: att.colab_project_slug, file: synthFile })
  }

  const totalCount = isLive ? attachments.length : pendingUploads.length + pendingColab.length

  return (
    <Card className={compact ? 'p-4 sm:p-5 space-y-3.5' : 'p-5 sm:p-6 space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Paperclip className="w-4 h-4 text-brand shrink-0" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
            Attached &amp; Linked Files ({totalCount})
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const input = e.currentTarget
              void handleFilePick(input.files, () => {
                input.value = ''
              })
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Upload File'}
          </Button>
          {user?.role!=='billing'&&colabStatus.connected && (
            <Button
              type="button"
              size="sm"
              variant={pickerOpen ? 'primary' : 'outline'}
              onClick={() => setPickerOpen((v) => !v)}
            >
              <FolderKanban className="w-3.5 h-3.5" /> Link from Colab
            </Button>
          )}
        </div>
      </div>

      {/* Colab File Picker Drawer */}
      {pickerOpen && colabStatus.connected && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Select a file from Hookitup Colab
            </div>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <select
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
          >
            <option value="">Choose Colab project...</option>
            {colabProjects.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.name}{p.businessName ? ` (${p.businessName})` : ''}
              </option>
            ))}
          </select>

          {loadingColabFiles ? (
            <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading project files...
            </div>
          ) : colabFiles.length === 0 ? (
            <div className="py-3 text-center text-xs text-slate-400">
              {selectedSlug ? 'No files in this Colab project.' : 'Pick a project above.'}
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-700/70 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              {colabFiles.map((f) => {
                const already = isColabFileLinked(selectedSlug, f.id)
                return (
                  <div key={f.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{f.title}</div>
                      <div className="text-[11px] text-slate-400">
                        {f.category} · {f.sourceType === 'external' ? f.providerLabel || 'Cloud Link' : formatBytes(f.sizeBytes)}
                      </div>
                    </div>
                    {already ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px] font-semibold shrink-0">
                        Linked
                      </span>
                    ) : (
                      <Button type="button" size="sm" variant="outline" onClick={() => handleLinkColabFile(f)}>
                        <Link2 className="w-3 h-3" /> Link
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Existing Live Attachments */}
      {isLive && attachments.length === 0 && (
        <p className="text-xs text-slate-400">
          No files attached yet. Upload a file or link one from Hookitup Colab.
        </p>
      )}
      {isLive && attachments.length > 0 && (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {attachments.map((att) => (
            <div key={att.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                        att.source === 'colab'
                          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {att.source === 'colab' ? 'Colab' : 'Upload'}
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {att.title}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {att.source === 'colab'
                      ? `${att.colab_project_slug}${att.size_bytes ? ` · ${formatBytes(att.size_bytes)}` : ''}`
                      : formatBytes(att.size_bytes)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {att.source === 'colab' ? (
                  <button
                    type="button"
                    onClick={() => openColabPreview(att)}
                    aria-label={`Preview ${att.title}`}
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-brand transition-colors cursor-pointer"
                    title="Preview in Colab Viewer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <a
                    href={att.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${att.title}`}
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                    title="Open"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {!(att.source === 'colab' && att.colab_source_type === 'external') && (
                  <a
                    href={`${att.downloadUrl}?download=1`}
                    download={att.file_name || att.title}
                    aria-label={`Download ${att.title}`}
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                    title="Download"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteLive(att)}
                  aria-label={`Remove ${att.title}`}
                  className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"
                  title="Remove"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pending Queue on Create Mode */}
      {!isLive && (
        <div className="space-y-2">
          {pendingUploads.length === 0 && pendingColab.length === 0 ? (
            <p className="text-xs text-slate-400">
              Optionally attach files or link Colab documents; they will be attached as soon as you save.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingUploads.map((f, idx) => (
                <div key={`up-${idx}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      Upload
                    </span>
                    <span className="font-semibold truncate">{f.name}</span>
                    <span className="text-slate-400 shrink-0">{formatBytes(f.size)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onPendingChange?.({
                        uploads: pendingUploads.filter((_, i) => i !== idx),
                        colabFiles: pendingColab,
                      })
                    }
                    className="p-1 text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {pendingColab.map((c, idx) => (
                <div key={`col-${idx}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                      Colab
                    </span>
                    <span className="font-semibold truncate">{c.title}</span>
                    <span className="text-slate-400 shrink-0">{c.colab_project_slug}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onPendingChange?.({
                        uploads: pendingUploads,
                        colabFiles: pendingColab.filter((_, i) => i !== idx),
                      })
                    }
                    className="p-1 text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {previewTarget && (
        <ColabDocumentViewerModal
          slug={previewTarget.slug}
          files={[previewTarget.file]}
          fileId={previewTarget.file.id}
          canWrite={false}
          onClose={() => setPreviewTarget(null)}
          onSelectFile={() => {}}
          onUpdated={() => {}}
          onDeleted={() => {}}
        />
      )}
    </Card>
  )
}
