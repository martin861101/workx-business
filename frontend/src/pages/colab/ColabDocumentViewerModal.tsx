import React, { useEffect, useMemo, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Save,
  Search,
  Trash2,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { ColabFile, ColabFilePreview } from '../../types'
import {
  buildColabMediaUrl,
  COLAB_FILE_CATEGORIES,
  formatBytes,
  formatDateTimeShort,
} from './colabUtils'
import { Button } from '../../components/ui/Primitives'

function renderInlineMarkdown(text: string) {
  const tokens: React.ReactNode[] = []
  let rest = String(text || '')
  let key = 0

  while (rest.length > 0) {
    const codeMatch = rest.match(/^`([^`]+)`/)
    if (codeMatch) {
      tokens.push(
        <code key={key++} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-mono">
          {codeMatch[1]}
        </code>
      )
      rest = rest.slice(codeMatch[0].length)
      continue
    }
    const linkMatch = rest.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/)
    if (linkMatch) {
      tokens.push(
        <a
          key={key++}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand underline hover:opacity-80"
        >
          {linkMatch[1]}
        </a>
      )
      rest = rest.slice(linkMatch[0].length)
      continue
    }
    const boldMatch = rest.match(/^\*\*([^*]+)\*\*/)
    if (boldMatch) {
      tokens.push(<strong key={key++}>{boldMatch[1]}</strong>)
      rest = rest.slice(boldMatch[0].length)
      continue
    }
    const italMatch = rest.match(/^(?:\*([^*]+)\*|_([^_]+)_)/)
    if (italMatch) {
      tokens.push(<em key={key++}>{italMatch[1] || italMatch[2]}</em>)
      rest = rest.slice(italMatch[0].length)
      continue
    }
    const nextIdx = rest.slice(1).search(/[`[*_]/)
    if (nextIdx === -1) {
      tokens.push(rest)
      break
    }
    tokens.push(rest.slice(0, nextIdx + 1))
    rest = rest.slice(nextIdx + 1)
  }
  return tokens
}

function SafeMarkdownView({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
    const out: any[] = []
    let i = 0

    while (i < lines.length) {
      const line = lines[i]
      if (line.trim().startsWith('```')) {
        const codeLines: string[] = []
        i++
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i])
          i++
        }
        i++
        out.push({ type: 'code', content: codeLines.join('\n') })
        continue
      }
      if (!line.trim()) {
        i++
        continue
      }
      if (/^(\*\s*\*\s*\*|-{3,}|_{3,})\s*$/.test(line.trim())) {
        out.push({ type: 'hr' })
        i++
        continue
      }
      const hMatch = line.match(/^(#{1,6})\s+(.*)$/)
      if (hMatch) {
        out.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2] })
        i++
        continue
      }
      if (line.trimStart().startsWith('>')) {
        const qLines: string[] = []
        while (i < lines.length && lines[i].trimStart().startsWith('>')) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''))
          i++
        }
        out.push({ type: 'blockquote', text: qLines.join('\n') })
        continue
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
          i++
        }
        out.push({ type: 'ul', items })
        continue
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = []
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
          i++
        }
        out.push({ type: 'ol', items })
        continue
      }
      const pLines: string[] = []
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trimStart().startsWith('>') &&
        !/^(\*\s*\*\s*\*|-{3,}|_{3,})\s*$/.test(lines[i].trim())
      ) {
        pLines.push(lines[i])
        i++
      }
      out.push({ type: 'p', text: pLines.join(' ') })
    }
    return out
  }, [text])

  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-800 dark:text-slate-200 max-w-3xl mx-auto">
      {blocks.map((b, idx) => {
        if (b.type === 'hr') return <hr key={idx} className="border-slate-200 dark:border-slate-700" />
        if (b.type === 'code') {
          return (
            <pre key={idx} className="p-4 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto font-mono">
              <code>{b.content}</code>
            </pre>
          )
        }
        if (b.type === 'heading') {
          const sizes = ['text-xl', 'text-lg', 'text-base', 'text-sm', 'text-xs', 'text-xs']
          return (
            <div key={idx} className={`font-bold pt-2 ${sizes[b.level - 1] || 'text-sm'}`}>
              {renderInlineMarkdown(b.text)}
            </div>
          )
        }
        if (b.type === 'blockquote') {
          return (
            <blockquote key={idx} className="border-l-4 border-brand pl-4 italic text-slate-600 dark:text-slate-300">
              {renderInlineMarkdown(b.text)}
            </blockquote>
          )
        }
        if (b.type === 'ul') {
          return (
            <ul key={idx} className="list-disc pl-6 space-y-1">
              {b.items.map((it: string, j: number) => (
                <li key={j}>{renderInlineMarkdown(it)}</li>
              ))}
            </ul>
          )
        }
        if (b.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal pl-6 space-y-1">
              {b.items.map((it: string, j: number) => (
                <li key={j}>{renderInlineMarkdown(it)}</li>
              ))}
            </ol>
          )
        }
        return <p key={idx}>{renderInlineMarkdown(b.text)}</p>
      })}
    </div>
  )
}

