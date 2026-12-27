import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Activity,
  ArrowLeft,
  AtSign,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileCheck,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  LayoutList,
  Link2,
  ListChecks,
  MessageSquare,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import {
  ColabChatReference,
  ColabCurrencyBucket,
  ColabParticipant,
  ColabSection,
  ColabTask,
  ColabWorkspaceState,
} from '../../types'
import { Button, Card, StatusBadge } from '../../components/ui/Primitives'
import { formatDate, formatMoney } from '../../utils/format'
import { isSupportedImageFile, MAX_SCREENSHOT_BYTES, snapshotUploadFile } from '../../utils/uploadFile'
import { ColabFilesTab } from './ColabFilesTab'
import { ProjectZoomPanel } from '../meets/ProjectZoomPanel'
import { AssignmentButton, ColabTeamControl, assignedPeople } from './ColabTeamControl'
import type { Assignment, TeamData } from './ColabTeamControl'
import {
  buildColabMediaUrl,
  COLAB_LINK_CATEGORIES,
  formatBytes,
  formatDateTimeShort,
  formatHost,
  getColabCapabilities,
  TASK_STATUS_META,
} from './colabUtils'

function LinkifiedText({ text }: { text: string }) {
  const parts = String(text || '').split(/(https?:\/\/[^\s]+|@[a-zA-Z0-9._-]+)/g)
  return (
    <>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand underline break-all"
          >
            {part}
          </a>
        ) : /^@[a-zA-Z0-9._-]{2,}$/.test(part) ? (
          <span
            key={i}
            className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-brand-soft text-brand font-semibold text-xs"
          >
            {part}
          </span>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  )
}

function formatCurrencyBuckets(buckets: ColabCurrencyBucket[] | undefined, fallbackCurrency: any): string {
  const nonZero = (buckets || []).filter((b) => Number(b.amount) !== 0)
  if (nonZero.length === 0) return formatMoney(0, fallbackCurrency)
  return nonZero.map((b) => formatMoney(b.amount, b.currency || fallbackCurrency)).join(' + ')
}

