import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { ColabFile, ColabFolder } from '../../types'
import { Button, Card } from '../../components/ui/Primitives'
import { ColabDocumentViewerModal } from './ColabDocumentViewerModal'
import {
  buildColabMediaUrl,
  COLAB_FILE_CATEGORIES,
  detectExternalDocProvider,
  formatBytes,
  formatDateTimeShort,
  formatHost,
} from './colabUtils'
import { MAX_COLAB_FILE_BYTES, snapshotUploadFile } from '../../utils/uploadFile'

function getFileTypeLabel(file: ColabFile): string {
  if (file.sourceType === 'external') {
    const map: Record<string, string> = {
      google_docs: 'G-Doc',
      google_sheets: 'G-Sheet',
      google_slides: 'G-Slide',
      google_forms: 'G-Form',
      google_drive: 'Drive',
      figma: 'Figma',
      loom: 'Loom',
      external_pdf: 'PDF',
    }
    return map[file.provider || ''] || 'Link'
  }
  const ext = (file.fileExt || '').replace(/^\./, '').toUpperCase()
  return ext.slice(0, 5) || 'FILE'
}

function ShareVisibilityRadios({
  name,
  value,
  onChange,
}: {
  name: string
  value: boolean
  onChange: (shared: boolean) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-1">
      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Client Visibility:</span>
      <label
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
          !value
            ? 'border-slate-900 dark:border-white bg-slate-900 text-white dark:bg-white dark:text-slate-900'
            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
        }`}
      >
        <input
          type="radio"
          name={name}
          checked={!value}
          onChange={() => onChange(false)}
          className="sr-only"
        />
        <Lock className="w-3.5 h-3.5" />
        Private (Team only)
      </label>
      <label
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer transition ${
          value
            ? 'border-emerald-600 bg-emerald-600 text-white'
            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
        }`}
      >
        <input
          type="radio"
          name={name}
          checked={value}
          onChange={() => onChange(true)}
          className="sr-only"
        />
        <Globe className="w-3.5 h-3.5" />
        Share with client
      </label>
    </div>
  )
}