export function ColabDocumentViewerModal({
  slug,
  files,
  fileId,
  canWrite,
  onClose,
  onSelectFile,
  onUpdated,
  onDeleted,
}: {
  slug: string
  files: ColabFile[]
  fileId: number | null
  canWrite: boolean
  onClose: () => void
  onSelectFile: (id: number) => void
  onUpdated: () => void
  onDeleted: (file: ColabFile) => void
}) {
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<ColabFilePreview | null>(null)
  const [liveFile, setLiveFile] = useState<ColabFile | null>(null)
  const [tableSearch, setTableSearch] = useState('')
  const [wordWrap, setWordWrap] = useState(true)
  const [imgZoom, setImgZoom] = useState(1)
  const [editingMeta, setEditingMeta] = useState(false)
  const [metaDraft, setMetaDraft] = useState({ title: '', category: 'General', description: '' })
  const [savingMeta, setSavingMeta] = useState(false)

  const currentIdx = files.findIndex((f) => f.id === fileId)
  const file = liveFile || (currentIdx >= 0 ? files[currentIdx] : null)

  useEffect(() => {
    if (!fileId) {
      setLiveFile(null)
      setPreview(null)
      return
    }
    setLoading(true)
    setError('')
    setLiveFile(null)
    setPreview(null)
    setTableSearch('')
    setImgZoom(1)
    setEditingMeta(false)
    api
      .get(`/colab/projects/${encodeURIComponent(slug)}/files/${fileId}/preview`)
      .then((res) => {
        setLiveFile(res.data.file)
        setPreview(res.data.preview)
        setMetaDraft({
          title: res.data.file?.title || '',
          category: res.data.file?.category || 'General',
          description: res.data.file?.description || '',
        })
      })
      .catch((err) => {
        setError(err?.response?.data?.message || err.message || 'Unable to load preview.')
      })
      .finally(() => setLoading(false))
  }, [slug, fileId])

  useEffect(() => {
    if (!fileId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fileId, onClose])

  const filteredTableRows = useMemo(() => {
    if (!preview || preview.kind !== 'table') return []
    const q = tableSearch.trim().toLowerCase()
    const rows = preview.rows || []
    if (!q) return rows
    return rows.filter((r) => r.some((cell) => String(cell).toLowerCase().includes(q)))
  }, [preview, tableSearch])

  if (!fileId) return null

  const saveMeta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return
    setSavingMeta(true)
    try {
      const res = await api.patch(`/colab/projects/${encodeURIComponent(slug)}/files/${file.id}`, metaDraft)
      setLiveFile(res.data.file)
      setEditingMeta(false)
      onUpdated()
      toast.success('File details updated')
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    } finally {
      setSavingMeta(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={file?.title || 'Document Preview'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-6 bg-slate-950/75 backdrop-blur-[3px]"
    >
      <div className="modal-enter w-full max-w-6xl h-[92dvh] sm:h-[90vh] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-soft text-brand-soft flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {file?.title || 'Document Preview'}
              </h3>
              {file && (
                <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                  <span>{file.category}</span>
                  <span>·</span>
                  <span>{file.sourceType === 'external' ? file.providerLabel || 'Cloud Link' : formatBytes(file.sizeBytes)}</span>
                  <span>·</span>
                  <span>By {file.author} ({file.role === 'client' ? 'Client' : 'Developer'})</span>
                  <span>·</span>
                  <span>{formatDateTimeShort(file.createdAt)}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {files.length > 1 && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onSelectFile(files[(currentIdx - 1 + files.length) % files.length].id)}
                  title="Previous file"
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onSelectFile(files[(currentIdx + 1) % files.length].id)}
                  title="Next file"
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </>
            )}
            {canWrite && file && (
              <Button size="sm" variant="outline" onClick={() => setEditingMeta((v) => !v)}>
                <Pencil className="w-3.5 h-3.5" /> Edit
              </Button>
            )}
            {file?.sourceType === 'external' && file.externalUrl && (
              <a href={file.externalUrl} target="_blank" rel="noreferrer">
                <Button size="sm" variant="outline">
                  <ExternalLink className="w-3.5 h-3.5" /> Open Original
                </Button>
              </a>
            )}
            {file?.sourceType === 'upload' && (
              <a href={buildColabMediaUrl(file.downloadUrl)} download={file.originalName || file.title}>
                <Button size="sm" variant="outline">
                  <Download className="w-3.5 h-3.5" /> Download
                </Button>
              </a>
            )}
            {canWrite && file && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  onDeleted(file)
                  onClose()
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Edit Metadata Form */}
        {editingMeta && file && (
          <form
            onSubmit={saveMeta}
            className="px-5 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Title</label>
              <input
                value={metaDraft.title}
                onChange={(e) => setMetaDraft({ ...metaDraft, title: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Category</label>
              <input
                list="workx-colab-doc-cat-list"
                value={metaDraft.category}
                onChange={(e) => setMetaDraft({ ...metaDraft, category: e.target.value })}
                placeholder="Type or choose category..."
                maxLength={50}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <datalist id="workx-colab-doc-cat-list">
                {COLAB_FILE_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Description</label>
              <input
                value={metaDraft.description}
                onChange={(e) => setMetaDraft({ ...metaDraft, description: e.target.value })}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={savingMeta}>
                <Save className="w-3.5 h-3.5" /> {savingMeta ? 'Saving...' : 'Save'}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditingMeta(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto overscroll-contain bg-slate-50 dark:bg-slate-950 p-3.5 sm:p-6">
          {loading && (
            <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading preview...
            </div>
          )}

          {!loading && error && (
            <div className="max-w-md mx-auto mt-12 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-center space-y-2">
              <div className="text-sm font-bold text-rose-600">Preview Unavailable</div>
              <p className="text-xs text-slate-500">{error}</p>
            </div>
          )}

          {!loading && !error && preview?.kind === 'pdf' && (
            <div className="h-full flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                <span className="text-slate-500">
                  If the embedded PDF does not display on your device, open it directly in a new tab.
                </span>
                <a href={buildColabMediaUrl(preview.contentUrl)} target="_blank" rel="noreferrer">
                  <Button size="sm" variant="outline">
                    <ExternalLink className="w-3.5 h-3.5" /> Open PDF in New Tab
                  </Button>
                </a>
              </div>
              <iframe
                src={buildColabMediaUrl(preview.contentUrl)}
                title={file?.title || 'PDF Preview'}
                className="w-full flex-1 min-h-[64vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
              />
            </div>
          )}

          {!loading && !error && preview?.kind === 'embed' && (
            <div className="h-full flex flex-col gap-3">
              {preview.canEmbed && preview.embedUrl ? (
                <iframe
                  src={preview.embedUrl}
                  title={file?.title || 'Embedded Document'}
                  className="w-full flex-1 min-h-[66vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                  allow="fullscreen"
                />
              ) : (
                <div className="max-w-md mx-auto mt-12 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                  <div className="text-sm font-bold">{preview.providerLabel || 'External Link'}</div>
                  <p className="text-xs text-slate-500">
                    This provider cannot be embedded in a frame. Open it directly in a new tab.
                  </p>
                  <a href={preview.originalUrl || file?.externalUrl} target="_blank" rel="noreferrer">
                    <Button size="sm"><ExternalLink className="w-4 h-4" /> Open Document</Button>
                  </a>
                </div>
              )}
            </div>
          )}

          {!loading && !error && preview?.kind === 'html' && (
            <div className="max-w-4xl mx-auto p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 prose prose-sm dark:prose-invert max-w-none">
              <div dangerouslySetInnerHTML={{ __html: preview.html || '' }} />
            </div>
          )}

          {!loading && !error && preview?.kind === 'markdown' && (
            <div className="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <SafeMarkdownView text={preview.text || ''} />
            </div>
          )}

          {!loading && !error && (preview?.kind === 'code' || preview?.kind === 'text') && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-400">{preview.language || 'text'}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setWordWrap((w) => !w)}>
                    <WrapText className="w-3.5 h-3.5" /> {wordWrap ? 'No wrap' : 'Wrap'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      navigator.clipboard.writeText(preview.text || '')
                      toast.success('Copied to clipboard')
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </Button>
                </div>
              </div>
              <pre
                className={`p-4 text-xs font-mono overflow-auto max-h-[68vh] ${
                  wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                }`}
              >
                {preview.text || ''}
              </pre>
            </div>
          )}

          {!loading && !error && preview?.kind === 'table' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="p-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter rows..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="text-xs text-slate-400">
                  {filteredTableRows.length} of {preview.totalRows ?? filteredTableRows.length} rows
                  {preview.truncated ? ' (truncated)' : ''}
                </div>
              </div>
              <div className="overflow-auto max-h-[65vh]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                    <tr>
                      {(preview.headers || []).map((h, i) => (
                        <th key={i} className="text-left py-2 px-3 font-semibold border-b border-slate-200 dark:border-slate-700">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredTableRows.map((row, ri) => (
                      <tr key={ri} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        {row.map((cell, ci) => (
                          <td key={ci} className="py-1.5 px-3 whitespace-nowrap max-w-[260px] truncate">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!loading && !error && preview?.kind === 'image' && (
            <div className="h-full flex flex-col items-center justify-center gap-3">
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setImgZoom((z) => Math.max(0.5, z - 0.25))}>
                  <ZoomOut className="w-3.5 h-3.5" />
                </Button>
                <span className="text-xs font-semibold self-center">{Math.round(imgZoom * 100)}%</span>
                <Button size="sm" variant="outline" onClick={() => setImgZoom((z) => Math.min(3, z + 0.25))}>
                  <ZoomIn className="w-3.5 h-3.5" />
                </Button>
              </div>
              <div className="overflow-auto max-h-[66vh] max-w-full p-2">
                <img
                  src={buildColabMediaUrl(preview.contentUrl)}
                  alt={file?.title || 'Preview'}
                  style={{ transform: `scale(${imgZoom})`, transformOrigin: 'center' }}
                  className="max-w-full rounded-xl shadow-lg transition-transform"
                />
              </div>
            </div>
          )}

          {!loading && !error && preview?.kind === 'download' && (
            <div className="max-w-md mx-auto mt-12 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <div className="text-sm font-bold">{file?.originalName || file?.title}</div>
              <p className="text-xs text-slate-500">
                {preview.message || 'Browser preview is not available for this binary format.'}
              </p>
              {file && (
                <a href={buildColabMediaUrl(file.downloadUrl)} download={file.originalName || file.title}>
                  <Button size="sm"><Download className="w-4 h-4" /> Download File</Button>
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