export function ColabWorkspacePage() {
  const { slug = '' } = useParams()
  const toast = useToast()
  const { user,colabStatus, defaultCurrency } = useAuth()
  const isManager = user?.role === 'super admin' || user?.role === 'company admin'
  const caps = getColabCapabilities(colabStatus.scopes, colabStatus.projectSlug)
  const canManageTeam = caps.canAdmin && ['company admin','super admin'].includes(user?.role || '')
  const [teamData, setTeamData] = useState<TeamData | null>(null)
  const [teamOpen, setTeamOpen] = useState(false)
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [teamFilter, setTeamFilter] = useState('all')
  const loadTeam = useCallback(async () => {
    if (!canManageTeam || !slug) return
    const r = await api.get(`/colab/projects/${encodeURIComponent(slug)}/collaboration`)
    setTeamData(r.data)
  }, [slug, canManageTeam])
  useEffect(() => { setTeamData(null); setTeamOpen(false); setAssignment(null); setTeamFilter('all'); void loadTeam().catch(() => {}) }, [loadTeam])
  const openTeam = async (target: Assignment | null) => {
    try { await loadTeam(); setAssignment(target); setTeamOpen(true) } catch (e: any) { toast.error('Team access unavailable', e?.response?.data?.message || e.message) }
  }

  const [state, setState] = useState<ColabWorkspaceState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [syncedAt, setSyncedAt] = useState('')
  const [view, setView] = useState<'plan' | 'files' | 'collab' | 'activity' | 'billing' | 'zoom'>('plan')
  const [zoomLinkedCount, setZoomLinkedCount] = useState<number>(0)
  const [collabTab, setCollabTab] = useState<'chat' | 'links' | 'gallery'>('chat')

  // Plan filters & section state
  const [selectedGroup, setSelectedGroup] = useState('All workstreams')
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'open' | 'active' | 'done'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [openedSections, setOpenedSections] = useState<Set<number>>(new Set())
  const initOpenRef = useRef(false)

  // Inline section & task management
  const [showAddSection, setShowAddSection] = useState(false)
  const [newSec, setNewSec] = useState({ name: '', group: 'Delivery', intro: '' })
  const [editingSecId, setEditingSecId] = useState<number | null>(null)
  const [editSecDraft, setEditSecDraft] = useState({ name: '', group: '', intro: '' })
  const [addingTaskSecId, setAddingTaskSecId] = useState<number | null>(null)
  const [newTaskDraft, setNewTaskDraft] = useState({ title: '', detail: '' })

  // Task Drawer
  const [drawerTaskId, setDrawerTaskId] = useState<number | null>(null)
  const [drawerCommentsOnly, setDrawerCommentsOnly] = useState(false)
  const [editingTaskMeta, setEditingTaskMeta] = useState(false)
  const [taskMetaDraft, setTaskMetaDraft] = useState({ title: '', detail: '' })
  const [subtaskDraft, setSubtaskDraft] = useState('')
  const [editingSubId, setEditingSubId] = useState<number | null>(null)
  const [editSubTitle, setEditSubTitle] = useState('')
  const [commentDraft, setCommentDraft] = useState('')
  const [postingComment, setPostingComment] = useState(false)

  // Chat
  const [chatText, setChatText] = useState('')
  const [showChatLink, setShowChatLink] = useState(false)
  const [chatLinkUrl, setChatLinkUrl] = useState('')
  const [chatLinkTitle, setChatLinkTitle] = useState('')
  const [chatSaveLink, setChatSaveLink] = useState(true)
  const [pendingShots, setPendingShots] = useState<{ id: string; file: File; previewUrl: string }[]>([])
  const [pendingMentions, setPendingMentions] = useState<ColabParticipant[]>([])
  const [pendingRefs, setPendingRefs] = useState<ColabChatReference[]>([])
  const [mentionOpen, setMentionOpen] = useState(false)
  const [mentionQuery, setMentionQuery] = useState('')
  const [refPickerOpen, setRefPickerOpen] = useState(false)
  const [refQuery, setRefQuery] = useState('')
  const [sendingChat, setSendingChat] = useState(false)
  const [externalActiveFileId, setExternalActiveFileId] = useState<number | null>(null)
  const chatFileRef = useRef<HTMLInputElement>(null)
  const chatInputRef = useRef<HTMLInputElement>(null)
  const chatFeedRef = useRef<HTMLDivElement>(null)

  // Links
  const [linkUrl, setLinkUrl] = useState('')
  const [linkTitle, setLinkTitle] = useState('')
  const [linkCategory, setLinkCategory] = useState('Preview')
  const [linkNote, setLinkNote] = useState('')
  const [linkCatFilter, setLinkCatFilter] = useState('All')
  const [linkSearch, setLinkSearch] = useState('')
  const [addingLink, setAddingLink] = useState(false)

  // Screenshots & Lightbox
  const [galleryCaption, setGalleryCaption] = useState('')
  const [uploadingGallery, setUploadingGallery] = useState(false)
  const [galleryDragging, setGalleryDragging] = useState(false)
  const galleryFileRef = useRef<HTMLInputElement>(null)
  const [lightboxIdx, setLightboxIdx] = useState(-1)
  const [lightboxZoomed, setLightboxZoomed] = useState(false)

  // Activity
  const [activityFilter, setActivityFilter] = useState('all')

  const loadState = useCallback(
    async (silent = false) => {
      if (!slug) return
      if (!silent) setLoading(true)
      try {
        const res = await api.get(`/colab/projects/${encodeURIComponent(slug)}`)
        const data: ColabWorkspaceState = res.data
        setState(data)
        setError('')
        setSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
        if (!initOpenRef.current && data.sections?.length) {
          initOpenRef.current = true
          setOpenedSections(new Set(data.sections.slice(0, 2).map((s) => s.id)))
        }
      } catch (err: any) {
        const msg = err?.response?.data?.message || err.message || 'Unable to load workspace.'
        if (!silent) {
          setError(msg)
          toast.error('Sync error', msg)
        }
      } finally {
        setLoading(false)
      }
    },
    [slug]
  )

  useEffect(() => {
    initOpenRef.current = false
    setDrawerTaskId(null)
    loadState(false)
    if (isManager && slug) {
      api
        .get('/zoom/project-context', { params: { colab_project_slug: slug } })
        .then((res) => {
          const d = res.data?.data
          setZoomLinkedCount((d?.meetings?.length || 0) + (d?.hub_items?.length || 0))
        })
        .catch(() => setZoomLinkedCount(0))
    }
  }, [slug, loadState, isManager])

  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return
      loadState(true)
    }, 15000)
    return () => clearInterval(id)
  }, [loadState])

  const screenshots = state?.collab?.screenshots || []
  const activeShot = lightboxIdx >= 0 ? screenshots[lightboxIdx] || null : null

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lightboxIdx >= 0) {
        if (e.key === 'Escape') {
          setLightboxIdx(-1)
          setLightboxZoomed(false)
        } else if (e.key === 'ArrowLeft' && screenshots.length > 0) {
          setLightboxIdx((i) => (i - 1 + screenshots.length) % screenshots.length)
          setLightboxZoomed(false)
        } else if (e.key === 'ArrowRight' && screenshots.length > 0) {
          setLightboxIdx((i) => (i + 1) % screenshots.length)
          setLightboxZoomed(false)
        }
        return
      }
      if (e.key === 'Escape' && drawerTaskId != null) {
        setDrawerTaskId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxIdx, screenshots.length, drawerTaskId])

  // Clipboard paste handler for Collab screenshots
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (view !== 'collab' || !caps.canWrite) return
      const files = [...(e.clipboardData?.items || [])]
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((f): f is File => Boolean(f))
      if (files.length === 0) return
      e.preventDefault()
      if (collabTab === 'chat') {
        addPendingChatFiles(files)
        toast.success('Screenshot attached from clipboard')
      } else if (collabTab === 'gallery') {
        handleGalleryUpload(files)
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [view, collabTab, caps.canWrite, slug])

  const allTasks = useMemo(() => (state?.sections || []).flatMap((s) => s.tasks || []), [state?.sections])
  const taskMap = useMemo(() => new Map(allTasks.map((t) => [t.id, t])), [allTasks])

  const commentCounts = useMemo(() => {
    const m = new Map<number, number>()
    for (const ev of state?.activity || []) {
      if (ev.taskId && ev.kind === 'comment') m.set(ev.taskId, (m.get(ev.taskId) || 0) + 1)
    }
    return m
  }, [state?.activity])

  const subtaskStats = useMemo(() => {
    const m = new Map<number, { total: number; done: number }>()
    for (const st of state?.subtasks || []) {
      const cur = m.get(st.taskId) || { total: 0, done: 0 }
      cur.total += 1
      if (st.done) cur.done += 1
      m.set(st.taskId, cur)
    }
    return m
  }, [state?.subtasks])

  const drawerSection = drawerTaskId
    ? state?.sections.find((s) => s.tasks.some((t) => t.id === drawerTaskId)) || null
    : null
  const drawerTask = drawerSection ? drawerSection.tasks.find((t) => t.id === drawerTaskId) || null : null
  const drawerSubtasks = drawerTask ? (state?.subtasks || []).filter((st) => st.taskId === drawerTask.id) : []
  const drawerEvents = drawerTask
    ? (state?.activity || []).filter(
        (ev) => ev.taskId === drawerTask.id && (!drawerCommentsOnly || ev.kind === 'comment')
      )
    : []

  useEffect(() => {
    if (drawerTask) {
      setTaskMetaDraft({ title: drawerTask.title, detail: drawerTask.detail || '' })
      setEditingTaskMeta(false)
    }
  }, [drawerTask?.id])

  // ============================================================
  // MUTATIONS
  // ============================================================

  async function updateTaskStatus(taskId: number, nextStatus: 'open' | 'active' | 'done') {
    if (!caps.canWrite) return
    setState((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) => ({
              ...s,
              tasks: s.tasks.map((t) => (t.id === taskId ? { ...t, status: nextStatus } : t)),
            })),
          }
        : prev
    )
    try {
      const res = await api.patch(`/colab/projects/${encodeURIComponent(slug)}/tasks/${taskId}`, {
        status: nextStatus,
      })
      loadState(true)
      const mn = res.data?.milestoneNotification
      if (nextStatus === 'done' && mn?.emailSent && mn?.recipients?.length) {
        toast.success(
          `Marked done · Client notified (${mn.recipients.length} recipient${mn.recipients.length === 1 ? '' : 's'})`
        )
      } else {
        toast.success(`Marked as ${TASK_STATUS_META[nextStatus].label.toLowerCase()}`)
      }
    } catch (err: any) {
      toast.error('Status update failed', err?.response?.data?.message || err.message)
      loadState(true)
    }
  }

  async function handleSaveTaskMeta(e: React.FormEvent) {
    e.preventDefault()
    if (!drawerTask || !taskMetaDraft.title.trim()) return
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/tasks/${drawerTask.id}`, {
        title: taskMetaDraft.title.trim(),
        detail: taskMetaDraft.detail.trim(),
      })
      setEditingTaskMeta(false)
      loadState(true)
      toast.success('Task updated')
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleDeleteTask(taskId: number) {
    if (!confirm('Delete this task and its comments/subtasks?')) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/tasks/${taskId}`)
      setDrawerTaskId(null)
      loadState(true)
      toast.success('Task deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleAddSection(e: React.FormEvent) {
    e.preventDefault()
    if (!newSec.name.trim()) return
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/sections`, newSec)
      setNewSec({ name: '', group: 'Delivery', intro: '' })
      setShowAddSection(false)
      loadState(true)
      toast.success('Section created')
    } catch (err: any) {
      toast.error('Create failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleSaveSection(secId: number) {
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/sections/${secId}`, editSecDraft)
      setEditingSecId(null)
      loadState(true)
      toast.success('Section updated')
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleDeleteSection(sec: ColabSection) {
    if (!confirm(`Delete section "${sec.name}" and all its tasks?`)) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/sections/${sec.id}`)
      loadState(true)
      toast.success('Section deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleCreateTask(secId: number, e: React.FormEvent) {
    e.preventDefault()
    if (!newTaskDraft.title.trim()) return
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/tasks`, {
        sectionId: secId,
        title: newTaskDraft.title.trim(),
        detail: newTaskDraft.detail.trim(),
        status: 'open',
      })
      setNewTaskDraft({ title: '', detail: '' })
      setAddingTaskSecId(null)
      loadState(true)
      toast.success('Task added')
    } catch (err: any) {
      toast.error('Failed to add task', err?.response?.data?.message || err.message)
    }
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault()
    if (!drawerTaskId || !subtaskDraft.trim()) return
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/tasks/${drawerTaskId}/subtasks`, {
        title: subtaskDraft.trim(),
      })
      setSubtaskDraft('')
      loadState(true)
    } catch (err: any) {
      toast.error('Failed to add checklist item', err?.response?.data?.message || err.message)
    }
  }

  async function handleToggleSubtask(subId: number, done: boolean) {
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/subtasks/${subId}`, { done })
      loadState(true)
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleRenameSubtask(subId: number) {
    if (!editSubTitle.trim()) return
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug)}/subtasks/${subId}`, {
        title: editSubTitle.trim(),
      })
      setEditingSubId(null)
      loadState(true)
    } catch (err: any) {
      toast.error('Rename failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleDeleteSubtask(subId: number) {
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/subtasks/${subId}`)
      loadState(true)
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault()
    if (!drawerTaskId || !commentDraft.trim()) return
    setPostingComment(true)
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/tasks/${drawerTaskId}/comments`, {
        body: commentDraft.trim(),
      })
      setCommentDraft('')
      loadState(true)
      toast.success('Comment posted')
    } catch (err: any) {
      toast.error('Comment failed', err?.response?.data?.message || err.message)
    } finally {
      setPostingComment(false)
    }
  }

  async function handleDeleteComment(commentId: number) {
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/comments/${commentId}`)
      loadState(true)
      toast.success('Comment deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function addPendingChatFiles(fileList: FileList | File[], resetInput?: () => void) {
    const valid = [...fileList].filter(isSupportedImageFile)
    if (!valid.length) {
      resetInput?.()
      toast.error('Choose PNG, JPEG, WebP, or GIF screenshots')
      return
    }
    try {
      const snapped: File[] = []
      for (const file of valid.slice(0, 8)) {
        snapped.push(await snapshotUploadFile(file, MAX_SCREENSHOT_BYTES))
      }
      setPendingShots((prev) => [
        ...prev,
        ...snapped.slice(0, Math.max(0, 8 - prev.length)).map((file) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          previewUrl: URL.createObjectURL(file),
        })),
      ])
    } catch (err: any) {
      toast.error('Attachment failed', err?.message || 'Could not read image')
    } finally {
      resetInput?.()
    }
  }

  function handleChatInputChange(val: string) {
    setChatText(val)
    const atMatch = val.match(/(?:^|\s)@([^\s@]*)$/)
    if (atMatch) {
      setMentionOpen(true)
      setMentionQuery(atMatch[1] || '')
      setRefPickerOpen(false)
      return
    }
    setMentionOpen(false)
    setMentionQuery('')
    const hashMatch = val.match(/(?:^|\s)#([^\s#]*)$/)
    if (hashMatch) {
      setRefPickerOpen(true)
      setRefQuery(hashMatch[1] || '')
    } else if (refQuery) {
      setRefQuery('')
    }
  }

  function insertMention(participant: ColabParticipant) {
    const replaced = chatText.replace(/(?:^|\s)@([^\s@]*)$/, (m) => {
      const lead = m.startsWith(' ') ? ' ' : ''
      return `${lead}@${participant.handle} `
    })
    setChatText(
      replaced === chatText
        ? `${chatText}${chatText && !chatText.endsWith(' ') ? ' ' : ''}@${participant.handle} `
        : replaced
    )
    setPendingMentions((prev) =>
      prev.some((x) => x.key === participant.key) ? prev : [...prev, participant]
    )
    setMentionOpen(false)
    setMentionQuery('')
    chatInputRef.current?.focus()
  }

  function addChatReference(ref: ColabChatReference) {
    setPendingRefs((prev) =>
      prev.some((x) => x.kind === ref.kind && x.id === ref.id) ? prev : [...prev, ref]
    )
    setChatText((prev) => prev.replace(/(?:^|\s)#([^\s#]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')))
    setRefPickerOpen(false)
    setRefQuery('')
    chatInputRef.current?.focus()
  }

  function openReferencedItem(ref: ColabChatReference) {
    if (ref.kind === 'file') {
      setExternalActiveFileId(ref.id)
      setView('files')
    } else if (ref.kind === 'screenshot') {
      const idx = screenshots.findIndex((s) => s.id === ref.id)
      if (idx >= 0) {
        setLightboxIdx(idx)
      } else {
        setCollabTab('gallery')
      }
    }
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault()
    const body = chatText.trim()
    const linkU = showChatLink ? chatLinkUrl.trim() : ''
    const linkT = showChatLink ? chatLinkTitle.trim() : ''
    if (!body && !linkU && pendingShots.length === 0 && pendingRefs.length === 0) return

    setSendingChat(true)
    try {
      const screenshotIds: number[] = []
      for (const item of pendingShots) {
        const fd = new FormData()
        fd.append('file', item.file)
        fd.append('caption', body.slice(0, 180))
        fd.append('silent', '1')
        const up = await api.post(`/colab/projects/${encodeURIComponent(slug)}/screenshots`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        if (up.data?.screenshot?.id) screenshotIds.push(up.data.screenshot.id)
      }
      const res = await api.post(`/colab/projects/${encodeURIComponent(slug)}/messages`, {
        body,
        linkUrl: linkU || undefined,
        linkTitle: linkT || undefined,
        saveToLinks: chatSaveLink,
        screenshotIds,
        mentions: pendingMentions.map((m) => ({ key: m.key, name: m.name, handle: m.handle })),
        references: pendingRefs.map((r) => ({ kind: r.kind, id: r.id })),
      })
      const mn = res.data?.mentionNotification
      if (mn?.emailSent && mn?.recipients?.length) {
        toast.success(
          `Message sent · Emailed ${mn.recipients.length} tagged user${mn.recipients.length === 1 ? '' : 's'}`
        )
      }
      pendingShots.forEach((p) => URL.revokeObjectURL(p.previewUrl))
      setPendingShots([])
      setPendingMentions([])
      setPendingRefs([])
      setMentionOpen(false)
      setRefPickerOpen(false)
      setChatText('')
      setChatLinkUrl('')
      setChatLinkTitle('')
      setShowChatLink(false)
      await loadState(true)
      requestAnimationFrame(() => {
        if (chatFeedRef.current) chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight
      })
    } catch (err: any) {
      toast.error('Send failed', err?.response?.data?.message || err.message)
    } finally {
      setSendingChat(false)
    }
  }

  async function handleDeleteMessage(msgId: number) {
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/messages/${msgId}`)
      loadState(true)
      toast.success('Message deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleAddLink(e: React.FormEvent) {
    e.preventDefault()
    if (!linkUrl.trim()) return
    setAddingLink(true)
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug)}/links`, {
        url: linkUrl.trim(),
        title: linkTitle.trim(),
        category: linkCategory,
        note: linkNote.trim(),
      })
      setLinkUrl('')
      setLinkTitle('')
      setLinkNote('')
      loadState(true)
      toast.success('Link shared')
    } catch (err: any) {
      toast.error('Add link failed', err?.response?.data?.message || err.message)
    } finally {
      setAddingLink(false)
    }
  }

  async function handleDeleteLink(linkId: number) {
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/links/${linkId}`)
      loadState(true)
      toast.success('Link removed')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  async function handleGalleryUpload(fileList: FileList | File[], resetInput?: () => void) {
    const valid = [...fileList].filter(isSupportedImageFile)
    if (!valid.length) {
      resetInput?.()
      toast.error('Only PNG, JPEG, WebP, or GIF images are supported')
      return
    }
    setUploadingGallery(true)
    try {
      const snapped: File[] = []
      for (const file of valid) {
        snapped.push(await snapshotUploadFile(file, MAX_SCREENSHOT_BYTES))
      }
      resetInput?.()

      for (const file of snapped) {
        const fd = new FormData()
        fd.append('file', file, file.name)
        if (galleryCaption.trim()) fd.append('caption', galleryCaption.trim())
        await api.post(`/colab/projects/${encodeURIComponent(slug)}/screenshots`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      }
      setGalleryCaption('')
      loadState(true)
      toast.success(`Uploaded ${snapped.length} screenshot${snapped.length === 1 ? '' : 's'}`)
    } catch (err: any) {
      toast.error('Upload failed', err?.response?.data?.message || err.message)
    } finally {
      resetInput?.()
      setUploadingGallery(false)
    }
  }

  async function handleDeleteScreenshot(shotId: number) {
    if (!confirm('Delete this screenshot?')) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/screenshots/${shotId}`)
      setLightboxIdx(-1)
      loadState(true)
      toast.success('Screenshot deleted')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  if (loading && !state) {
    return <div className="p-10 text-center text-sm text-slate-400">Loading Colab workspace...</div>
  }

  if (error && !state) {
    return (
      <Card className="p-8 text-center space-y-3">
        <div className="text-base font-bold text-rose-600">Unable to Load Workspace</div>
        <p className="text-sm text-slate-500">{error}</p>
        <div className="flex justify-center gap-2">
          <Link to="/admin/colab"><Button variant="outline" size="sm">Back to Projects</Button></Link>
          <Button size="sm" onClick={() => loadState(false)}>Retry</Button>
        </div>
      </Card>
    )
  }

  if (!state) return null

  const project = state.project
  const doneCount = allTasks.filter((t) => t.status === 'done').length
  const activeCount = allTasks.filter((t) => t.status === 'active').length
  const openCount = allTasks.length - doneCount - activeCount
  const pct = allTasks.length ? Math.round((doneCount / allTasks.length) * 100) : 0
  const activePct = allTasks.length ? Math.round((activeCount / allTasks.length) * 100) : 0
  const collabTotal =
    (state.collab?.messages?.length || 0) +
    (state.collab?.links?.length || 0) +
    (state.collab?.screenshots?.length || 0)
  const billingCount =
    (state.linkedBilling?.invoices?.length || 0) +
    (state.linkedBilling?.estimates?.length || 0) +
    (state.linkedBilling?.payments?.length || 0)

  const participants = state.participants || []
  const filteredMentionParticipants = participants.filter((p) => {
    const mq = mentionQuery.trim().toLowerCase()
    if (!mq) return true
    return p.name.toLowerCase().includes(mq) || p.handle.toLowerCase().includes(mq)
  })
  const allRefCandidates: ColabChatReference[] = [
    ...(state.files || []).map((f): ColabChatReference => ({
      kind: 'file',
      id: f.id,
      title: f.title,
      category: f.category,
      originalName: f.originalName,
      sourceType: f.sourceType,
    })),
    ...screenshots.map((s): ColabChatReference => ({
      kind: 'screenshot',
      id: s.id,
      title: s.caption || s.originalName || `Image #${s.id}`,
      originalName: s.originalName,
      filename: s.filename,
    })),
  ]
  const referenceCandidates: ColabChatReference[] = allRefCandidates.filter((item) => {
    const rq = refQuery.trim().toLowerCase()
    if (!rq) return true
    return `${item.title} ${item.category || ''} ${item.originalName || ''}`.toLowerCase().includes(rq)
  })

  const groups = ['All workstreams', ...new Set(state.sections.map((s) => s.group))]
  const q = searchQuery.trim().toLowerCase()
  const visibleSections = state.sections
    .filter((s) => selectedGroup === 'All workstreams' || s.group === selectedGroup)
    .map((s) => ({
      ...s,
      filteredTasks: s.tasks.filter((t) => {
        if (selectedStatus !== 'all' && t.status !== selectedStatus) return false
        if (teamFilter !== 'all') {
          const access = t.access ?? s.access
          if (teamFilter === 'client' && !access?.clientVisible) return false
          if (teamFilter === 'internal' && (access?.clientVisible || access?.memberIds.length || access?.teamIds.length)) return false
          if (teamFilter.startsWith('team:') && !access?.teamIds.includes(teamFilter.slice(5))) return false
          if (teamFilter.startsWith('member:') && !assignedPeople(access,teamData).some(u=>u.id===Number(teamFilter.slice(7)))) return false
        }
        if (q) {
          const hay = `${t.title} ${t.detail || ''} ${s.name} ${s.group}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      }),
    }))
    .filter((s) => (q || selectedStatus !== 'all' || teamFilter !== 'all' ? s.filteredTasks.length > 0 : true))

  const allExpanded =
    visibleSections.length > 0 && visibleSections.every((s) => openedSections.has(s.id))

  const filteredLinks = (state.collab?.links || []).filter((l) => {
    if (linkCatFilter !== 'All' && l.category !== linkCatFilter) return false
    if (linkSearch.trim()) {
      const hay = `${l.title} ${l.url} ${l.note || ''} ${l.category}`.toLowerCase()
      if (!hay.includes(linkSearch.trim().toLowerCase())) return false
    }
    return true
  })

  const filteredActivity = (state.activity || []).filter(
    (ev) => activityFilter === 'all' || ev.kind === activityFilter
  )

  return (
    <div className="space-y-6">
      {teamOpen && teamData && <ColabTeamControl key={assignment ? assignment.type+assignment.id : "teams"} slug={slug} data={teamData} target={assignment} close={()=>setTeamOpen(false)} refresh={async()=>{await loadTeam(); await loadState(true)}}/>}
      {/* Workspace Header */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <Link
              to="/admin/colab"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
              title="Back to Projects"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            {project.proxiedLogoUrl ? (
              <img
                src={buildColabMediaUrl(project.proxiedLogoUrl)}
                alt={project.name}
                className="w-11 h-11 rounded-xl object-contain bg-slate-50 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <span
                className="w-11 h-11 rounded-xl text-white font-bold text-sm flex items-center justify-center shrink-0"
                style={{ backgroundColor: project.accentColor || '#4F46E5' }}
              >
                {project.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900 dark:text-white truncate">{project.name}</h1>
                <StatusBadge status={project.status} />
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 font-medium">
                  {syncedAt ? `Synced ${syncedAt}` : 'Live'}
                </span>
              </div>
              <div className="text-xs text-slate-500 truncate">
                {project.businessName ? `${project.businessName} · ` : ''}
                {project.intro || project.slug}
              </div>
              <div className="text-xs text-slate-500">Owner: {project.ownerName || user?.name}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => loadState(true)}>
              <RefreshCw className="w-3.5 h-3.5" /> Sync
            </Button>
            {user?.role!=='project'&&<><Link
              to={`/admin/estimates/create?colab_project_slug=${encodeURIComponent(slug)}&colab_project_name=${encodeURIComponent(project.name)}`}
            >
              <Button size="sm" variant="outline">
                <FileCheck className="w-3.5 h-3.5" /> + Estimate
              </Button>
            </Link>
            <Link
              to={`/admin/invoices/create?colab_project_slug=${encodeURIComponent(slug)}&colab_project_name=${encodeURIComponent(project.name)}`}
            >
              <Button size="sm" variant="outline">
                <Receipt className="w-3.5 h-3.5" /> + Invoice
              </Button>
            </Link>
            </>}
            {canManageTeam && <Button size="sm" variant="outline" onClick={()=>void openTeam(null)}>Team +</Button>}
            {caps.canAdmin && (
              <>
                <Link to={`/admin/colab/manage/${slug}?tab=ai`}>
                  <Button size="sm" variant="outline">
                    <Sparkles className="w-3.5 h-3.5 text-brand" /> AI Builder
                  </Button>
                </Link>
                <Link to={`/admin/colab/manage/${slug}`}>
                  <Button size="sm" variant="outline">
                    <Settings2 className="w-3.5 h-3.5" /> Manage
                  </Button>
                </Link>
              </>
            )}
            {project.portalUrl && (
              <a href={project.portalUrl} target="_blank" rel="noreferrer">
                <Button size="sm">
                  <ExternalLink className="w-3.5 h-3.5" /> Open in Colab
                </Button>
              </a>
            )}
          </div>
        </div>

        {/* Segmented Progress + Nav Tabs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-3 border-t border-slate-100 dark:border-slate-800/90">
          <nav className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible">
            {([
              { id: 'plan', label: 'Plan', count: `${doneCount}/${allTasks.length}`, icon: LayoutList },
              { id: 'files', label: 'Files', count: (state.files || []).length, icon: FileText },
              { id: 'collab', label: 'Collab', count: collabTotal, icon: MessageSquare },
              { id: 'activity', label: 'Activity', count: (state.activity || []).length, icon: Activity },
              { id: 'billing', label: 'Billing', count: billingCount, icon: Receipt },
              { id: 'zoom', label: 'Zoom & Hub', count: zoomLinkedCount, icon: Layers },
            ] as const).filter(t=>(user?.role!=='project'||(String(t.id)!=='billing'&&String(t.id)!=='zoom'))&&(isManager||String(t.id)!=='zoom')).map((t) => {
              const Icon = t.icon
              const active = view === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setView(t.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-[background-color,color,transform] duration-150 active:scale-[0.98] cursor-pointer ${
                    active
                      ? 'bg-brand text-white shadow-xs'
                      : 'bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-white dark:bg-slate-900 text-slate-500'
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              )
            })}
          </nav>

          <div className="w-full md:w-auto md:min-w-[240px] space-y-1.5">
            <div className="flex justify-between gap-2 text-xs tabular-nums">
              <span className="text-slate-500 dark:text-slate-400">{doneCount} done · {activeCount} active · {openCount} open</span>
              <span className="font-bold text-slate-900 dark:text-white">{pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div className="h-full bg-emerald-500 transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${pct}%` }} />
              <div
                className="h-full bg-amber-400 transition-[width] duration-300 ease-[var(--ease-out)]"
                style={{ width: `${Math.min(activePct, 100 - pct)}%` }}
              />
            </div>
          </div>
        </div>
      </Card>

      {/* ==================== PLAN VIEW ==================== */}
      {view === 'plan' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Rail */}
          <Card className="lg:col-span-3 p-4 h-fit space-y-5">
            <div>
              <div className="text-[11px] font-bold uppercase text-slate-400 mb-2">Workstreams</div>
              <div className="space-y-1">
                {groups.map((g) => {
                  const gTasks =
                    g === 'All workstreams'
                      ? allTasks
                      : state.sections.filter((s) => s.group === g).flatMap((s) => s.tasks)
                  const gDone = gTasks.filter((t) => t.status === 'done').length
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setSelectedGroup(g)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer ${
                        selectedGroup === g
                          ? 'bg-brand-soft text-brand-soft font-semibold'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="truncate">{g}</span>
                      <span className="text-[11px] opacity-75">{gDone}/{gTasks.length}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[11px] font-bold uppercase text-slate-400 mb-2">Status</div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['all', 'All'],
                  ['open', 'Not started'],
                  ['active', 'In progress'],
                  ['done', 'Completed'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setSelectedStatus(val)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                      selectedStatus === val
                        ? 'bg-brand text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {project.references && project.references.length > 0 && (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-bold uppercase text-slate-400 mb-2">References</div>
                <div className="space-y-1.5">
                  {project.references.map(([label, url], idx) => (
                    <a
                      key={idx}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs font-medium hover:text-brand"
                    >
                      <span className="truncate">{label}</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {/* Sections & Tasks */}
          <div className="lg:col-span-9 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search checklist items or specifications..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (allExpanded) setOpenedSections(new Set())
                    else setOpenedSections(new Set(visibleSections.map((s) => s.id)))
                  }}
                >
                  {allExpanded ? 'Collapse All' : 'Expand All'}
                </Button>
                {user?.role!=='project' && caps.canWrite && (
                  <Button size="sm" onClick={() => setShowAddSection((v) => !v)}>
                    <Plus className="w-4 h-4" /> Add Section
                  </Button>
                )}
              </div>
            </div>

            {showAddSection && caps.canWrite && (
              <Card className="p-4 border-brand">
                <form onSubmit={handleAddSection} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Section Name *</label>
                    <input
                      required
                      value={newSec.name}
                      onChange={(e) => setNewSec({ ...newSec, name: e.target.value })}
                      placeholder="e.g. Phase 2 Delivery"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Workstream</label>
                    <input
                      value={newSec.group}
                      onChange={(e) => setNewSec({ ...newSec, group: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Intro</label>
                    <input
                      value={newSec.intro}
                      onChange={(e) => setNewSec({ ...newSec, intro: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-1">
                    <Button type="submit" size="sm" className="flex-1">Add</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddSection(false)}>
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {canManageTeam && teamData && <div className="flex flex-wrap gap-2 items-center text-sm">
              <label htmlFor="colab-access-filter" className="text-slate-500">Filter assignments</label>
              <select id="colab-access-filter" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2" value={teamFilter} onChange={e=>setTeamFilter(e.target.value)}>
                <option value="all">All scopes</option><option value="internal">Internal</option><option value="client">Client-visible</option>
                {teamData.teams.map(t=><option key={t.id} value={'team:'+t.id}>{t.name}</option>)}
                {teamData.users.filter(u=>u.collaborator&&u.active).map(u=><option key={u.id} value={'member:'+u.id}>{u.displayName}</option>)}
              </select>
              <span className="text-xs text-slate-500">{visibleSections.flatMap(s=>s.filteredTasks).filter(t=>t.status==='done').length}/{visibleSections.flatMap(s=>s.filteredTasks).length} completed</span>
            </div>}
            {visibleSections.length === 0 ? (
              <Card className="p-8 text-center text-sm text-slate-400">
                No matching sections or checklist items.
              </Card>
            ) : (
              visibleSections.map((sec) => {
                const secDone = sec.tasks.filter((t) => t.status === 'done').length
                const isOpen = Boolean(q || selectedStatus !== 'all' || teamFilter !== 'all' || openedSections.has(sec.id))
                return (
                  <Card key={sec.id} className="overflow-hidden">
                    <div className="p-4 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/30">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenedSections((prev) => {
                            const next = new Set(prev)
                            if (next.has(sec.id)) next.delete(sec.id)
                            else next.add(sec.id)
                            return next
                          })
                        }
                        className="flex items-center gap-3 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? '' : '-rotate-90'}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-brand-soft text-brand-soft">
                              {sec.group}
                            </span>
                            <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                              {sec.name}
                            </span>
                          </div>
                          {sec.intro && <div className="text-xs text-slate-500 mt-0.5">{sec.intro}</div>}
                        </div>
                      </button>

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-500">
                          {secDone}/{sec.tasks.length}
                        </span>
                        {canManageTeam && <AssignmentButton data={teamData} access={sec.access} onClick={()=>void openTeam({type:'section',id:sec.id,name:sec.name,access:sec.access || {clientVisible:true,memberIds:[],teamIds:[]}})}/>}
                        {caps.canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingTaskSecId(addingTaskSecId === sec.id ? null : sec.id)
                                setOpenedSections((prev) => new Set(prev).add(sec.id))
                              }}
                              className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-brand cursor-pointer"
                              title="Add task"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSecId(editingSecId === sec.id ? null : sec.id)
                                setEditSecDraft({ name: sec.name, group: sec.group, intro: sec.intro || '' })
                              }}
                              className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
                              title="Edit section"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {caps.canAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSection(sec)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                            title="Delete section"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {editingSecId === sec.id && (
                      <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap gap-2 items-center">
                        <input
                          value={editSecDraft.name}
                          onChange={(e) => setEditSecDraft({ ...editSecDraft, name: e.target.value })}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs"
                          placeholder="Section name"
                        />
                        <input
                          value={editSecDraft.group}
                          onChange={(e) => setEditSecDraft({ ...editSecDraft, group: e.target.value })}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs"
                          placeholder="Workstream"
                        />
                        <input
                          value={editSecDraft.intro}
                          onChange={(e) => setEditSecDraft({ ...editSecDraft, intro: e.target.value })}
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs"
                          placeholder="Intro"
                        />
                        <Button size="sm" onClick={() => handleSaveSection(sec.id)}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditingSecId(null)}>Cancel</Button>
                      </div>
                    )}

                    {isOpen && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {addingTaskSecId === sec.id && caps.canWrite && (
                          <form
                            onSubmit={(e) => handleCreateTask(sec.id, e)}
                            className="p-3 bg-brand-soft/30 flex flex-wrap gap-2 items-center"
                          >
                            <input
                              required
                              autoFocus
                              value={newTaskDraft.title}
                              onChange={(e) => setNewTaskDraft({ ...newTaskDraft, title: e.target.value })}
                              placeholder="Task title..."
                              className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                            />
                            <input
                              value={newTaskDraft.detail}
                              onChange={(e) => setNewTaskDraft({ ...newTaskDraft, detail: e.target.value })}
                              placeholder="Specification / detail (optional)"
                              className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                            />
                            <Button type="submit" size="sm">Add Task</Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setAddingTaskSecId(null)}>
                              Cancel
                            </Button>
                          </form>
                        )}

                        {sec.filteredTasks.length === 0 ? (
                          <div className="p-4 text-xs text-slate-400">No tasks in this section.</div>
                        ) : (
                          sec.filteredTasks.map((t) => {
                            const st = TASK_STATUS_META[t.status] || TASK_STATUS_META.open
                            const sub = subtaskStats.get(t.id)
                            const cCount = commentCounts.get(t.id) || 0
                            return (
                              <div
                                key={t.id}
                                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/30"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDrawerTaskId(t.id)
                                    setDrawerCommentsOnly(false)
                                  }}
                                  className="text-left flex-1 min-w-0 space-y-1 cursor-pointer"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dotClass}`} />
                                    <span
                                      className={`font-semibold text-sm ${
                                        t.status === 'done'
                                          ? 'line-through text-slate-400'
                                          : 'text-slate-900 dark:text-white'
                                      }`}
                                    >
                                      {t.title}
                                    </span>
                                  </div>
                                  {t.detail && (
                                    <div className="text-xs text-slate-500 line-clamp-1 pl-4">{t.detail}</div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-3 pl-4 text-[11px] text-slate-400">
                                    {sub && (
                                      <span className="inline-flex items-center gap-1">
                                        <ListChecks className="w-3 h-3" /> {sub.done}/{sub.total}
                                      </span>
                                    )}
                                    {cCount > 0 && (
                                      <span className="inline-flex items-center gap-1">
                                        <MessageSquare className="w-3 h-3" /> {cCount}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                <div className="flex items-center gap-1 shrink-0">
                                  {canManageTeam && <AssignmentButton data={teamData} access={t.access ?? sec.access} onClick={()=>void openTeam({type:'task',id:t.id,name:t.title,access:t.access ?? null,inherited:sec.access})}/>}
                                  {caps.canWrite ? (
                                    (['open', 'active', 'done'] as const).map((statusKey) => (
                                      <button
                                        key={statusKey}
                                        type="button"
                                        onClick={() => updateTaskStatus(t.id, statusKey)}
                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                                          t.status === statusKey
                                            ? TASK_STATUS_META[statusKey].badgeClass
                                            : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                        }`}
                                      >
                                        {TASK_STATUS_META[statusKey].label}
                                      </button>
                                    ))
                                  ) : (
                                    <span className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${st.badgeClass}`}>
                                      {st.label}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    )}
                  </Card>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* ==================== FILES VIEW ==================== */}
      {view === 'files' && (
        <ColabFilesTab
          slug={slug}
          projectName={project.name}
          files={state.files || []}
          folders={state.folders || []}
          canWrite={caps.canWrite}
          onRefresh={() => loadState(true)}
          externalActiveFileId={externalActiveFileId}
          onClearExternalActiveFile={() => setExternalActiveFileId(null)}
        />
      )}

      {/* ==================== COLLAB VIEW ==================== */}
      {view === 'collab' && (
        <div className="space-y-4">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 gap-1">
            {([
              ['chat', `Team Chat (${state.collab.messages.length})`],
              ['links', `Shared Links (${state.collab.links.length})`],
              ['gallery', `Screenshots (${screenshots.length})`],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCollabTab(k)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  collabTab === k
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* TEAM CHAT */}
          {collabTab === 'chat' && (
            <Card className="p-5 space-y-4">
              <div ref={chatFeedRef} className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
                {state.collab.messages.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-400">
                    No messages yet. Start collaborating with your client team below.
                  </div>
                ) : (
                  state.collab.messages.map((m) => {
                    const attachedShots = screenshots.filter((s) => s.messageId === m.id)
                    return (
                      <div
                        key={m.id}
                        className={`p-3.5 rounded-2xl border space-y-2 ${
                          m.role === 'client'
                            ? 'bg-sky-50/50 dark:bg-sky-950/20 border-sky-200/70 dark:border-sky-800/60'
                            : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-700/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 dark:text-white">{m.author}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                                m.role === 'client'
                                  ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300'
                                  : 'bg-brand-soft text-brand-soft'
                              }`}
                            >
                              {m.role === 'client' ? 'Client' : (m.author || project.ownerName || user?.name || 'Owner')}
                            </span>
                            <span className="text-slate-400">{formatDateTimeShort(m.createdAt)}</span>
                          </div>
                          {caps.canWrite && (
                            <button
                              type="button"
                              onClick={() => handleDeleteMessage(m.id)}
                              className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {m.body && (
                          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                            <LinkifiedText text={m.body} />
                          </p>
                        )}
                        {((m.mentions && m.mentions.length > 0) || (m.references && m.references.length > 0)) && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {(m.mentions || []).map((mt) => (
                              <span
                                key={mt.key}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-soft text-brand text-[11px] font-semibold"
                              >
                                <AtSign className="w-3 h-3" />
                                {mt.name}
                              </span>
                            ))}
                            {(m.references || []).map((ref) => (
                              <button
                                key={`${ref.kind}:${ref.id}`}
                                type="button"
                                onClick={() => openReferencedItem(ref)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-brand text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition"
                              >
                                {ref.kind === 'screenshot' ? (
                                  <ImageIcon className="w-3 h-3 text-amber-500" />
                                ) : (
                                  <FileText className="w-3 h-3 text-brand" />
                                )}
                                <span className="max-w-[200px] truncate">{ref.title}</span>
                                {ref.category && (
                                  <span className="text-[10px] text-slate-400">({ref.category})</span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                        {m.linkUrl && (
                          <a
                            href={m.linkUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-brand"
                          >
                            <Link2 className="w-3.5 h-3.5 text-brand" />
                            <span>{m.linkTitle || formatHost(m.linkUrl)}</span>
                            <ExternalLink className="w-3 h-3 text-slate-400" />
                          </a>
                        )}
                        {attachedShots.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {attachedShots.map((shot) => {
                              const idx = screenshots.findIndex((x) => x.id === shot.id)
                              return (
                                <button
                                  key={shot.id}
                                  type="button"
                                  onClick={() => setLightboxIdx(idx)}
                                  className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-brand cursor-pointer"
                                >
                                  <img
                                    src={buildColabMediaUrl(shot.contentUrl)}
                                    alt={shot.caption || shot.originalName}
                                    className="h-28 w-auto object-cover"
                                  />
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>

              {caps.canWrite && (
                <form
                  onSubmit={handleSendChat}
                  className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3"
                >
                  {pendingShots.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {pendingShots.map((p) => (
                        <div key={p.id} className="relative">
                          <img src={p.previewUrl} alt="Pending" className="h-16 w-16 object-cover rounded-xl border" />
                          <button
                            type="button"
                            onClick={() => {
                              URL.revokeObjectURL(p.previewUrl)
                              setPendingShots((prev) => prev.filter((x) => x.id !== p.id))
                            }}
                            className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full p-0.5 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {showChatLink && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                      <input
                        type="url"
                        placeholder="https://preview.example.com"
                        value={chatLinkUrl}
                        onChange={(e) => setChatLinkUrl(e.target.value)}
                        className="sm:col-span-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Link title (optional)"
                        value={chatLinkTitle}
                        onChange={(e) => setChatLinkTitle(e.target.value)}
                        className="sm:col-span-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                      />
                      <label className="sm:col-span-3 flex items-center gap-1.5 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={chatSaveLink}
                          onChange={(e) => setChatSaveLink(e.target.checked)}
                        />
                        Save to Links
                      </label>
                    </div>
                  )}

                  {pendingRefs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pendingRefs.map((ref) => (
                        <span
                          key={`${ref.kind}:${ref.id}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-brand-soft/60 text-brand text-xs font-semibold"
                        >
                          {ref.kind === 'screenshot' ? (
                            <ImageIcon className="w-3.5 h-3.5" />
                          ) : (
                            <FileText className="w-3.5 h-3.5" />
                          )}
                          <span className="max-w-[180px] truncate">{ref.title}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingRefs((prev) =>
                                prev.filter((x) => !(x.kind === ref.kind && x.id === ref.id))
                              )
                            }
                            className="hover:text-rose-600 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* @Mention Autocomplete Dropdown */}
                  {mentionOpen && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-2 space-y-1 max-h-52 overflow-y-auto">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                        <span>Tag in-project user (sends email notification)</span>
                        <button type="button" onClick={() => setMentionOpen(false)} className="cursor-pointer">
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      {filteredMentionParticipants.length === 0 ? (
                        <div className="px-2.5 py-2 text-xs text-slate-400">
                          No matching project users found.
                        </div>
                      ) : (
                        filteredMentionParticipants.map((p) => (
                          <button
                            key={p.key}
                            type="button"
                            onClick={() => insertMention(p)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-xs cursor-pointer"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white">
                              @{p.handle}{' '}
                              <span className="font-normal text-slate-500">· {p.name}</span>
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-500">
                              {p.roleLabel}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}

                  {/* #File / Image Reference Picker */}
                  {refPickerOpen && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-2 space-y-1.5 max-h-60 overflow-y-auto">
                      <div className="px-2 py-1 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Reference uploaded file or image
                        </span>
                        <input
                          value={refQuery}
                          onChange={(e) => setRefQuery(e.target.value)}
                          placeholder="Filter files or images..."
                          className="px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs w-44"
                        />
                        <button type="button" onClick={() => setRefPickerOpen(false)} className="cursor-pointer text-slate-400">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {referenceCandidates.length === 0 ? (
                        <div className="px-2.5 py-2 text-xs text-slate-400">
                          No project files or images available to reference.
                        </div>
                      ) : (
                        referenceCandidates.slice(0, 15).map((item) => (
                          <button
                            key={`${item.kind}:${item.id}`}
                            type="button"
                            onClick={() => addChatReference(item)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-left text-xs cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              {item.kind === 'screenshot' ? (
                                <ImageIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              ) : (
                                <FileText className="w-3.5 h-3.5 text-brand shrink-0" />
                              )}
                              <span className="font-semibold truncate">{item.title}</span>
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {item.kind === 'screenshot' ? 'Image' : item.category || 'File'}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      ref={chatInputRef}
                      value={chatText}
                      onChange={(e) => handleChatInputChange(e.target.value)}
                      placeholder="Write a message — type @ to tag users, # to reference files/images..."
                      className="flex-1 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm"
                    />
                    <input
                      ref={chatFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      hidden
                      onChange={(e) => {
                        const input = e.currentTarget
                        if (input.files?.length) {
                          void addPendingChatFiles(input.files, () => {
                            input.value = ''
                          })
                        } else {
                          input.value = ''
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant={mentionOpen ? 'primary' : 'outline'}
                      onClick={() => {
                        setMentionOpen((v) => !v)
                        setRefPickerOpen(false)
                      }}
                      title="Tag user (@)"
                    >
                      <AtSign className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={refPickerOpen ? 'primary' : 'outline'}
                      onClick={() => {
                        setRefPickerOpen((v) => !v)
                        setMentionOpen(false)
                      }}
                      title="Reference file or image (#)"
                    >
                      <Hash className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => chatFileRef.current?.click()}
                      title="Attach screenshot"
                    >
                      <ImageIcon className="w-4 h-4" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={showChatLink ? 'primary' : 'outline'}
                      onClick={() => setShowChatLink((v) => !v)}
                      title="Attach link"
                    >
                      <Link2 className="w-4 h-4" />
                    </Button>
                    <Button type="submit" size="sm" disabled={sendingChat}>
                      <Send className="w-4 h-4" /> {sendingChat ? 'Sending...' : 'Send'}
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          )}

          {/* SHARED LINKS */}
          {collabTab === 'links' && (
            <div className="space-y-4">
              {caps.canWrite && (
                <Card className="p-5">
                  <form onSubmit={handleAddLink} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">URL *</label>
                      <input
                        type="url"
                        required
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://figma.com/..."
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Title</label>
                      <input
                        value={linkTitle}
                        onChange={(e) => setLinkTitle(e.target.value)}
                        placeholder="Design System"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Category</label>
                      <select
                        value={linkCategory}
                        onChange={(e) => setLinkCategory(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      >
                        {COLAB_LINK_CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Note</label>
                      <input
                        value={linkNote}
                        onChange={(e) => setLinkNote(e.target.value)}
                        placeholder="Optional note"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <Button type="submit" size="sm" disabled={addingLink} className="w-full">
                        {addingLink ? '...' : 'Add'}
                      </Button>
                    </div>
                  </form>
                </Card>
              )}

              <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {['All', ...COLAB_LINK_CATEGORIES].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setLinkCatFilter(cat)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        linkCatFilter === cat
                          ? 'bg-brand text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <input
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                  placeholder="Filter links..."
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                />
              </Card>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredLinks.map((l) => (
                  <Card key={l.id} className="p-4 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-brand-soft text-brand-soft text-[10px] font-bold uppercase">
                          {l.category}
                        </span>
                        <a
                          href={l.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-bold text-sm hover:text-brand truncate"
                        >
                          {l.title}
                        </a>
                      </div>
                      <div className="text-xs text-slate-400 truncate">{l.url}</div>
                      {l.note && <div className="text-xs text-slate-600 dark:text-slate-300">{l.note}</div>}
                      <div className="text-[11px] text-slate-400">
                        {l.author} · {formatDateTimeShort(l.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(l.url)
                          toast.success('Copied link')
                        }}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={l.url}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      {caps.canWrite && (
                        <button
                          type="button"
                          onClick={() => handleDeleteLink(l.id)}
                          className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* SCREENSHOTS GALLERY */}
          {collabTab === 'gallery' && (
            <div className="space-y-4">
              {caps.canWrite && (
                <Card className="p-5">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault()
                      setGalleryDragging(true)
                    }}
                    onDragLeave={() => setGalleryDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setGalleryDragging(false)
                      if (e.dataTransfer?.files?.length) handleGalleryUpload(e.dataTransfer.files)
                    }}
                    className={`p-4 rounded-xl border-2 border-dashed flex flex-wrap items-center justify-between gap-3 ${
                      galleryDragging ? 'border-brand bg-brand-soft/40' : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="flex-1 min-w-[200px] space-y-1">
                      <div className="text-sm font-bold">Upload Screenshots (PNG, JPEG, WebP, GIF · max 12MB)</div>
                      <input
                        value={galleryCaption}
                        onChange={(e) => setGalleryCaption(e.target.value)}
                        placeholder="Optional caption for uploaded screenshots..."
                        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                      />
                    </div>
                    <input
                      ref={galleryFileRef}
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={(e) => {
                        const input = e.currentTarget
                        if (input.files?.length) {
                          void handleGalleryUpload(input.files, () => {
                            input.value = ''
                          })
                        } else {
                          input.value = ''
                        }
                      }}
                    />
                    <Button size="sm" disabled={uploadingGallery} onClick={() => galleryFileRef.current?.click()}>
                      <Upload className="w-4 h-4" /> {uploadingGallery ? 'Uploading...' : 'Choose Images'}
                    </Button>
                  </div>
                </Card>
              )}

              {screenshots.length === 0 ? (
                <Card className="p-10 text-center text-sm text-slate-400">
                  No screenshots uploaded yet. Drag &amp; drop or paste an image from clipboard.
                </Card>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {screenshots.map((shot, idx) => (
                    <Card key={shot.id} className="overflow-hidden flex flex-col justify-between">
                      <button
                        type="button"
                        onClick={() => setLightboxIdx(idx)}
                        className="block w-full bg-slate-100 dark:bg-slate-800 aspect-video overflow-hidden cursor-pointer"
                      >
                        <img
                          src={buildColabMediaUrl(shot.contentUrl)}
                          alt={shot.caption || shot.originalName}
                          className="w-full h-full object-cover hover:scale-105 transition-transform"
                        />
                      </button>
                      <div className="p-3.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{shot.caption || shot.originalName}</div>
                          <div className="text-[11px] text-slate-400">
                            {shot.author} · {formatBytes(shot.sizeBytes)} · {formatDateTimeShort(shot.createdAt)}
                          </div>
                        </div>
                        {caps.canWrite && (
                          <button
                            type="button"
                            onClick={() => handleDeleteScreenshot(shot.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== ACTIVITY VIEW ==================== */}
      {view === 'activity' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'status', 'comment', 'subtask', 'file', 'collab'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setActivityFilter(k)}
                className={`px-3 py-1 rounded-xl text-xs font-semibold capitalize cursor-pointer ${
                  activityFilter === k
                    ? 'bg-brand text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredActivity.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">No activity entries.</div>
            ) : (
              filteredActivity.map((ev) => {
                const task = ev.taskId ? taskMap.get(ev.taskId) : null
                return (
                  <div key={ev.id} className="py-3 flex items-start justify-between gap-4 text-sm">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-slate-900 dark:text-white">{ev.author}</span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold uppercase">
                          {ev.kind}
                        </span>
                        <span className="text-slate-400">{formatDateTimeShort(ev.date)}</span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 text-xs">{ev.body}</div>
                      {task && (
                        <button
                          type="button"
                          onClick={() => {
                            setDrawerTaskId(task.id)
                            setView('plan')
                          }}
                          className="text-[11px] font-semibold text-brand hover:underline cursor-pointer"
                        >
                          Task: {task.title}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </Card>
      )}

      {/* ==================== BILLING (QUOTES, INVOICES & PAYMENTS) VIEW ==================== */}
      {view === 'billing' && (
        <div className="space-y-6">
          <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold">Billing Linked to {project.name}</h3>
              <p className="text-xs text-slate-500">
                Quotes, invoices, and recorded payments linked to this Colab workspace — displayed in each document&apos;s exact currency.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                to={`/admin/estimates/create?colab_project_slug=${encodeURIComponent(slug)}&colab_project_name=${encodeURIComponent(project.name)}`}
              >
                <Button size="sm" variant="outline"><Plus className="w-4 h-4" /> New Quote</Button>
              </Link>
              <Link
                to={`/admin/invoices/create?colab_project_slug=${encodeURIComponent(slug)}&colab_project_name=${encodeURIComponent(project.name)}`}
              >
                <Button size="sm" variant="outline"><Plus className="w-4 h-4" /> New Invoice</Button>
              </Link>
              <Link to="/admin/payments/create">
                <Button size="sm"><CreditCard className="w-4 h-4" /> Record Payment</Button>
              </Link>
            </div>
          </Card>

          {/* Multi-currency summary cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-400">Total Quoted</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatCurrencyBuckets(state.linkedBilling?.summary?.quotedByCurrency, defaultCurrency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {state.linkedBilling?.estimates?.length || 0} quote(s)
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-400">Total Invoiced</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatCurrencyBuckets(state.linkedBilling?.summary?.invoicedByCurrency, defaultCurrency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {state.linkedBilling?.invoices?.length || 0} invoice(s)
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-400">Payments Collected</div>
              <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatCurrencyBuckets(state.linkedBilling?.summary?.paidByCurrency, defaultCurrency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {state.linkedBilling?.payments?.length || 0} payment(s)
              </div>
            </Card>
            <Card className="p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-400">Balance Due</div>
              <div className="text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
                {formatCurrencyBuckets(state.linkedBilling?.summary?.dueByCurrency, defaultCurrency)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Outstanding on linked invoices</div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3 overflow-x-auto">
              <h4 className="text-sm font-bold">Linked Quotes / Estimates ({state.linkedBilling?.estimates?.length || 0})</h4>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-left uppercase text-slate-400">
                    <th className="py-2 pr-2">Number</th>
                    <th className="py-2 px-2">Customer</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 pl-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(state.linkedBilling?.estimates || []).length === 0 ? (
                    <tr><td colSpan={4} className="py-6 text-center text-slate-400">No linked quotes yet.</td></tr>
                  ) : (
                    state.linkedBilling!.estimates.map((e: any) => (
                      <tr key={e.id}>
                        <td className="py-2 pr-2 font-semibold">
                          <Link to={`/admin/estimates/${e.id}/view`} className="text-brand hover:underline">
                            {e.estimate_number}
                          </Link>
                        </td>
                        <td className="py-2 px-2">{e.customer?.name || '—'}</td>
                        <td className="py-2 px-2"><StatusBadge status={e.status} /></td>
                        <td className="py-2 pl-2 text-right font-bold tabular-nums">
                          {formatMoney(e.total, e.currency || defaultCurrency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </Card>

            <Card className="p-5 space-y-3 overflow-x-auto">
              <h4 className="text-sm font-bold">Linked Invoices ({state.linkedBilling?.invoices?.length || 0})</h4>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-left uppercase text-slate-400">
                    <th className="py-2 pr-2">Number</th>
                    <th className="py-2 px-2">Customer</th>
                    <th className="py-2 px-2">Paid</th>
                    <th className="py-2 px-2 text-right">Total</th>
                    <th className="py-2 pl-2 text-right">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(state.linkedBilling?.invoices || []).length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-slate-400">No linked invoices yet.</td></tr>
                  ) : (
                    state.linkedBilling!.invoices.map((i: any) => (
                      <tr key={i.id}>
                        <td className="py-2 pr-2 font-semibold">
                          <Link to={`/admin/invoices/${i.id}/view`} className="text-brand hover:underline">
                            {i.invoice_number}
                          </Link>
                        </td>
                        <td className="py-2 px-2">{i.customer?.name || '—'}</td>
                        <td className="py-2 px-2"><StatusBadge status={i.paid_status} /></td>
                        <td className="py-2 px-2 text-right font-bold tabular-nums">
                          {formatMoney(i.total, i.currency || defaultCurrency)}
                        </td>
                        <td className="py-2 pl-2 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {formatMoney(i.due_amount, i.currency || defaultCurrency)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="p-5 space-y-3 overflow-x-auto">
            <h4 className="text-sm font-bold">Linked Payments ({state.linkedBilling?.payments?.length || 0})</h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-left uppercase text-slate-400">
                  <th className="py-2 pr-2">Payment #</th>
                  <th className="py-2 px-2">Invoice #</th>
                  <th className="py-2 px-2">Customer</th>
                  <th className="py-2 px-2">Method</th>
                  <th className="py-2 px-2">Date</th>
                  <th className="py-2 pl-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(state.linkedBilling?.payments || []).length === 0 ? (
                  <tr><td colSpan={6} className="py-6 text-center text-slate-400">No payments recorded against linked invoices yet.</td></tr>
                ) : (
                  state.linkedBilling!.payments!.map((p: any) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-2 font-semibold">
                        <Link to={`/admin/payments/${p.id}/view`} className="text-brand hover:underline">
                          {p.payment_number}
                        </Link>
                      </td>
                      <td className="py-2 px-2">
                        {p.invoice_id ? (
                          <Link to={`/admin/invoices/${p.invoice_id}/view`} className="hover:underline">
                            {p.invoice_number || `#${p.invoice_id}`}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2">{p.customer?.name || '—'}</td>
                      <td className="py-2 px-2">{p.payment_method_name || '—'}</td>
                      <td className="py-2 px-2">{formatDate(p.payment_date)}</td>
                      <td className="py-2 pl-2 text-right font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {formatMoney(p.amount, p.currency || defaultCurrency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* ==================== ZOOM CANVAS & HUB VIEW ==================== */}
      {view === 'zoom' && isManager && (
        <ProjectZoomPanel
          colabProjectSlug={slug}
          colabProjectName={project.name}
          onColabFilesChanged={() => loadState(true)}
          onCountChange={setZoomLinkedCount}
        />
      )}

      {/* ==================== TASK DETAIL SLIDE-OVER DRAWER ==================== */}
      {drawerTask && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerTaskId(null)
          }}
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px]"
        >
          <div className="drawer-enter-right w-full max-w-xl bg-white dark:bg-slate-900 h-full pb-safe shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase text-brand">
                  {drawerSection?.group} · {drawerSection?.name}
                </div>
                <h3 className="text-base font-bold truncate">{drawerTask.title}</h3>
              </div>
              <div className="flex items-center gap-1">
                {caps.canWrite && (
                  <button
                    type="button"
                    onClick={() => setEditingTaskMeta((v) => !v)}
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                    title="Edit task"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
                {caps.canAdmin && (
                  <button
                    type="button"
                    onClick={() => handleDeleteTask(drawerTask.id)}
                    className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                    title="Delete task"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerTaskId(null)}
                  className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-6">
              {editingTaskMeta ? (
                <form onSubmit={handleSaveTaskMeta} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                  <input
                    required
                    value={taskMetaDraft.title}
                    onChange={(e) => setTaskMetaDraft({ ...taskMetaDraft, title: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-semibold"
                  />
                  <textarea
                    rows={3}
                    value={taskMetaDraft.detail}
                    onChange={(e) => setTaskMetaDraft({ ...taskMetaDraft, detail: e.target.value })}
                    placeholder="Task specification..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm">Save Changes</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditingTaskMeta(false)}>Cancel</Button>
                  </div>
                </form>
              ) : (
                drawerTask.detail && (
                  <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{drawerTask.detail}</p>
                )
              )}

              {/* Status buttons */}
              <div className="flex flex-wrap gap-2">
                {(['open', 'active', 'done'] as const).map((sk) => (
                  <button
                    key={sk}
                    type="button"
                    disabled={!caps.canWrite}
                    onClick={() => updateTaskStatus(drawerTask.id, sk)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer disabled:opacity-60 ${
                      drawerTask.status === sk
                        ? TASK_STATUS_META[sk].badgeClass
                        : 'border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {TASK_STATUS_META[sk].label}
                  </button>
                ))}
              </div>

              {/* Subtasks */}
              <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-bold uppercase text-slate-400">
                  Checklist ({drawerSubtasks.filter((s) => s.done).length}/{drawerSubtasks.length})
                </div>
                <div className="space-y-1.5">
                  {drawerSubtasks.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 text-xs"
                    >
                      {editingSubId === st.id ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            value={editSubTitle}
                            onChange={(e) => setEditSubTitle(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                          />
                          <Button size="sm" onClick={() => handleRenameSubtask(st.id)}>
                            <Check className="w-3 h-3" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditingSubId(null)}>
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                      ) : (
                        <label className="flex items-center gap-2.5 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!caps.canWrite}
                            checked={st.done}
                            onChange={(e) => handleToggleSubtask(st.id, e.target.checked)}
                          />
                          <span className={st.done ? 'line-through text-slate-400' : ''}>{st.title}</span>
                        </label>
                      )}
                      {caps.canWrite && editingSubId !== st.id && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSubId(st.id)
                              setEditSubTitle(st.title)
                            }}
                            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSubtask(st.id)}
                            className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {caps.canWrite && (
                  <form onSubmit={handleAddSubtask} className="flex gap-2">
                    <input
                      value={subtaskDraft}
                      onChange={(e) => setSubtaskDraft(e.target.value)}
                      placeholder="Add checklist item..."
                      className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                    />
                    <Button type="submit" size="sm" variant="outline">Add</Button>
                  </form>
                )}
              </div>

              {/* Comments & Task Activity */}
              <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase text-slate-400">Comments &amp; Updates</div>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={drawerCommentsOnly}
                      onChange={(e) => setDrawerCommentsOnly(e.target.checked)}
                    />
                    Comments only
                  </label>
                </div>
                {caps.canWrite && (
                  <form onSubmit={handlePostComment} className="space-y-2">
                    <textarea
                      rows={2}
                      value={commentDraft}
                      onChange={(e) => setCommentDraft(e.target.value)}
                      placeholder="Write a comment for the team & client..."
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <Button type="submit" size="sm" disabled={postingComment || !commentDraft.trim()}>
                      <Send className="w-3.5 h-3.5" /> {postingComment ? 'Posting...' : 'Post Comment'}
                    </Button>
                  </form>
                )}
                <div className="space-y-2">
                  {drawerEvents.map((ev) => (
                    <div key={ev.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{ev.author}</span>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-400">
                            {ev.kind}
                          </span>
                          <span className="text-slate-400">{formatDateTimeShort(ev.date)}</span>
                        </div>
                        {ev.kind === 'comment' && caps.canWrite && (
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(ev.id)}
                            className="text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{ev.body}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SCREENSHOT LIGHTBOX ==================== */}
      {activeShot && (
        <div className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-xs flex flex-col p-3 sm:p-4 pt-safe pb-safe">
          <div className="flex flex-wrap items-center justify-between gap-3 text-white text-xs pb-3">
            <div>
              <div className="font-bold text-sm">{activeShot.caption || activeShot.originalName}</div>
              <div className="text-slate-400">
                {activeShot.author} · {formatDateTimeShort(activeShot.createdAt)} · {lightboxIdx + 1}/{screenshots.length}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setLightboxZoomed((z) => !z)}>
                {lightboxZoomed ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
              </Button>
              <a href={buildColabMediaUrl(activeShot.contentUrl)} download={activeShot.originalName}>
                <Button size="sm" variant="outline"><Download className="w-4 h-4" /></Button>
              </a>
              {caps.canWrite && (
                <Button size="sm" variant="danger" onClick={() => handleDeleteScreenshot(activeShot.id)}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              )}
              <button
                type="button"
                onClick={() => {
                  setLightboxIdx(-1)
                  setLightboxZoomed(false)
                }}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex items-center justify-center relative overflow-auto">
            {screenshots.length > 1 && (
              <button
                type="button"
                onClick={() => setLightboxIdx((i) => (i - 1 + screenshots.length) % screenshots.length)}
                className="absolute left-3 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <img
              src={buildColabMediaUrl(activeShot.contentUrl)}
              alt={activeShot.caption || activeShot.originalName}
              className={`rounded-xl shadow-2xl transition-transform ${
                lightboxZoomed ? 'max-w-none scale-125' : 'max-h-[82vh] max-w-[90vw] object-contain'
              }`}
            />
            {screenshots.length > 1 && (
              <button
                type="button"
                onClick={() => setLightboxIdx((i) => (i + 1) % screenshots.length)}
                className="absolute right-3 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
