import React, { useRef, useState } from 'react'
import { FileText, Link2, Upload, X } from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomHubItemKind } from '../../types'
import { Button, Input, Modal, Select, Textarea } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'
import { formatBytes } from '../colab/colabUtils'

export function ImportHubItemModal({
  open,
  customers,
  onClose,
  onImported,
}: {
  open: boolean
  customers: Customer[]
  onClose: () => void
  onImported: (itemId?: number) => void
}) {
  const toast = useToast()
  const [mode, setMode] = useState<'zoom_id' | 'note'>('zoom_id')
  const [submitting, setSubmitting] = useState(false)

  // Zoom URL / File ID fields
  const [zoomUrlOrId, setZoomUrlOrId] = useState('')
  const [zoomKind, setZoomKind] = useState<'auto' | 'canvas' | 'note' | 'whiteboard' | 'clip'>('auto')
  const [zoomTitle, setZoomTitle] = useState('')

  // Manual Note / Upload fields
  const [noteTitle, setNoteTitle] = useState('')
  const [noteKind, setNoteKind] = useState<ZoomHubItemKind>('note')
  const [noteContent, setNoteContent] = useState('')
  const [noteWebUrl, setNoteWebUrl] = useState('')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Shared optional associations
  const [customerId, setCustomerId] = useState('')
  const [linkedProject, setLinkedProject] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })

  const resetForm = () => {
    setZoomUrlOrId('')
    setZoomKind('auto')
    setZoomTitle('')
    setNoteTitle('')
    setNoteKind('note')
    setNoteContent('')
    setNoteWebUrl('')
    setUploadFile(null)
    setCustomerId('')
    setLinkedProject({ project_id: null, colab_project_slug: null, colab_project_name: null })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      if (mode === 'zoom_id') {
        if (!zoomUrlOrId.trim()) {
          toast.error('Zoom URL or File ID required')
          setSubmitting(false)
          return
        }
        const res = await api.post('/zoom/hub/import', {
          mode: 'zoom_id',
          zoom_url_or_id: zoomUrlOrId.trim(),
          item_kind: zoomKind,
          title: zoomTitle.trim() || undefined,
          customer_id: customerId ? Number(customerId) : null,
          project_id: linkedProject.project_id,
          colab_project_slug: linkedProject.colab_project_slug,
        })
        if (res.data?.warning) {
          toast.notify({
            type: 'info',
            title: 'Imported with notice',
            message: res.data.warning,
          })
        } else {
          toast.success('Imported from Zoom Canvas / Hub')
        }
        resetForm()
        onImported(res.data?.data?.id)
        onClose()
      } else {
        if (!noteTitle.trim() && !noteContent.trim() && !uploadFile) {
          toast.error('Provide a title and content or upload a file')
          setSubmitting(false)
          return
        }
        let res: any
        if (uploadFile) {
          const fd = new FormData()
          fd.append('mode', 'upload')
          fd.append('file', uploadFile, uploadFile.name)
          if (noteTitle.trim()) fd.append('title', noteTitle.trim())
          fd.append('item_kind', noteKind)
          if (noteContent.trim()) fd.append('content_text', noteContent.trim())
          if (noteWebUrl.trim()) fd.append('web_url', noteWebUrl.trim())
          if (customerId) fd.append('customer_id', customerId)
          if (linkedProject.project_id) fd.append('project_id', String(linkedProject.project_id))
          if (linkedProject.colab_project_slug) {
            fd.append('colab_project_slug', linkedProject.colab_project_slug)
          }
          res = await api.post('/zoom/hub/import', fd, {
            headers: { 'Content-Type': 'multipart/form-data' },
          })
        } else {
          res = await api.post('/zoom/hub/import', {
            mode: 'note',
            title: noteTitle.trim(),
            item_kind: noteKind,
            content_text: noteContent.trim(),
            web_url: noteWebUrl.trim() || undefined,
            customer_id: customerId ? Number(customerId) : null,
            project_id: linkedProject.project_id,
            colab_project_slug: linkedProject.colab_project_slug,
          })
        }
        toast.success(uploadFile ? 'File added to Zoom Hub' : 'Note saved to Zoom Hub')
        resetForm()
        onImported(res.data?.data?.id)
        onClose()
      }
    } catch (err: any) {
      toast.error('Import failed', err?.response?.data?.message || err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Import Canvas, Hub Item or Note" maxWidth="max-w-2xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setMode('zoom_id')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'zoom_id'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" /> Zoom URL or File ID
          </button>
          <button
            type="button"
            onClick={() => setMode('note')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              mode === 'note'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5" /> Add Note or Upload Export
          </button>
        </div>

        {mode === 'zoom_id' ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Paste a Zoom Canvas, Zoom Docs, My Notes, Whiteboard, or Clip URL (or raw Zoom File ID). Workx will fetch its metadata and Markdown/CSV content from Zoom so you can link it to projects and build AI plans from it.
            </p>
            <Input
              label="Zoom Canvas / Hub URL or File ID *"
              required
              placeholder="https://docs.zoom.us/doc/ADuV705lSXW4c6fBgQFarQ or file ID"
              value={zoomUrlOrId}
              onChange={(e) => setZoomUrlOrId(e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Item Type"
                value={zoomKind}
                onChange={(e) => setZoomKind(e.target.value as any)}
              >
                <option value="auto">Auto-detect from URL</option>
                <option value="canvas">Zoom Canvas / Doc / Sheet</option>
                <option value="note">Zoom Note / My Notes</option>
                <option value="whiteboard">Zoom Whiteboard</option>
                <option value="clip">Zoom Clip</option>
              </Select>
              <Input
                label="Display Title (optional)"
                placeholder="Auto-filled from Zoom when available"
                value={zoomTitle}
                onChange={(e) => setZoomTitle(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Capture a Zoom Note / Canvas excerpt directly or upload an exported file (MD, TXT, CSV, VTT transcript, PDF, DOCX, or screenshot up to 16 MB) to link to projects and include in AI project builds.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Input
                  label="Title"
                  placeholder="e.g. Client Discovery Canvas Notes"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                />
              </div>
              <Select
                label="Category"
                value={noteKind}
                onChange={(e) => setNoteKind(e.target.value as ZoomHubItemKind)}
              >
                <option value="note">Note / Summary</option>
                <option value="canvas">Canvas Doc</option>
                <option value="transcript">Transcript</option>
                <option value="file">File / Document</option>
              </Select>
            </div>

            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900/40">
              <input
                ref={fileRef}
                type="file"
                hidden
                accept=".md,.markdown,.txt,.csv,.json,.vtt,.html,.pdf,.docx,.png,.jpg,.jpeg,.webp,.gif"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null
                  if (f && f.size > 16 * 1024 * 1024) {
                    toast.error('File exceeds 16 MB limit')
                    return
                  }
                  setUploadFile(f)
                  e.target.value = ''
                }}
              />
              {uploadFile ? (
                <div className="flex items-center gap-2 min-w-0 flex-1 text-xs">
                  <FileText className="w-4 h-4 text-brand shrink-0" />
                  <span className="font-semibold truncate">{uploadFile.name}</span>
                  <span className="text-slate-400 shrink-0">({formatBytes(uploadFile.size)})</span>
                  <button
                    type="button"
                    onClick={() => setUploadFile(null)}
                    className="ml-auto p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <span className="text-xs text-slate-500">
                    Optional file export (MD, TXT, VTT, CSV, PDF, DOCX, image — max 16 MB)
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Upload className="w-3.5 h-3.5" /> Choose File
                  </Button>
                </>
              )}
            </div>

            <Textarea
              label="Markdown / Text Content (optional when uploading a file)"
              rows={5}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Paste Zoom Canvas notes, requirements, or meeting excerpts..."
            />

            <Input
              label="External Zoom Link (optional)"
              type="url"
              placeholder="https://docs.zoom.us/..."
              value={noteWebUrl}
              onChange={(e) => setNoteWebUrl(e.target.value)}
            />
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Link to Workx Client (optional)"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            <option value="">No client</option>
            {customers.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </Select>
          <ProjectLinkSelect
            label="Link to Project (optional)"
            customerId={customerId || null}
            value={linkedProject}
            onChange={setLinkedProject}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Importing...' : mode === 'zoom_id' ? 'Fetch & Import' : 'Save to Hub'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