export function ColabFilesTab({
  slug,
  projectName,
  files,
  folders = [],
  canWrite,
  onRefresh,
  externalActiveFileId = null,
  onClearExternalActiveFile,
}: {
  slug: string
  projectName: string
  files: ColabFile[]
  folders?: ColabFolder[]
  canWrite: boolean
  onRefresh: () => void
  externalActiveFileId?: number | null
  onClearExternalActiveFile?: () => void
}) {
  const toast = useToast()
  const [composerMode, setComposerMode] = useState<'upload' | 'folder' | 'external' | null>(null)

  // Upload form state
  const [uploadCategory, setUploadCategory] = useState('Specs')
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploadFolderId, setUploadFolderId] = useState<string>('')
  const [uploadShared, setUploadShared] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)

  // New folder form state
  const [folderName, setFolderName] = useState('')
  const [folderCategory, setFolderCategory] = useState('General')
  const [folderParentId, setFolderParentId] = useState<string>('')
  const [folderShared, setFolderShared] = useState(false)
  const [creatingFolder, setCreatingFolder] = useState(false)

  // External link form state
  const [extUrl, setExtUrl] = useState('')
  const [extTitle, setExtTitle] = useState('')
  const [extCategory, setExtCategory] = useState('Specs')
  const [extDescription, setExtDescription] = useState('')
  const [extFolderId, setExtFolderId] = useState<string>('')
  const [extShared, setExtShared] = useState(false)
  const [addingExt, setAddingExt] = useState(false)

  // Filters & tree state
  const [roleFilter, setRoleFilter] = useState<'all' | 'owner' | 'client'>('all')
  const [catFilter, setCatFilter] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')
  const [layoutMode, setLayoutMode] = useState<'grid' | 'list'>('grid')
  const [activeFileId, setActiveFileId] = useState<number | null>(null)
  const [expandedFolders, setExpandedFolders] = useState<Record<number, boolean>>({})

  // Inline rename state for folders & files
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null)
  const [renameFolderName, setRenameFolderName] = useState('')
  const [renameFolderCategory, setRenameFolderCategory] = useState('')
  const [renamingFileId, setRenamingFileId] = useState<number | null>(null)
  const [renameFileTitle, setRenameFileTitle] = useState('')
  const [savingRename, setSavingRename] = useState(false)

  useEffect(() => {
    if (externalActiveFileId) {
      setActiveFileId(externalActiveFileId)
    }
  }, [externalActiveFileId])

  const closeViewer = () => {
    setActiveFileId(null)
    onClearExternalActiveFile?.()
  }

  const detectedProvider = useMemo(() => detectExternalDocProvider(extUrl), [extUrl])
  const ownerCount = useMemo(() => files.filter((f) => f.role === 'owner').length, [files])
  const clientCount = useMemo(() => files.filter((f) => f.role === 'client').length, [files])

  // Combine preset categories with any custom categories used on files or folders
  const allCategories = useMemo(() => {
    const seen = new Set<string>(COLAB_FILE_CATEGORIES)
    const out: string[] = [...COLAB_FILE_CATEGORIES]
    for (const f of files) {
      const c = (f.category || '').trim()
      if (c && !seen.has(c)) {
        seen.add(c)
        out.push(c)
      }
    }
    for (const fl of folders) {
      const c = (fl.category || '').trim()
      if (c && !seen.has(c)) {
        seen.add(c)
        out.push(c)
      }
    }
    return out
  }, [files, folders])

  // Build readable folder path options for dropdowns
  const folderOptions = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]))
    const pathOf = (f: ColabFolder): string => {
      const parts = [f.name]
      let cur = f.parentId ? byId.get(f.parentId) : undefined
      let guard = 0
      while (cur && guard++ < 12) {
        parts.unshift(cur.name)
        cur = cur.parentId ? byId.get(cur.parentId) : undefined
      }
      return parts.join(' / ')
    }
    return folders
      .map((f) => ({ id: f.id, label: pathOf(f) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [folders])

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return files.filter((f) => {
      if (roleFilter !== 'all' && f.role !== roleFilter) return false
      if (catFilter !== 'All' && f.category !== catFilter) return false
      if (q) {
        const hay = `${f.title} ${f.originalName} ${f.description} ${f.category} ${f.author} ${f.providerLabel}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [files, roleFilter, catFilter, searchQuery])

  const isFiltering = Boolean(searchQuery.trim() || roleFilter !== 'all' || catFilter !== 'All')

  const folderTreeMaps = useMemo(() => {
    const childrenByParent = new Map<number | null, ColabFolder[]>()
    for (const f of folders) {
      const pid = f.parentId ?? null
      const arr = childrenByParent.get(pid) || []
      arr.push(f)
      childrenByParent.set(pid, arr)
    }
    const filesByFolder = new Map<number | null, ColabFile[]>()
    for (const file of filteredFiles) {
      const fid = file.folderId ?? null
      const arr = filesByFolder.get(fid) || []
      arr.push(file)
      filesByFolder.set(fid, arr)
    }
    const countDescendantFiles = (folderId: number): number => {
      let total = (filesByFolder.get(folderId) || []).length
      for (const child of childrenByParent.get(folderId) || []) {
        total += countDescendantFiles(child.id)
      }
      return total
    }
    const folderMatchesFilter = (folder: ColabFolder): boolean => {
      if (!isFiltering) return true
      if (countDescendantFiles(folder.id) > 0) return true
      const q = searchQuery.trim().toLowerCase()
      if (catFilter !== 'All' && folder.category !== catFilter) return false
      if (q && `${folder.name} ${folder.category}`.toLowerCase().includes(q)) return true
      return !q && roleFilter === 'all' && catFilter === folder.category
    }
    return { childrenByParent, filesByFolder, countDescendantFiles, folderMatchesFilter }
  }, [folders, filteredFiles, isFiltering, searchQuery, roleFilter, catFilter])

  const toggleFolder = (id: number) => {
    setExpandedFolders((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const allExpanded = folders.length > 0 && folders.every((f) => expandedFolders[f.id])
  const toggleAllFolders = () => {
    if (allExpanded) {
      setExpandedFolders({})
    } else {
      const next: Record<number, boolean> = {}
      for (const f of folders) next[f.id] = true
      setExpandedFolders(next)
    }
  }

  const handleFileUpload = async (
    fileList: FileList | File[],
    resetInput?: () => void,
    preserveFolderHierarchy = false
  ) => {
    const rawList = [...fileList]
    if (rawList.length === 0) {
      resetInput?.()
      return
    }
    setUploading(true)
    try {
      const items: Array<{ file: File; relPath: string }> = []
      for (let i = 0; i < rawList.length; i++) {
        const raw = rawList[i] as File & { webkitRelativePath?: string }
        setUploadProgress(`Preparing ${i + 1} of ${rawList.length}: ${raw.name}`)
        const snapped = await snapshotUploadFile(raw, MAX_COLAB_FILE_BYTES)
        items.push({ file: snapped, relPath: raw.webkitRelativePath || '' })
      }
      resetInput?.()

      // Build folder cache if uploading a folder via webkitdirectory
      const folderCache = new Map<string, number>()
      const existingByParentAndName = new Map<string, number>()
      for (const f of folders) {
        existingByParentAndName.set(`${f.parentId ?? 'root'}::${f.name.toLowerCase()}`, f.id)
      }

      const ensureFolderPath = async (segments: string[], baseParentId: number | null): Promise<number | null> => {
        let parentId = baseParentId
        let pathKey = baseParentId ? String(baseParentId) : 'root'
        for (const seg of segments) {
          const clean = seg.trim()
          if (!clean) continue
          pathKey += '/' + clean.toLowerCase()
          if (folderCache.has(pathKey)) {
            parentId = folderCache.get(pathKey)!
            continue
          }
          const existingKey = `${parentId ?? 'root'}::${clean.toLowerCase()}`
          if (existingByParentAndName.has(existingKey)) {
            parentId = existingByParentAndName.get(existingKey)!
            folderCache.set(pathKey, parentId)
            continue
          }
          setUploadProgress(`Creating folder: ${clean}`)
          const res = await api.post(`/colab/projects/${encodeURIComponent(slug)}/folders`, {
            name: clean,
            parentId,
            category: uploadCategory.trim() || 'General',
            shared: uploadShared,
          })
          const createdId = Number(res.data?.folder?.id)
          if (createdId) {
            parentId = createdId
            folderCache.set(pathKey, createdId)
            existingByParentAndName.set(existingKey, createdId)
            setExpandedFolders((prev) => ({ ...prev, [createdId]: true }))
          }
        }
        return parentId
      }

      const baseFolderId = uploadFolderId ? Number(uploadFolderId) : null
      for (let i = 0; i < items.length; i++) {
        const { file, relPath } = items[i]
        let targetFolderId = baseFolderId
        if (preserveFolderHierarchy && relPath.includes('/')) {
          const segs = relPath.split('/').slice(0, -1)
          targetFolderId = await ensureFolderPath(segs, baseFolderId)
        }
        setUploadProgress(`Uploading ${i + 1} of ${items.length}: ${file.name}`)
        const fd = new FormData()
        fd.append('file', file, file.name)
        fd.append('category', uploadCategory.trim() || 'General')
        fd.append('shared', uploadShared ? 'true' : 'false')
        if (targetFolderId) fd.append('folderId', String(targetFolderId))
        if (items.length === 1 && uploadTitle.trim()) fd.append('title', uploadTitle.trim())
        if (uploadDescription.trim()) fd.append('description', uploadDescription.trim())
        await api.post(`/colab/projects/${encodeURIComponent(slug)}/files`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      }

      if (baseFolderId) {
        setExpandedFolders((prev) => ({ ...prev, [baseFolderId]: true }))
      }
      setUploadTitle('')
      setUploadDescription('')
      setComposerMode(null)
      onRefresh()
      toast.success(
        `Uploaded ${items.length} file${items.length === 1 ? '' : 's'}${uploadShared ? ' (shared with client)' : ''}`
      )
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message || err.message)
    } finally {
      resetInput?.()
      setUploading(false)
      setUploadProgress('')
    }
  }

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!folderName.trim()) return
    setCreatingFolder(true)
    try {
      const parentId = folderParentId ? Number(folderParentId) : null
      const res = await api.post(`/colab/projects/${encodeURIComponent(slug)}/folders`, {
        name: folderName.trim(),
        category: folderCategory.trim() || 'General',
        parentId,
        shared: folderShared,
      })
      const createdId = Number(res.data?.folder?.id)
      setExpandedFolders((prev) => ({
        ...prev,
        ...(parentId ? { [parentId]: true } : {}),
        ...(createdId ? { [createdId]: true } : {}),
      }))
      setFolderName('')
      setComposerMode(null)
      onRefresh()
      toast.success(`Folder "${folderName.trim()}" created`)
    } catch (err: any) {
      toast.error('Failed to create folder', err?.response?.data?.message || err.message)
    } finally {
      setCreatingFolder(false)
    }
  }

  const handleToggleFolderShare = async (folder: ColabFolder) => {
    const nextShared = !folder.shared
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/folders/${folder.id}`, {
        shared: nextShared,
        applyShareToFiles: true,
      })
      onRefresh()
      toast.success(
        nextShared
          ? `"${folder.name}" and its files are now shared with clients`
          : `"${folder.name}" set to team-only`
      )
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    }
  }

  const startRenameFolder = (folder: ColabFolder) => {
    setRenamingFileId(null)
    setRenamingFolderId(folder.id)
    setRenameFolderName(folder.name)
    setRenameFolderCategory(folder.category || 'General')
  }

  const submitRenameFolder = async (folder: ColabFolder, e?: React.FormEvent) => {
    e?.preventDefault()
    const cleanName = renameFolderName.trim()
    if (!cleanName) return
    setSavingRename(true)
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/folders/${folder.id}`, {
        name: cleanName,
        category: renameFolderCategory.trim() || folder.category || 'General',
      })
      setRenamingFolderId(null)
      onRefresh()
      toast.success(`Folder renamed to "${cleanName}"`)
    } catch (err: any) {
      toast.error('Rename failed', err?.response?.data?.message || err.message)
    } finally {
      setSavingRename(false)
    }
  }

  const startRenameFile = (file: ColabFile) => {
    setRenamingFolderId(null)
    setRenamingFileId(file.id)
    setRenameFileTitle(file.title)
  }

  const submitRenameFile = async (file: ColabFile, e?: React.FormEvent) => {
    e?.preventDefault()
    const cleanTitle = renameFileTitle.trim()
    if (!cleanTitle) return
    setSavingRename(true)
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/files/${file.id}`, {
        title: cleanTitle,
      })
      setRenamingFileId(null)
      onRefresh()
      toast.success(`File renamed to "${cleanTitle}"`)
    } catch (err: any) {
      toast.error('Rename failed', err?.response?.data?.message || err.message)
    } finally {
      setSavingRename(false)
    }
  }

  const handleDeleteFolder = async (folder: ColabFolder) => {
    if (
      !confirm(
        `Delete folder "${folder.name}"? Files and subfolders inside will be moved up one level (nothing will be lost).`
      )
    ) {
      return
    }
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/folders/${folder.id}`)
      onRefresh()
      toast.success(`Deleted folder "${folder.name}"`)
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const handleAddExternal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!extUrl.trim()) return
    setAddingExt(true)
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/files`, {
        source: 'external',
        url: extUrl.trim(),
        title: extTitle.trim(),
        category: extCategory.trim() || 'General',
        description: extDescription.trim(),
        folderId: extFolderId ? Number(extFolderId) : null,
        shared: extShared,
      })
      if (extFolderId) {
        setExpandedFolders((prev) => ({ ...prev, [Number(extFolderId)]: true }))
      }
      setExtUrl('')
      setExtTitle('')
      setExtDescription('')
      setComposerMode(null)
      onRefresh()
      toast.success(`Cloud document linked${extShared ? ' (shared with client)' : ''}`)
    } catch (err: any) {
      toast.error('Link failed', err?.response?.data?.message || err.message)
    } finally {
      setAddingExt(false)
    }
  }

  function shareButton(file: ColabFile) {
    if (!canWrite) return null
    return (
      <button
        type="button"
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
          file.shared
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100'
            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-brand-soft hover:text-brand'
        }`}
        onClick={async (e) => {
          e.stopPropagation()
          try {
            await api.patch(`/colab/projects/${encodeURIComponent(slug)}/files/${file.id}`, {
              shared: !file.shared,
            })
            onRefresh()
            toast.success(!file.shared ? 'Shared with client' : 'Set to private (team only)')
          } catch {
            toast.error('Sharing change failed')
          }
        }}
        title={file.shared ? 'Visible on client portal — click to make private' : 'Team only — click to share with client'}
      >
        {file.shared ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
        {file.shared ? 'Shared' : 'Private'}
      </button>
    )
  }

  const handleDeleteFile = async (file: ColabFile) => {
    if (!confirm(`Delete "${file.title}"?`)) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/files/${file.id}`)
      onRefresh()
      toast.success(`Deleted "${file.title}"`)
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const renderFilesCollection = (list: ColabFile[]) => {
    if (list.length === 0) return null
    if (layoutMode === 'grid') {
      return (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {list.map((f) => (
            <Card key={f.id} className="p-4 flex flex-col justify-between gap-3 hover:border-brand/50 transition">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase bg-brand-soft text-brand-soft">
                      {getFileTypeLabel(f)}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {f.category}
                    </span>
                  </div>
                  {shareButton(f)}
                </div>
                {renamingFileId === f.id ? (
                  <form
                    onSubmit={(e) => submitRenameFile(f, e)}
                    className="flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      value={renameFileTitle}
                      onChange={(e) => setRenameFileTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingFileId(null)
                      }}
                      maxLength={160}
                      className="flex-1 min-w-0 rounded-lg border border-brand bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold"
                      placeholder="File name..."
                    />
                    <button
                      type="submit"
                      disabled={savingRename || !renameFileTitle.trim()}
                      className="p-1.5 rounded-lg bg-brand text-white hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
                      title="Save name"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingFileId(null)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer shrink-0"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveFileId(f.id)}
                    className="text-left font-bold text-sm text-slate-900 dark:text-white hover:text-brand line-clamp-2 cursor-pointer"
                  >
                    {f.title}
                  </button>
                )}
                {f.description && <p className="text-xs text-slate-500 line-clamp-2">{f.description}</p>}
                <div className="text-[11px] text-slate-400 flex flex-wrap gap-1.5">
                  <span>{f.sourceType === 'external' ? formatHost(f.externalUrl) : formatBytes(f.sizeBytes)}</span>
                  <span>·</span>
                  <span>{f.author}</span>
                  <span>·</span>
                  <span>{formatDateTimeShort(f.createdAt)}</span>
                </div>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                <Button size="sm" variant="outline" onClick={() => setActiveFileId(f.id)}>
                  <Eye className="w-3.5 h-3.5" /> Preview
                </Button>
                <div className="flex items-center gap-1">
                  {f.sourceType === 'external' && f.externalUrl ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(f.externalUrl || '')
                          toast.success('URL copied')
                        }}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                        title="Copy URL"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={f.externalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                        title="Open external link"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </>
                  ) : (
                    <a
                      href={buildColabMediaUrl(f.downloadUrl)}
                      download={f.originalName || f.title}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                      title="Download"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  )}
                  {canWrite && (
                    <>
                      <button
                        type="button"
                        onClick={() => startRenameFile(f)}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                        title="Rename file"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFile(f)}
                        className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )
    }

    return (
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-800 text-left text-xs uppercase text-slate-400">
              <th className="py-3 px-4">Type</th>
              <th className="py-3 px-4">Title</th>
              <th className="py-3 px-4">Category</th>
              <th className="py-3 px-4">Visibility</th>
              <th className="py-3 px-4">Author</th>
              <th className="py-3 px-4">Size / Source</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {list.map((f) => (
              <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4">
                  <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase bg-brand-soft text-brand-soft">
                    {getFileTypeLabel(f)}
                  </span>
                </td>
                <td className="py-3 px-4">
                  {renamingFileId === f.id ? (
                    <form
                      onSubmit={(e) => submitRenameFile(f, e)}
                      className="flex items-center gap-1.5 max-w-sm"
                    >
                      <input
                        autoFocus
                        value={renameFileTitle}
                        onChange={(e) => setRenameFileTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setRenamingFileId(null)
                        }}
                        maxLength={160}
                        className="flex-1 min-w-0 rounded-lg border border-brand bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold"
                      />
                      <button
                        type="submit"
                        disabled={savingRename || !renameFileTitle.trim()}
                        className="p-1 rounded-lg bg-brand text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        title="Save name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingFileId(null)}
                        className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveFileId(f.id)}
                        className="font-semibold text-left hover:text-brand cursor-pointer"
                      >
                        {f.title}
                      </button>
                      {f.description && <div className="text-xs text-slate-400 truncate max-w-md">{f.description}</div>}
                    </>
                  )}
                </td>
                <td className="py-3 px-4 text-xs text-slate-500">{f.category}</td>
                <td className="py-3 px-4">{shareButton(f)}</td>
                <td className="py-3 px-4 text-xs text-slate-500">{f.author}</td>
                <td className="py-3 px-4 text-xs text-slate-500">
                  {f.sourceType === 'external' ? formatHost(f.externalUrl) : formatBytes(f.sizeBytes)}
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveFileId(f.id)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {f.sourceType === 'upload' && (
                      <a
                        href={buildColabMediaUrl(f.downloadUrl)}
                        download={f.originalName || f.title}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                    )}
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          onClick={() => startRenameFile(f)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                          title="Rename file"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(f)}
                          className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    )
  }

  const renderFolderNode = (folder: ColabFolder, depth = 0): React.ReactNode => {
    if (!folderTreeMaps.folderMatchesFilter(folder)) return null
    const isExpanded = isFiltering ? true : Boolean(expandedFolders[folder.id])
    const childFolders = (folderTreeMaps.childrenByParent.get(folder.id) || []).filter((cf) =>
      folderTreeMaps.folderMatchesFilter(cf)
    )
    const directFiles = folderTreeMaps.filesByFolder.get(folder.id) || []
    const totalFilesCount = folderTreeMaps.countDescendantFiles(folder.id)

    return (
      <div
        key={folder.id}
        className={`rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden ${
          depth > 0 ? 'mt-2.5' : ''
        }`}
      >
        <div
          onClick={() => toggleFolder(folder.id)}
          className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition select-none"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="text-slate-400 shrink-0">
              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </span>
            <span className="text-amber-500 shrink-0">
              {isExpanded ? <FolderOpen className="w-5 h-5" /> : <Folder className="w-5 h-5" />}
            </span>
            {renamingFolderId === folder.id ? (
              <form
                onSubmit={(e) => submitRenameFolder(folder, e)}
                onClick={(e) => e.stopPropagation()}
                className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0"
              >
                <input
                  autoFocus
                  value={renameFolderName}
                  onChange={(e) => setRenameFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setRenamingFolderId(null)
                  }}
                  maxLength={120}
                  placeholder="Folder name..."
                  className="rounded-lg border border-brand bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-bold min-w-[140px] flex-1 max-w-xs"
                />
                <input
                  list="workx-colab-cat-list"
                  value={renameFolderCategory}
                  onChange={(e) => setRenameFolderCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setRenamingFolderId(null)
                  }}
                  maxLength={50}
                  placeholder="Category..."
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs w-36"
                />
                <button
                  type="submit"
                  disabled={savingRename || !renameFolderName.trim()}
                  className="p-1.5 rounded-lg bg-brand text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  title="Save folder name"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRenamingFolderId(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                  title="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <>
                <span className="font-bold text-sm text-slate-900 dark:text-white truncate">{folder.name}</span>
                <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {folder.category}
                </span>
                <span className="text-[11px] text-slate-400">
                  {totalFilesCount} {totalFilesCount === 1 ? 'file' : 'files'}
                  {childFolders.length > 0 ? ` · ${childFolders.length} sub` : ''}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={() => startRenameFolder(folder)}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1"
                  title="Rename folder"
                >
                  <Pencil className="w-3 h-3" /> Rename
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUploadFolderId(String(folder.id))
                    setUploadCategory(folder.category || 'General')
                    setUploadShared(Boolean(folder.shared))
                    setComposerMode('upload')
                  }}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1"
                  title="Upload files into this folder"
                >
                  <Upload className="w-3 h-3" /> Upload
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFolderParentId(String(folder.id))
                    setFolderCategory(folder.category || 'General')
                    setFolderShared(Boolean(folder.shared))
                    setComposerMode('folder')
                  }}
                  className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1"
                  title="New subfolder"
                >
                  <FolderPlus className="w-3 h-3" /> Subfolder
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleFolderShare(folder)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                    folder.shared
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                  title={folder.shared ? 'Shared with clients — click to make private' : 'Team only — click to share folder & contents with clients'}
                >
                  {folder.shared ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  {folder.shared ? 'Shared' : 'Private'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteFolder(folder)}
                  className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                  title="Delete folder"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-950/30 space-y-3">
            {childFolders.map((cf) => renderFolderNode(cf, depth + 1))}
            {directFiles.length > 0 ? (
              renderFilesCollection(directFiles)
            ) : childFolders.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-400">
                This folder is empty. Upload files or add a subfolder above.
              </div>
            ) : null}
          </div>
        )}
      </div>
    )
  }

  const rootFolders = folderTreeMaps.childrenByParent.get(null) || []
  const visibleRootFolders = rootFolders.filter((f) => folderTreeMaps.folderMatchesFilter(f))
  const rootFiles = folderTreeMaps.filesByFolder.get(null) || []

  return (
    <div className="space-y-4">
      <datalist id="workx-colab-cat-list">
        {allCategories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Project Files &amp; Folders</h2>
          <p className="text-xs text-slate-500">
            Organize folders, upload files or full folders with custom categories, and choose client sharing for {projectName}.
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={composerMode === 'folder' ? 'primary' : 'outline'}
              onClick={() => {
                setFolderParentId('')
                setComposerMode((m) => (m === 'folder' ? null : 'folder'))
              }}
            >
              <FolderPlus className="w-4 h-4" /> New Folder
            </Button>
            <Button
              size="sm"
              variant={composerMode === 'upload' ? 'primary' : 'outline'}
              onClick={() => setComposerMode((m) => (m === 'upload' ? null : 'upload'))}
            >
              <Upload className="w-4 h-4" /> Upload Files / Folder
            </Button>
            <Button
              size="sm"
              variant={composerMode === 'external' ? 'primary' : 'outline'}
              onClick={() => setComposerMode((m) => (m === 'external' ? null : 'external'))}
            >
              <Link2 className="w-4 h-4" /> Link Cloud Doc
            </Button>
          </div>
        )}
      </div>

      {/* New Folder Composer */}
      {composerMode === 'folder' && (
        <Card className="p-5 border-brand">
          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-brand" /> Create Project Folder
              </div>
              <button
                type="button"
                onClick={() => setComposerMode(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Folder Name *
                </label>
                <input
                  required
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  placeholder="e.g. Brand Assets, Phase 1 Deliverables"
                  maxLength={120}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Category (preset or custom)
                </label>
                <input
                  list="workx-colab-cat-list"
                  value={folderCategory}
                  onChange={(e) => setFolderCategory(e.target.value)}
                  placeholder="Type custom category..."
                  maxLength={50}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Parent Folder
                </label>
                <select
                  value={folderParentId}
                  onChange={(e) => setFolderParentId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Root (Top Level)</option>
                  {folderOptions.map((o) => (
                    <option key={o.id} value={String(o.id)}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ShareVisibilityRadios
                name="workx-folder-share"
                value={folderShared}
                onChange={setFolderShared}
              />
              <Button type="submit" size="sm" disabled={creatingFolder}>
                <FolderPlus className="w-4 h-4" /> {creatingFolder ? 'Creating...' : 'Create Folder'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Upload Files / Folder Composer */}
      {composerMode === 'upload' && (
        <Card className="p-5 space-y-4 border-brand">
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              if (e.dataTransfer?.files?.length) handleFileUpload(e.dataTransfer.files)
            }}
            className={`space-y-4 rounded-xl p-4 border-2 border-dashed transition ${
              dragging ? 'border-brand bg-brand-soft/40' : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">Upload Files or Folder (up to 25 MB per file)</div>
              <button
                type="button"
                onClick={() => setComposerMode(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Category (preset or custom)
                </label>
                <input
                  list="workx-colab-cat-list"
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  placeholder="Type custom category..."
                  maxLength={50}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Target Folder
                </label>
                <select
                  value={uploadFolderId}
                  onChange={(e) => setUploadFolderId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Root (No folder)</option>
                  {folderOptions.map((o) => (
                    <option key={o.id} value={String(o.id)}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Display Title (optional)
                </label>
                <input
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Leave blank for filename"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Description (optional)
                </label>
                <input
                  value={uploadDescription}
                  onChange={(e) => setUploadDescription(e.target.value)}
                  placeholder="Brief context..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <ShareVisibilityRadios
              name="workx-upload-share"
              value={uploadShared}
              onChange={setUploadShared}
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-slate-500">
                {uploading ? uploadProgress || 'Uploading...' : 'Drag and drop files here, or pick files / an entire folder from disk.'}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const input = e.currentTarget
                  if (input.files?.length) {
                    void handleFileUpload(input.files, () => {
                      input.value = ''
                    })
                  } else {
                    input.value = ''
                  }
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                hidden
                {...({ webkitdirectory: '', directory: '' } as any)}
                onChange={(e) => {
                  const input = e.currentTarget
                  if (input.files?.length) {
                    void handleFileUpload(
                      input.files,
                      () => {
                        input.value = ''
                      },
                      true
                    )
                  } else {
                    input.value = ''
                  }
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={uploading} onClick={() => folderInputRef.current?.click()}>
                  <FolderUp className="w-4 h-4" /> Upload Folder
                </Button>
                <Button size="sm" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                  <Upload className="w-4 h-4" /> {uploading ? 'Uploading...' : 'Choose Files'}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* External Cloud Document Composer */}
      {composerMode === 'external' && (
        <Card className="p-5">
          <form onSubmit={handleAddExternal} className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">Link Google Doc, Sheet, Slides, Drive, Figma, or Web URL</div>
              <button
                type="button"
                onClick={() => setComposerMode(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2 lg:col-span-4">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Document URL *</label>
                  {detectedProvider && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-soft text-brand-soft">
                      Detected: {detectedProvider.label}
                    </span>
                  )}
                </div>
                <input
                  type="url"
                  required
                  value={extUrl}
                  onChange={(e) => setExtUrl(e.target.value)}
                  placeholder="https://docs.google.com/document/d/..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Document Title</label>
                <input
                  value={extTitle}
                  onChange={(e) => setExtTitle(e.target.value)}
                  placeholder="e.g. Client Scope Doc"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Category (preset or custom)
                </label>
                <input
                  list="workx-colab-cat-list"
                  value={extCategory}
                  onChange={(e) => setExtCategory(e.target.value)}
                  placeholder="Type custom category..."
                  maxLength={50}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Target Folder</label>
                <select
                  value={extFolderId}
                  onChange={(e) => setExtFolderId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Root (No folder)</option>
                  {folderOptions.map((o) => (
                    <option key={o.id} value={String(o.id)}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Description</label>
                <input
                  value={extDescription}
                  onChange={(e) => setExtDescription(e.target.value)}
                  placeholder="Optional summary..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ShareVisibilityRadios
                name="workx-external-share"
                value={extShared}
                onChange={setExtShared}
              />
              <Button type="submit" size="sm" disabled={addingExt}>
                <Link2 className="w-4 h-4" /> {addingExt ? 'Linking...' : 'Add Cloud Document'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Filters */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', `All (${files.length})`],
              ['owner', `Developer (${ownerCount})`],
              ['client', `Client (${clientCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRoleFilter(key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  roleFilter === key
                    ? 'bg-brand text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
            {folders.length > 0 && (
              <button
                type="button"
                onClick={toggleAllFolders}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer transition"
              >
                {allExpanded ? 'Collapse Folders' : `Expand Folders (${folders.length})`}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search files & folders..."
                className="w-full min-h-[36px] pl-8 pr-3 py-1.5 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-slate-50/80 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
              />
            </div>
            <button
              type="button"
              aria-label="Grid view"
              onClick={() => setLayoutMode('grid')}
              className={`p-2 rounded-lg transition-colors cursor-pointer shrink-0 ${
                layoutMode === 'grid' ? 'bg-brand-soft text-brand-soft' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Grid view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="List view"
              onClick={() => setLayoutMode('list')}
              className={`p-2 rounded-lg transition-colors cursor-pointer shrink-0 ${
                layoutMode === 'list' ? 'bg-brand-soft text-brand-soft' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="List view"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
          {['All', ...allCategories].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCatFilter(cat)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                catFilter === cat
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'bg-slate-100/80 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </Card>

      {/* Expandable Folder Tree */}
      {visibleRootFolders.length > 0 && (
        <div className="space-y-3">
          {visibleRootFolders.map((folder) => renderFolderNode(folder, 0))}
        </div>
      )}

      {/* Root-level Files */}
      {rootFiles.length > 0 && (
        <div className="space-y-2.5">
          {visibleRootFolders.length > 0 && (
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
              Root Files ({rootFiles.length})
            </div>
          )}
          {renderFilesCollection(rootFiles)}
        </div>
      )}

      {visibleRootFolders.length === 0 && rootFiles.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-400">
          {files.length === 0 && folders.length === 0
            ? 'No folders, files, or cloud links added to this workspace yet.'
            : 'No folders or files match the current filter.'}
        </Card>
      )}

      <ColabDocumentViewerModal
        slug={slug}
        files={files}
        fileId={activeFileId}
        canWrite={canWrite}
        onClose={closeViewer}
        onSelectFile={(id) => setActiveFileId(id)}
        onUpdated={onRefresh}
        onDeleted={handleDeleteFile}
      />
    </div>
  )
}
