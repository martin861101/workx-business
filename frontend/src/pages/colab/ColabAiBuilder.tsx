import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Check,
  FileText,
  FolderPlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ColabProjectSummary, Customer, ZoomMultiSourceBrief } from '../../types'
import { Button, Card, Input, Select, Textarea } from '../../components/ui/Primitives'
import { formatBytes } from './colabUtils'
import { ZoomSourcePickerModal } from '../meets/ZoomSourcePickerModal'

type TaskStatus = 'open' | 'active' | 'done'

interface PreviewTask {
  uid: string
  included: boolean
  title: string
  detail: string
  status: TaskStatus
}

interface PreviewSection {
  uid: string
  group: string
  name: string
  intro: string
  targetSectionId: 'new' | number
  tasks: PreviewTask[]
}

interface PreviewPlan {
  modelUsed: string
  projectName: string
  businessName: string
  intro: string
  accentColor: string
  references: [string, string][]
  existingSections: Array<{ id: number; name: string; group: string }>
  sections: PreviewSection[]
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const res = String(reader.result || '')
      const comma = res.indexOf(',')
      resolve(comma >= 0 ? res.slice(comma + 1) : res)
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

export function ColabAiBuilder({
  lockedMode = null,
  lockedProjectSlug = '',
  lockedProjectName = '',
  projectsList = [],
  initialPromptText = '',
  initialBusinessName = '',
  initialContactEmail = '',
  initialZoomBrief = null,
  sourceContextBanner = null,
  onCreated,
  onImportedToExisting,
}: {
  lockedMode?: 'create' | 'edit' | null
  lockedProjectSlug?: string
  lockedProjectName?: string
  projectsList?: ColabProjectSummary[]
  initialPromptText?: string
  initialBusinessName?: string
  initialContactEmail?: string
  initialZoomBrief?: ZoomMultiSourceBrief | null
  sourceContextBanner?: React.ReactNode
  onCreated?: (slug: string) => void
  onImportedToExisting?: () => void | Promise<void>
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { user, zoomStatus } = useAuth()
  const isManager = user?.role === 'super admin' || user?.role === 'company admin'

  const [aiStatus, setAiStatus] = useState<{ configured: boolean; model: string } | null>(null)
  const [mode, setMode] = useState<'create' | 'edit'>(lockedMode || 'create')
  const [targetSlug, setTargetSlug] = useState(
    lockedProjectSlug || (projectsList[0]?.slug ?? '')
  )
  const [promptText, setPromptText] = useState(initialPromptText || '')
  const [docFile, setDocFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [savingLocal, setSavingLocal] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Multi-source Zoom Canvas / Hub / Meeting state
  const [zoomPickerOpen, setZoomPickerOpen] = useState(false)
  const [loadingZoomBrief, setLoadingZoomBrief] = useState(false)
  const [zoomSources, setZoomSources] = useState<ZoomMultiSourceBrief['sources']>(
    initialZoomBrief?.sources || []
  )
  const [zoomHubItemIds, setZoomHubItemIds] = useState<number[]>(
    initialZoomBrief?.hub_item_ids || []
  )
  const [zoomMeetingIds, setZoomMeetingIds] = useState<number[]>(
    initialZoomBrief?.meeting_ids || []
  )
  const [zoomWarnings, setZoomWarnings] = useState<string[]>(initialZoomBrief?.warnings || [])
  const [zoomReferences, setZoomReferences] = useState<[string, string][]>(
    initialZoomBrief?.references || []
  )
  const [zoomAttachment, setZoomAttachment] = useState<ZoomMultiSourceBrief['attachment']>(
    initialZoomBrief?.attachment || null
  )
  const [zoomCustomerId, setZoomCustomerId] = useState<number | null>(
    initialZoomBrief?.customer_id || null
  )
  const [zoomBusinessHint, setZoomBusinessHint] = useState(
    initialZoomBrief?.business_name || initialBusinessName || ''
  )
  const [pushHubToColabOnCommit, setPushHubToColabOnCommit] = useState(true)

  // Preview state after Gemini generation
  const [preview, setPreview] = useState<PreviewPlan | null>(null)
  const [workxCustomers, setWorkxCustomers] = useState<Customer[]>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    initialZoomBrief?.customer_id || null
  )
  const [newProjectEmail, setNewProjectEmail] = useState(initialContactEmail || '')
  const [newLogoFile, setNewLogoFile] = useState<File | null>(null)
  const [newLogoPreview, setNewLogoPreview] = useState('')
  const [updateExistingIntro, setUpdateExistingIntro] = useState(false)
  const logoInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api
      .get('/colab/ai/status')
      .then((res) => setAiStatus(res.data))
      .catch(() => {})
    api
      .get('/customers?limit=200')
      .then((res) => setWorkxCustomers(res.data?.data || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (initialPromptText && !promptText) {
      setPromptText(initialPromptText)
    }
  }, [initialPromptText])

  useEffect(() => {
    if (initialContactEmail && !newProjectEmail) {
      setNewProjectEmail(initialContactEmail)
    }
  }, [initialContactEmail])

  useEffect(() => {
    if (!initialZoomBrief) return
    setZoomSources(initialZoomBrief.sources || [])
    setZoomHubItemIds(initialZoomBrief.hub_item_ids || [])
    setZoomMeetingIds(initialZoomBrief.meeting_ids || [])
    setZoomWarnings(initialZoomBrief.warnings || [])
    setZoomReferences(initialZoomBrief.references || [])
    setZoomAttachment(initialZoomBrief.attachment || null)
    setZoomCustomerId(initialZoomBrief.customer_id || null)
    if (initialZoomBrief.customer_id) setSelectedCustomerId(initialZoomBrief.customer_id)
    if (initialZoomBrief.business_name) setZoomBusinessHint(initialZoomBrief.business_name)
    if (initialZoomBrief.contact_email && !newProjectEmail) {
      setNewProjectEmail(initialZoomBrief.contact_email)
    }
    if (initialZoomBrief.prompt_text && !promptText) {
      setPromptText(initialZoomBrief.prompt_text)
    }
  }, [initialZoomBrief])

  async function loadZoomSelection(selection: { hubItemIds: number[]; meetingIds: number[] }) {
    if (selection.hubItemIds.length === 0 && selection.meetingIds.length === 0) {
      setZoomSources([])
      setZoomHubItemIds([])
      setZoomMeetingIds([])
      setZoomWarnings([])
      setZoomReferences([])
      setZoomAttachment(null)
      return
    }
    setLoadingZoomBrief(true)
    try {
      const res = await api.post('/zoom/ai/project-brief', {
        hub_item_ids: selection.hubItemIds,
        meeting_ids: selection.meetingIds,
        include_binary_attachment: true,
      })
      const brief: ZoomMultiSourceBrief = res.data?.data
      if (!brief) return
      setZoomSources(brief.sources || [])
      setZoomHubItemIds(brief.hub_item_ids || [])
      setZoomMeetingIds(brief.meeting_ids || [])
      setZoomWarnings(brief.warnings || [])
      setZoomReferences(brief.references || [])
      setZoomAttachment(brief.attachment || null)
      setZoomCustomerId(brief.customer_id || null)
      if (brief.customer_id) setSelectedCustomerId(brief.customer_id)
      if (brief.business_name) setZoomBusinessHint(brief.business_name)
      if (brief.contact_email && !newProjectEmail) setNewProjectEmail(brief.contact_email)
      if (brief.prompt_text) setPromptText(brief.prompt_text)
      toast.success(`Loaded ${brief.sources.length} Zoom source(s) into AI brief`)
    } catch (err: any) {
      toast.error('Failed to load Zoom sources', err?.response?.data?.message || err.message)
    } finally {
      setLoadingZoomBrief(false)
    }
  }

  function removeZoomSource(sourceType: 'hub_item' | 'meeting', id: number) {
    const nextHub =
      sourceType === 'hub_item' ? zoomHubItemIds.filter((x) => x !== id) : zoomHubItemIds
    const nextMeetings =
      sourceType === 'meeting' ? zoomMeetingIds.filter((x) => x !== id) : zoomMeetingIds
    void loadZoomSelection({ hubItemIds: nextHub, meetingIds: nextMeetings })
  }

  useEffect(() => {
    if (lockedMode) setMode(lockedMode)
  }, [lockedMode])

  useEffect(() => {
    if (lockedProjectSlug) {
      setTargetSlug(lockedProjectSlug)
    } else if (!targetSlug && projectsList.length > 0) {
      setTargetSlug(projectsList[0].slug)
    }
  }, [lockedProjectSlug, projectsList, targetSlug])

  useEffect(() => {
    return () => {
      if (newLogoPreview) URL.revokeObjectURL(newLogoPreview)
    }
  }, [newLogoPreview])

  function handleDocSelect(file?: File | null) {
    if (!file) return
    if (file.size > 16 * 1024 * 1024) {
      toast.error('Document too large', 'Imported document exceeds the 16 MB limit.')
      return
    }
    setDocFile(file)
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault()
    if (!promptText.trim() && !docFile && !zoomAttachment) {
      toast.error('Input required', 'Enter project notes, import a document, or attach Zoom Canvas/Hub sources first.')
      return
    }
    if (mode === 'edit' && !targetSlug) {
      toast.error('Project required', 'Select an existing project to add milestones to.')
      return
    }

    setGenerating(true)
    try {
      let documentPayload: { filename: string; mimeType: string; base64: string } | null = null
      if (docFile) {
        const base64 = await readFileAsBase64(docFile)
        documentPayload = {
          filename: docFile.name,
          mimeType: docFile.type || '',
          base64,
        }
      } else if (zoomAttachment) {
        documentPayload = {
          filename: zoomAttachment.filename,
          mimeType: zoomAttachment.mimeType,
          base64: zoomAttachment.base64,
        }
      }

      const res = await api.post('/colab/ai/generate', {
        mode,
        projectSlug: mode === 'edit' ? targetSlug : '',
        promptText: promptText.trim(),
        document: documentPayload,
      })

      const generated = res.data?.result
      if (!generated) {
        throw new Error('Unexpected response from AI generator.')
      }

      const mergedRefsMap = new Map<string, string>()
      for (const [l, u] of Array.isArray(generated.references) ? generated.references : []) {
        if (u) mergedRefsMap.set(u, l || u)
      }
      for (const [l, u] of zoomReferences) {
        if (u && !mergedRefsMap.has(u)) mergedRefsMap.set(u, l || u)
      }
      const mergedRefs: [string, string][] = [...mergedRefsMap.entries()].map(([u, l]) => [l, u])

      const now = Date.now()
      setPreview({
        modelUsed: generated.modelUsed || aiStatus?.model || 'gemini',
        projectName: generated.projectName || '',
        businessName: generated.businessName || zoomBusinessHint || initialBusinessName || '',
        intro: generated.intro || '',
        accentColor: generated.accentColor || '#4F46E5',
        references: mergedRefs,
        existingSections: Array.isArray(generated.existingSections)
          ? generated.existingSections
          : [],
        sections: (generated.sections || []).map((s: any, sIdx: number) => ({
          uid: `sec-${now}-${sIdx}`,
          group: s.group || 'Delivery',
          name: s.name || '',
          intro: s.intro || '',
          targetSectionId: s.matchedSectionId ? Number(s.matchedSectionId) : 'new',
          tasks: (s.tasks || []).map((t: any, tIdx: number) => ({
            uid: `task-${now}-${sIdx}-${tIdx}`,
            included: true,
            title: t.title || '',
            detail: t.detail || '',
            status: (['open', 'active', 'done'].includes(t.status) ? t.status : 'open') as TaskStatus,
          })),
        })),
      })
      toast.success(`Structured ${generated.sections?.length || 0} milestone sections`)
    } catch (err: any) {
      toast.error('AI generation failed', err?.response?.data?.message || err.message)
    } finally {
      setGenerating(false)
    }
  }

  function updateSection(secUid: string, patch: Partial<PreviewSection>) {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) => (s.uid === secUid ? { ...s, ...patch } : s)),
          }
        : prev
    )
  }

  function removeSection(secUid: string) {
    setPreview((prev) =>
      prev ? { ...prev, sections: prev.sections.filter((s) => s.uid !== secUid) } : prev
    )
  }

  function addBlankSection() {
    const now = Date.now()
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: [
              ...prev.sections,
              {
                uid: `sec-${now}`,
                group: 'Delivery',
                name: 'New Milestone Section',
                intro: '',
                targetSectionId: 'new',
                tasks: [
                  {
                    uid: `task-${now}-0`,
                    included: true,
                    title: '',
                    detail: '',
                    status: 'open',
                  },
                ],
              },
            ],
          }
        : prev
    )
  }

  function updateTask(secUid: string, taskUid: string, patch: Partial<PreviewTask>) {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) =>
              s.uid === secUid
                ? {
                    ...s,
                    tasks: s.tasks.map((t) => (t.uid === taskUid ? { ...t, ...patch } : t)),
                  }
                : s
            ),
          }
        : prev
    )
  }

  function addTaskToSection(secUid: string) {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) =>
              s.uid === secUid
                ? {
                    ...s,
                    tasks: [
                      ...s.tasks,
                      {
                        uid: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        included: true,
                        title: '',
                        detail: '',
                        status: 'open',
                      },
                    ],
                  }
                : s
            ),
          }
        : prev
    )
  }

  function removeTaskFromSection(secUid: string, taskUid: string) {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) =>
              s.uid === secUid
                ? { ...s, tasks: s.tasks.filter((t) => t.uid !== taskUid) }
                : s
            ),
          }
        : prev
    )
  }

  function toggleAllTasks(include: boolean) {
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) => ({
              ...s,
              tasks: s.tasks.map((t) => ({ ...t, included: include })),
            })),
          }
        : prev
    )
  }

  async function handleCommit() {
    if (!preview) return
    const preparedSections = preview.sections
      .map((s) => ({
        group: s.group.trim() || 'Delivery',
        name: s.name.trim(),
        intro: s.intro.trim(),
        targetSectionId: s.targetSectionId === 'new' ? 'new' : Number(s.targetSectionId),
        tasks: s.tasks
          .filter((t) => t.included && t.title.trim())
          .map((t) => ({
            title: t.title.trim(),
            detail: t.detail.trim(),
            status: t.status,
          })),
      }))
      .filter((s) => (s.name || Number.isInteger(s.targetSectionId)) && s.tasks.length > 0)

    if (preparedSections.length === 0) {
      toast.error('Selection required', 'Include at least one section with a checklist item.')
      return
    }

    const cleanRefs = (preview.references || []).filter(([l, u]) => l.trim() && u.trim())

    setCommitting(true)
    try {
      if (mode === 'create') {
        if (!preview.projectName.trim()) {
          setCommitting(false)
          toast.error('Project name required', 'Enter a project name before creating.')
          return
        }
        const effectiveCustomerId = selectedCustomerId || zoomCustomerId || null
        const res = await api.post('/colab/projects', {
          name: preview.projectName.trim(),
          workxCustomerId: effectiveCustomerId,
          businessName: preview.businessName.trim(),
          contactEmail: newProjectEmail.trim(),
          intro: preview.intro.trim(),
          accentColor: preview.accentColor || '#4F46E5',
          references: cleanRefs,
          autoLinkClients: true,
          sections: preparedSections,
        })
        const createdSlug = res.data?.project?.slug
        const autoLinkedCount = Array.isArray(res.data?.autoLinkedClients)
          ? res.data.autoLinkedClients.length
          : 0
        if (newLogoFile && createdSlug) {
          try {
            const fd = new FormData()
            fd.append('file', newLogoFile)
            await api.post(`/colab/projects/${encodeURIComponent(createdSlug)}/logo`, fd, {
              headers: { 'Content-Type': 'multipart/form-data' },
            })
          } catch (logoErr: any) {
            toast.error(
              'Project created, but logo upload failed',
              logoErr?.response?.data?.message || logoErr.message
            )
          }
        }
        if (createdSlug && (zoomHubItemIds.length > 0 || zoomMeetingIds.length > 0)) {
          await syncZoomSourcesToColabProject(createdSlug, true)
        }
        toast.success(
          autoLinkedCount > 0
            ? `Created "${res.data?.project?.name || preview.projectName}" and auto-linked ${autoLinkedCount} client login${autoLinkedCount === 1 ? '' : 's'}!`
            : `Created "${res.data?.project?.name || preview.projectName}" with AI milestones!`
        )
        if (onCreated && createdSlug) {
          onCreated(createdSlug)
        } else if (createdSlug) {
          navigate(`/admin/colab/workspace/${createdSlug}`)
        }
      } else {
        const res = await api.post(
          `/colab/projects/${encodeURIComponent(targetSlug)}/batch-import`,
          {
            sections: preparedSections,
            updateIntro: updateExistingIntro ? preview.intro.trim() : '',
            appendReferences: cleanRefs,
          }
        )
        if (targetSlug && (zoomHubItemIds.length > 0 || zoomMeetingIds.length > 0)) {
          await syncZoomSourcesToColabProject(targetSlug, false)
        }
        const tasksAdded = res.data?.tasksAdded || 0
        const touchedSections =
          (res.data?.sectionsCreated || 0) + (res.data?.sectionsUpdated || 0)
        toast.success(
          `Added ${tasksAdded} checklist item${tasksAdded === 1 ? '' : 's'} across ${touchedSections} section${touchedSections === 1 ? '' : 's'}!`
        )
        setPreview(null)
        setPromptText('')
        setDocFile(null)
        if (onImportedToExisting) {
          await onImportedToExisting()
        } else {
          navigate(`/admin/colab/workspace/${targetSlug}`)
        }
      }
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setCommitting(false)
    }
  }

  async function syncZoomSourcesToColabProject(slug: string, markGenerated: boolean) {
    try {
      await api.post('/zoom/hub/items/link-bulk', {
        item_ids: zoomHubItemIds,
        meeting_ids: zoomMeetingIds,
        colab_project_slug: slug,
        mark_generated: markGenerated,
      })
      if (pushHubToColabOnCommit && zoomHubItemIds.length > 0) {
        for (const hId of zoomHubItemIds.slice(0, 10)) {
          await api
            .post(`/zoom/hub/items/${hId}/push-to-colab`, {
              colab_project_slug: slug,
            })
            .catch(() => {})
        }
      }
    } catch {
      // Non-blocking link sync
    }
  }

  async function handleSaveAsLocalProject() {
    if (!preview) return
    if (!preview.projectName.trim()) {
      toast.error('Project name required')
      return
    }
    setSavingLocal(true)
    try {
      const res = await api.post('/zoom/ai/create-local-project', {
        name: preview.projectName.trim(),
        customer_id: zoomCustomerId,
        description: preview.intro.trim(),
        sections: preview.sections,
        hub_item_ids: zoomHubItemIds,
        meeting_ids: zoomMeetingIds,
      })
      const createdId = res.data?.data?.id
      toast.success(`Saved local Workx project "${preview.projectName.trim()}"`)
      if (createdId) {
        navigate(`/admin/colab/local/${createdId}/edit`)
      } else {
        navigate('/admin/colab?view=local')
      }
    } catch (err: any) {
      toast.error('Local project save failed', err?.response?.data?.message || err.message)
    } finally {
      setSavingLocal(false)
    }
  }

  const selectedTaskCount = preview
    ? preview.sections.reduce(
        (acc, s) => acc + s.tasks.filter((t) => t.included && t.title.trim()).length,
        0
      )
    : 0
  const activeSectionCount = preview
    ? preview.sections.filter((s) => s.tasks.some((t) => t.included && t.title.trim())).length
    : 0

  return (
    <div className="space-y-6">
      {sourceContextBanner}
      {aiStatus && !aiStatus.configured && (
        <Card className="p-4 border-amber-200 dark:border-amber-800/80 bg-amber-50/85 dark:bg-amber-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Gemini API key is not configured</div>
              <p className="opacity-90 mt-0.5">
                Add your Google Gemini API key in Settings → Colab mail and Gemini to generate project roadmaps and checklists.
              </p>
            </div>
          </div>
          <Link to="/admin/settings/colab-keys" className="shrink-0">
            <Button size="sm" variant="outline">
              <Settings className="w-3.5 h-3.5" /> Configure Gemini in Settings
            </Button>
          </Link>
        </Card>
      )}

      {/* INPUT CARD */}
      <Card className="p-5 sm:p-6">
        <form onSubmit={handleGenerate} className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="p-2.5 rounded-xl bg-brand-soft text-brand border border-brand/20 shrink-0">
                <Sparkles className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  AI Project &amp; Milestone Builder
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Paste plain-text specifications or import a document (PDF, Word DOCX, Markdown, TXT, CSV, JSON, or image) to generate structured milestone workstreams, sections, and checklists.
                </p>
              </div>
            </div>
            {aiStatus?.configured && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-brand-soft text-brand-soft border border-brand/20 shrink-0">
                <Sparkles className="w-3 h-3" /> {aiStatus.model}
              </span>
            )}
          </div>

          {!lockedMode && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setMode('create')
                  setPreview(null)
                }}
                className={`flex items-start gap-3 p-4 rounded-2xl border text-left transition cursor-pointer ${
                  mode === 'create'
                    ? 'border-brand bg-brand-soft text-brand-soft shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <FolderPlus className="w-5 h-5 text-brand shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Create new project
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Generate a complete new client workspace from scratch
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('edit')
                  setPreview(null)
                }}
                className={`flex items-start gap-3 p-4 rounded-2xl border text-left transition cursor-pointer ${
                  mode === 'edit'
                    ? 'border-brand bg-brand-soft text-brand-soft shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Layers className="w-5 h-5 text-brand shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Add to existing project
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Append new milestone sections &amp; checklists to an existing project
                  </div>
                </div>
              </button>
            </div>
          )}

          {mode === 'edit' && !lockedProjectSlug && (
            <div className="max-w-md">
              <Select
                label="Target existing project *"
                value={targetSlug}
                onChange={(e) => {
                  setTargetSlug(e.target.value)
                  setPreview(null)
                }}
                required
              >
                {projectsList.length === 0 && (
                  <option value="">No existing projects found</option>
                )}
                {projectsList.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} {p.businessName ? `(${p.businessName})` : ''}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {mode === 'edit' && lockedProjectSlug && (
            <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-800/70 bg-indigo-50/75 dark:bg-indigo-950/30 px-4 py-3 text-xs text-indigo-900 dark:text-indigo-200">
              Adding new AI-generated milestone sections, headings, and checklist items into{' '}
              <strong>{lockedProjectName || lockedProjectSlug}</strong>. Existing items, statuses, and comments will not be overwritten.
            </div>
          )}

          {/* Zoom Canvas, Hub & Meeting Sources Picker */}
          {isManager && (zoomStatus.connected || zoomSources.length > 0 || (zoomStatus.hubItemsCount || 0) > 0) && (
            <div className="rounded-2xl border border-brand/25 bg-brand-soft/25 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Video className="w-4 h-4 text-brand shrink-0" />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      Zoom Canvas, Hub &amp; Meeting Sources
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Combine Zoom Canvas docs, Hub files, notes, transcripts, recordings &amp; meetings into one AI brief.
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingZoomBrief}
                  onClick={() => setZoomPickerOpen(true)}
                >
                  {loadingZoomBrief ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading...
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      {zoomSources.length > 0 ? 'Change Zoom Sources' : 'Import from Zoom Hub / Meets'}
                    </>
                  )}
                </Button>
              </div>

              {zoomSources.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {zoomSources.map((src) => (
                    <span
                      key={`${src.source_type}-${src.id}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                    >
                      <span className="uppercase text-[10px] font-bold text-brand">{src.kind}</span>
                      <span className="max-w-[200px] truncate">{src.title}</span>
                      {src.has_binary_doc && (
                        <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          (Doc attached)
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeZoomSource(src.source_type, src.id)}
                        className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        aria-label={`Remove ${src.title}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {zoomWarnings.length > 0 && (
                <div className="text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                  {zoomWarnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Document Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              if (e.dataTransfer?.files?.[0]) handleDocSelect(e.dataTransfer.files[0])
            }}
            className={`rounded-2xl border-2 border-dashed p-4 transition-colors ${
              dragging
                ? 'border-brand bg-brand-soft/60'
                : docFile
                ? 'border-brand/50 bg-slate-50/80 dark:bg-slate-900/60'
                : 'border-slate-200 dark:border-slate-700/90 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.png,.jpg,.jpeg,.webp,.gif"
              hidden
              onChange={(e) => {
                if (e.target.files?.[0]) handleDocSelect(e.target.files[0])
                e.target.value = ''
              }}
            />

            {docFile ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="p-2 rounded-xl bg-brand-soft text-brand shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {docFile.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {formatBytes(docFile.size)} · Ready for Gemini extraction
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Change file
                  </Button>
                  <button
                    type="button"
                    onClick={() => setDocFile(null)}
                    aria-label="Remove document"
                    className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : zoomAttachment ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    Attached from Zoom Hub: {zoomAttachment.filename}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {formatBytes(zoomAttachment.sizeBytes)} · Will be parsed directly by Gemini alongside your brief
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Override with local file
                  </Button>
                  <button
                    type="button"
                    onClick={() => setZoomAttachment(null)}
                    aria-label="Detach Zoom document"
                    className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 w-fit shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Import a scope document, quote, or specification (optional)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Drop a PDF, Word (.docx), Markdown (.md), TXT, CSV, JSON, or spec screenshot up to 16 MB
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Import document
                </Button>
              </div>
            )}
          </div>

          <Textarea
            label={
              docFile
                ? 'Additional instructions or notes (optional when a document is attached)'
                : 'Plain-text project brief, scope of work, or feature list'
            }
            rows={6}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder={
              mode === 'create'
                ? 'Paste a client proposal, meeting notes, feature list, or describe the project in plain English…\n\nExample: Build an e-commerce wholesale portal for Cape Roasters with trade account approval, tiered pricing tables, recurring subscriptions, and invoice sync.'
                : 'Paste new scope items, phase 2 requirements, change requests, or instructions for what milestones and checklists to add…'
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              You will be able to review, edit, or uncheck any generated section or item before saving.
            </span>
            <Button
              type="submit"
              disabled={generating || aiStatus?.configured === false}
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Structuring with Gemini…</span>
                </>
              ) : preview ? (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Regenerate preview</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Generate milestones &amp; checklists</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </Card>

      {/* INTERACTIVE EDITABLE PREVIEW */}
      {preview && (
        <div className="space-y-4">
          <Card className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Review &amp; customize generated plan
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-soft text-brand-soft border border-brand/20">
                    {preview.modelUsed}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  <strong>{activeSectionCount}</strong> milestone section
                  {activeSectionCount === 1 ? '' : 's'} and <strong>{selectedTaskCount}</strong>{' '}
                  checklist item{selectedTaskCount === 1 ? '' : 's'} selected. Edit any heading or wording inline before saving.
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => toggleAllTasks(true)}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => toggleAllTasks(false)}
                >
                  Deselect all
                </Button>
              </div>
            </div>

            {mode === 'create' && (
              <>
                <div className="flex flex-wrap items-center gap-4 p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 flex items-center justify-center overflow-hidden shrink-0">
                    {newLogoPreview ? (
                      <img
                        src={newLogoPreview}
                        alt="Client logo preview"
                        className="w-full h-full object-contain p-1"
                      />
                    ) : (
                      <span className="text-[11px] text-slate-400 text-center px-1">No logo</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-[180px]">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Client logo (optional)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Upload PNG, JPEG, WebP, or GIF now or add later in Project Management.
                    </div>
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        setNewLogoFile(f)
                        setNewLogoPreview(URL.createObjectURL(f))
                      }
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => logoInputRef.current?.click()}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {newLogoPreview ? 'Change logo' : 'Upload logo'}
                    </Button>
                    {newLogoPreview && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setNewLogoFile(null)
                          setNewLogoPreview('')
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Input
                    label="Project name *"
                    value={preview.projectName}
                    onChange={(e) =>
                      setPreview((prev) => (prev ? { ...prev, projectName: e.target.value } : prev))
                    }
                  />
                  <Select
                    label="Workx Client (Auto-Link Existing Logins)"
                    value={selectedCustomerId ? String(selectedCustomerId) : ''}
                    onChange={(e) => {
                      const val = e.target.value
                      if (!val) {
                        setSelectedCustomerId(null)
                        return
                      }
                      const id = Number(val)
                      setSelectedCustomerId(id)
                      const cust = workxCustomers.find((c) => c.id === id)
                      if (cust) {
                        setPreview((prev) => (prev ? { ...prev, businessName: cust.name || prev.businessName } : prev))
                        if (cust.email) setNewProjectEmail(cust.email)
                      }
                    }}
                  >
                    <option value="">— None / Match by email —</option>
                    {workxCustomers.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                        {c.email ? ` (${c.email})` : ''}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Business / Client name"
                    value={preview.businessName}
                    onChange={(e) =>
                      setPreview((prev) => (prev ? { ...prev, businessName: e.target.value } : prev))
                    }
                  />
                  <Input
                    label="Primary client email (auto-links matching logins)"
                    type="email"
                    value={newProjectEmail}
                    onChange={(e) => setNewProjectEmail(e.target.value)}
                    placeholder="client@business.com"
                  />
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Accent color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={preview.accentColor}
                        onChange={(e) =>
                          setPreview((prev) =>
                            prev ? { ...prev, accentColor: e.target.value } : prev
                          )
                        }
                        className="h-10 w-12 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={preview.accentColor}
                        onChange={(e) =>
                          setPreview((prev) =>
                            prev ? { ...prev, accentColor: e.target.value } : prev
                          )
                        }
                        className="flex-1 min-h-[40px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950/90 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>

                <Textarea
                  label="Executive overview"
                  rows={2}
                  value={preview.intro}
                  onChange={(e) =>
                    setPreview((prev) => (prev ? { ...prev, intro: e.target.value } : prev))
                  }
                />

                {preview.references.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Detected reference links
                    </div>
                    {preview.references.map(([label, url], idx) => (
                      <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div className="sm:col-span-4">
                          <Input
                            placeholder="Label"
                            value={label}
                            onChange={(e) =>
                              setPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      references: prev.references.map((r, i) =>
                                        i === idx ? [e.target.value, r[1]] : r
                                      ),
                                    }
                                  : prev
                              )
                            }
                          />
                        </div>
                        <div className="sm:col-span-7">
                          <Input
                            placeholder="https://..."
                            type="url"
                            value={url}
                            onChange={(e) =>
                              setPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      references: prev.references.map((r, i) =>
                                        i === idx ? [r[0], e.target.value] : r
                                      ),
                                    }
                                  : prev
                              )
                            }
                          />
                        </div>
                        <div className="sm:col-span-1 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setPreview((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      references: prev.references.filter((_, i) => i !== idx),
                                    }
                                  : prev
                              )
                            }
                            className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 rounded-lg cursor-pointer"
                            aria-label="Remove reference"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {mode === 'edit' && preview.intro && (
              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={updateExistingIntro}
                  onChange={(e) => setUpdateExistingIntro(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-600"
                />
                <span>Also update project overview text with AI summary</span>
              </label>
            )}
          </Card>

          {/* Generated Milestone Sections */}
          {preview.sections.map((sec) => (
            <Card key={sec.uid} className="p-5 space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full sm:w-48">
                  <Input
                    label="Milestone workstream"
                    value={sec.group}
                    onChange={(e) => updateSection(sec.uid, { group: e.target.value })}
                    placeholder="e.g. Core Platform"
                  />
                </div>
                <div className="flex-1 min-w-[200px]">
                  <Input
                    label="Section heading"
                    value={sec.name}
                    onChange={(e) => updateSection(sec.uid, { name: e.target.value })}
                    placeholder="Section heading"
                  />
                </div>
                {mode === 'edit' && preview.existingSections.length > 0 && (
                  <div className="w-full sm:w-64">
                    <Select
                      label="Destination"
                      value={String(sec.targetSectionId)}
                      onChange={(e) =>
                        updateSection(sec.uid, {
                          targetSectionId:
                            e.target.value === 'new' ? 'new' : Number(e.target.value),
                        })
                      }
                    >
                      <option value="new">+ Create as new section</option>
                      {preview.existingSections.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          Append to: {ex.name} ({ex.group})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeSection(sec.uid)}
                  title="Remove section"
                  aria-label={`Remove section ${sec.name}`}
                  className="p-2.5 rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <Input
                value={sec.intro}
                onChange={(e) => updateSection(sec.uid, { intro: e.target.value })}
                placeholder="Optional 1-line intro for this section…"
              />

              <div className="space-y-2.5">
                {sec.tasks.map((t) => (
                  <div
                    key={t.uid}
                    className={`rounded-xl border p-3.5 space-y-2 transition-opacity ${
                      t.included
                        ? 'border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/50'
                        : 'border-slate-200/60 dark:border-slate-800/60 bg-slate-50/30 dark:bg-slate-900/20 opacity-55'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={t.included}
                        onChange={(e) => updateTask(sec.uid, t.uid, { included: e.target.checked })}
                        aria-label={`Include ${t.title || 'item'}`}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 cursor-pointer shrink-0"
                      />
                      <input
                        type="text"
                        value={t.title}
                        onChange={(e) => updateTask(sec.uid, t.uid, { title: e.target.value })}
                        placeholder="Checklist item title…"
                        className="flex-1 min-w-[200px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm font-medium text-slate-900 dark:text-slate-100"
                      />
                      <select
                        value={t.status}
                        onChange={(e) =>
                          updateTask(sec.uid, t.uid, { status: e.target.value as TaskStatus })
                        }
                        className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <option value="open">Not started</option>
                        <option value="active">In progress</option>
                        <option value="done">Completed</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => removeTaskFromSection(sec.uid, t.uid)}
                        title="Remove item"
                        aria-label={`Remove ${t.title || 'item'}`}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={t.detail}
                      onChange={(e) => updateTask(sec.uid, t.uid, { detail: e.target.value })}
                      placeholder="Implementation detail / acceptance criteria…"
                      className="w-full rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-700 dark:text-slate-200"
                    />
                  </div>
                ))}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => addTaskToSection(sec.uid)}
              >
                <Plus className="w-3.5 h-3.5" /> Add item to section
              </Button>
            </Card>
          ))}

          {/* Commit footer bar */}
          <Card className="p-4 sm:p-5 space-y-3">
            {zoomHubItemIds.length > 0 && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer pb-2 border-b border-slate-100 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={pushHubToColabOnCommit}
                  onChange={(e) => setPushHubToColabOnCommit(e.target.checked)}
                  className="w-4 h-4 rounded"
                />
                <span>
                  Automatically link all {zoomHubItemIds.length} Zoom Hub item(s) &amp; attach them to this Colab project&apos;s Files tab
                </span>
              </label>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="button" variant="outline" size="sm" onClick={addBlankSection}>
                <Plus className="w-4 h-4" /> Add another section
              </Button>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={committing || savingLocal}
                  onClick={() => setPreview(null)}
                >
                  Discard preview
                </Button>
                {mode === 'create' && isManager && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={committing || savingLocal || selectedTaskCount === 0}
                    onClick={handleSaveAsLocalProject}
                  >
                    {savingLocal ? 'Saving Local...' : 'Save as Local Workx Project'}
                  </Button>
                )}
                <Button
                  type="button"
                  disabled={committing || savingLocal || selectedTaskCount === 0}
                  onClick={handleCommit}
                >
                  {committing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving to Colab…</span>
                    </>
                  ) : mode === 'create' ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>
                        Create project ({activeSectionCount} sections · {selectedTaskCount} items)
                      </span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>
                        Add {selectedTaskCount} item{selectedTaskCount === 1 ? '' : 's'} to project
                      </span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      <ZoomSourcePickerModal
        open={zoomPickerOpen}
        title="Import Zoom Canvas, Hub & Meeting Sources into AI Builder"
        confirmLabel="Load into AI Brief"
        initialHubItemIds={zoomHubItemIds}
        initialMeetingIds={zoomMeetingIds}
        onClose={() => setZoomPickerOpen(false)}
        onConfirm={(sel) => void loadZoomSelection(sel)}
      />
    </div>
  )
}
