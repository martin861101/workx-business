import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Mail,
  Pencil,
  Plus,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Unlink,
  UserPlus,
  Users,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ColabClientUser, ColabInvite, ColabSection, Customer } from '../../types'
import { Button, Card, Input, PageHeader, Select, Textarea } from '../../components/ui/Primitives'
import { ColabAiBuilder } from './ColabAiBuilder'
import { formatDateTimeShort, getColabCapabilities } from './colabUtils'

export function ColabManagePage({ isNew = false }: { isNew?: boolean }) {
  const { slug } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()
  const caps = getColabCapabilities(colabStatus.scopes, colabStatus.projectSlug)

  const requestedTab = searchParams.get('tab')
  const [tab, setTab] = useState<'details' | 'checklists' | 'clients' | 'ai'>(() => {
    if (requestedTab === 'ai') return 'ai'
    if (!isNew && (requestedTab === 'checklists' || requestedTab === 'clients')) return requestedTab
    return 'details'
  })
  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)

  // Metadata
  const [name, setName] = useState('')
  const [customSlug, setCustomSlug] = useState('')
  const [workxCustomerId, setWorkxCustomerId] = useState<number | null>(null)
  const [businessName, setBusinessName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [intro, setIntro] = useState('')
  const [accentColor, setAccentColor] = useState('#4F46E5')
  const [status, setStatus] = useState<'active' | 'archived'>('active')
  const [references, setReferences] = useState<[string, string][]>([])
  const [autoLinkOnSave, setAutoLinkOnSave] = useState(true)
  const [selectedCreateClientIds, setSelectedCreateClientIds] = useState<number[]>([])

  // Company-wide customers & Colab clients for auto-linking
  const [workxCustomers, setWorkxCustomers] = useState<Customer[]>([])
  const [companyClients, setCompanyClients] = useState<ColabClientUser[]>([])
  const [portalUrl, setPortalUrl] = useState('')

  // Sections & Tasks
  const [sections, setSections] = useState<any[]>(
    isNew
      ? [
          {
            tempId: 'init-1',
            name: 'Project kickoff',
            group: 'Planning',
            intro: '',
            tasks: [
              {
                tempId: 't-1',
                title: 'Confirm scope and timeline',
                detail: 'Review deliverables and sign off on initial milestones.',
                status: 'open',
              },
            ],
          },
        ]
      : []
  )
  const [newSection, setNewSection] = useState({ name: '', group: 'Delivery', intro: '' })
  const [editingSecId, setEditingSecId] = useState<number | null>(null)
  const [editSecDraft, setEditSecDraft] = useState({ name: '', group: '', intro: '' })
  const [taskDrafts, setTaskDrafts] = useState<Record<string, { title: string; detail: string }>>({})

  // Clients & Invites
  const [clientUsers, setClientUsers] = useState<ColabClientUser[]>([])
  const [invites, setInvites] = useState<ColabInvite[]>([])
  const [recipientEmail, setRecipientEmail] = useState('')
  const [sendEmail, setSendEmail] = useState(true)
  const [resetExistingPassword, setResetExistingPassword] = useState(false)
  const [linkMatchingProjects, setLinkMatchingProjects] = useState(true)
  const [notifyOnLink, setNotifyOnLink] = useState(true)
  const [existingClientSearch, setExistingClientSearch] = useState('')
  const [linkingClientId, setLinkingClientId] = useState<number | 'auto' | null>(null)
  const [unlinkingClientId, setUnlinkingClientId] = useState<number | null>(null)
  const [inviteRows, setInviteRows] = useState([{ username: '', displayName: '' }])
  const [sendingInvite, setSendingInvite] = useState(false)
  const [lastInviteResult, setLastInviteResult] = useState<any>(null)

  const loadDirectory = async () => {
    api
      .get('/customers?limit=200')
      .then((res) => setWorkxCustomers(res.data?.data || []))
      .catch(() => {})
    if (caps.canAdmin) {
      api
        .get('/colab/clients')
        .then((res) => {
          setCompanyClients(res.data?.clients || [])
          if (res.data?.portalUrl) setPortalUrl(res.data.portalUrl)
        })
        .catch(() => {})
    }
  }

  const loadProject = async () => {
    if (isNew || !slug) return
    setLoading(true)
    try {
      const res = await api.get(`/colab/projects/${encodeURIComponent(slug)}`)
      const p = res.data.project
      setName(p.name || '')
      setWorkxCustomerId(p.workxCustomerId ?? null)
      setBusinessName(p.businessName || '')
      setContactEmail(p.contactEmail || '')
      setIntro(p.intro || '')
      setAccentColor(p.accentColor || '#4F46E5')
      setStatus(p.status === 'archived' ? 'archived' : 'active')
      setReferences(Array.isArray(p.references) ? p.references : [])
      setSections(res.data.sections || [])
      if (!recipientEmail && p.contactEmail) setRecipientEmail(p.contactEmail)

      if (caps.canAdmin) {
        api
          .get(`/colab/projects/${encodeURIComponent(slug)}/clients`)
          .then((cRes) => {
            setClientUsers(cRes.data.users || [])
            setInvites(cRes.data.invites || [])
          })
          .catch(() => {})
      }
    } catch (err: any) {
      toast.error('Load failed', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadDirectory()
  }, [caps.canAdmin])

  useEffect(() => {
    if (requestedTab === 'ai') setTab('ai')
    else if (!isNew && (requestedTab === 'details' || requestedTab === 'checklists' || requestedTab === 'clients')) {
      setTab(requestedTab)
    }
  }, [requestedTab, isNew])

  useEffect(() => {
    loadProject()
  }, [slug, isNew, caps.canAdmin])

  const matchingCompanyClients = useMemo(() => {
    const cleanEmail = contactEmail.trim().toLowerCase()
    return companyClients.filter((c) => {
      if (!c.active) return false
      if (workxCustomerId != null && c.workxCustomerId === workxCustomerId) return true
      if (cleanEmail) {
        if ((c.email || '').trim().toLowerCase() === cleanEmail) return true
        if ((c.username || '').trim().toLowerCase() === cleanEmail) return true
      }
      return false
    })
  }, [companyClients, workxCustomerId, contactEmail])

  const assignedClientIdSet = useMemo(() => new Set(clientUsers.map((u) => u.id)), [clientUsers])
  const matchingClientIdSet = useMemo(
    () => new Set(matchingCompanyClients.map((u) => u.id)),
    [matchingCompanyClients]
  )
  const companyUsernameMap = useMemo(
    () => new Map(companyClients.map((c) => [c.username.toLowerCase(), c])),
    [companyClients]
  )

  const unlinkedCompanyClients = useMemo(() => {
    const q = existingClientSearch.trim().toLowerCase()
    return companyClients
      .filter((c) => !assignedClientIdSet.has(c.id))
      .filter((c) => {
        if (!q) return true
        const hay = `${c.displayName} ${c.username} ${c.email || ''} ${c.workxCustomer?.name || ''}`.toLowerCase()
        return hay.includes(q)
      })
      .sort((a, b) => {
        const aMatch = matchingClientIdSet.has(a.id) ? 0 : 1
        const bMatch = matchingClientIdSet.has(b.id) ? 0 : 1
        if (aMatch !== bMatch) return aMatch - bMatch
        return a.displayName.localeCompare(b.displayName)
      })
  }, [companyClients, assignedClientIdSet, matchingClientIdSet, existingClientSearch])

  const handleSelectWorkxCustomer = (rawVal: string) => {
    if (!rawVal) {
      setWorkxCustomerId(null)
      return
    }
    const id = Number(rawVal)
    setWorkxCustomerId(id)
    const cust = workxCustomers.find((c) => c.id === id)
    if (cust) {
      setBusinessName(cust.name || '')
      if (cust.email) {
        setContactEmail(cust.email)
        if (!recipientEmail) setRecipientEmail(cust.email)
      }
    }
  }

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      toast.error('Project name is required')
      return
    }
    setSaving(true)
    try {
      const cleanRefs = references.filter(([l, u]) => l.trim() && u.trim())
      if (isNew) {
        const res = await api.post('/colab/projects', {
          name: name.trim(),
          slug: customSlug.trim() || undefined,
          workxCustomerId,
          businessName: businessName.trim(),
          contactEmail: contactEmail.trim(),
          intro: intro.trim(),
          accentColor,
          references: cleanRefs,
          autoLinkClients: autoLinkOnSave,
          clientUserIds: selectedCreateClientIds,
          sections: sections.map((s) => ({
            name: s.name,
            group: s.group,
            intro: s.intro,
            tasks: (s.tasks || []).map((t: any) => ({
              title: t.title,
              detail: t.detail,
              status: t.status || 'open',
            })),
          })),
        })
        const linkedCount = Array.isArray(res.data?.autoLinkedClients)
          ? res.data.autoLinkedClients.length
          : 0
        toast.success(
          linkedCount > 0
            ? `Colab project created and linked to ${linkedCount} existing client login${linkedCount === 1 ? '' : 's'}!`
            : 'Colab project created!'
        )
        navigate(`/admin/colab/workspace/${res.data.project.slug}`)
      } else {
        const res = await api.patch(`/colab/projects/${encodeURIComponent(slug!)}`, {
          name: name.trim(),
          workxCustomerId,
          businessName: businessName.trim(),
          contactEmail: contactEmail.trim(),
          intro: intro.trim(),
          accentColor,
          status,
          references: cleanRefs,
          autoLinkClients: autoLinkOnSave,
        })
        const linkedCount = Array.isArray(res.data?.autoLinkedClients)
          ? res.data.autoLinkedClients.length
          : 0
        toast.success(
          linkedCount > 0
            ? `Project details saved and auto-linked ${linkedCount} client login${linkedCount === 1 ? '' : 's'}`
            : 'Project details saved'
        )
        loadProject()
        loadDirectory()
      }
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newSection.name.trim()) return
    if (isNew) {
      setSections((prev) => [
        ...prev,
        {
          tempId: `sec-${Date.now()}`,
          name: newSection.name.trim(),
          group: newSection.group.trim() || 'General',
          intro: newSection.intro.trim(),
          tasks: [],
        },
      ])
      setNewSection({ name: '', group: 'Delivery', intro: '' })
      return
    }
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug!)}/sections`, {
        name: newSection.name.trim(),
        group: newSection.group.trim() || 'General',
        intro: newSection.intro.trim(),
      })
      setNewSection({ name: '', group: 'Delivery', intro: '' })
      toast.success('Section added')
      loadProject()
    } catch (err: any) {
      toast.error('Failed to add section', err?.response?.data?.message || err.message)
    }
  }

  const handleSaveSectionEdit = async (secId: number) => {
    try {
      await api.patch(`/colab/projects/${encodeURIComponent(slug!)}/sections/${secId}`, editSecDraft)
      setEditingSecId(null)
      toast.success('Section updated')
      loadProject()
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    }
  }

  const handleDeleteSection = async (sec: any) => {
    if (isNew) {
      setSections((prev) => prev.filter((s) => s.tempId !== sec.tempId))
      return
    }
    if (!confirm(`Delete section "${sec.name}" and all its tasks?`)) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug!)}/sections/${sec.id}`)
      toast.success('Section deleted')
      loadProject()
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const handleAddTask = async (secKey: string, secId?: number) => {
    const draft = taskDrafts[secKey] || { title: '', detail: '' }
    if (!draft.title?.trim()) return
    if (isNew) {
      setSections((prev) =>
        prev.map((s) =>
          s.tempId === secKey
            ? {
                ...s,
                tasks: [
                  ...(s.tasks || []),
                  {
                    tempId: `t-${Date.now()}`,
                    title: draft.title.trim(),
                    detail: (draft.detail || '').trim(),
                    status: 'open',
                  },
                ],
              }
            : s
        )
      )
      setTaskDrafts((prev) => ({ ...prev, [secKey]: { title: '', detail: '' } }))
      return
    }
    try {
      await api.post(`/colab/projects/${encodeURIComponent(slug!)}/tasks`, {
        sectionId: secId,
        title: draft.title.trim(),
        detail: (draft.detail || '').trim(),
        status: 'open',
      })
      setTaskDrafts((prev) => ({ ...prev, [secKey]: { title: '', detail: '' } }))
      toast.success('Task added')
      loadProject()
    } catch (err: any) {
      toast.error('Failed to add task', err?.response?.data?.message || err.message)
    }
  }

  const handleDeleteTask = async (secKey: string, task: any) => {
    if (isNew) {
      setSections((prev) =>
        prev.map((s) =>
          s.tempId === secKey
            ? { ...s, tasks: (s.tasks || []).filter((t: any) => t.tempId !== task.tempId) }
            : s
        )
      )
      return
    }
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug!)}/tasks/${task.id}`)
      toast.success('Task deleted')
      loadProject()
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  const handleLinkExistingClient = async (userId: number) => {
    if (!slug) return
    setLinkingClientId(userId)
    try {
      const res = await api.post(`/colab/projects/${encodeURIComponent(slug)}/clients/link`, {
        userIds: [userId],
        autoMatch: false,
        notifyEmail: notifyOnLink,
        workxCustomerId,
      })
      const notified = res.data?.notifiedEmails?.length || 0
      toast.success(
        notified > 0
          ? 'Client linked using their existing login and notified by email'
          : 'Client linked using their existing login'
      )
      await Promise.all([loadProject(), loadDirectory()])
    } catch (err: any) {
      toast.error('Link failed', err?.response?.data?.message || err.message)
    } finally {
      setLinkingClientId(null)
    }
  }

  const handleAutoLinkProjectClients = async () => {
    if (!slug) return
    setLinkingClientId('auto')
    try {
      const res = await api.post(`/colab/projects/${encodeURIComponent(slug)}/clients/link`, {
        autoMatch: true,
        notifyEmail: notifyOnLink,
        workxCustomerId,
      })
      const added = res.data?.newlyLinked?.length || 0
      if (added > 0) {
        toast.success(`Auto-linked ${added} matching client login${added === 1 ? '' : 's'}!`)
      } else {
        toast.success('All matching client logins are already linked to this project.')
      }
      await Promise.all([loadProject(), loadDirectory()])
    } catch (err: any) {
      toast.error('Auto-link failed', err?.response?.data?.message || err.message)
    } finally {
      setLinkingClientId(null)
    }
  }

  const handleUnlinkClient = async (user: ColabClientUser) => {
    if (!slug) return
    if (
      !confirm(
        `Remove @${user.username} from "${name}"? Their login account and access to other projects will be kept.`
      )
    ) {
      return
    }
    setUnlinkingClientId(user.id)
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug)}/clients/${user.id}`)
      toast.success(`Removed @${user.username} from this project`)
      await Promise.all([loadProject(), loadDirectory()])
    } catch (err: any) {
      toast.error('Unlink failed', err?.response?.data?.message || err.message)
    } finally {
      setUnlinkingClientId(null)
    }
  }

  const handlePrefillInviteFromClient = () => {
    const cust = workxCustomers.find((c) => c.id === workxCustomerId)
    const email = (contactEmail || cust?.email || '').trim()
    const display = (cust?.contact_name || cust?.name || businessName || '').trim()
    if (email) setRecipientEmail(email)
    if (email || display) {
      setInviteRows([
        {
          username: email || display.toLowerCase().replace(/[^a-z0-9._-]+/g, ''),
          displayName: display || email,
        },
      ])
    }
  }

  const handleSendInvites = async (e: React.FormEvent) => {
    e.preventDefault()
    const validUsers = inviteRows
      .map((r) => ({
        username: r.username.trim(),
        displayName: r.displayName.trim() || r.username.trim(),
      }))
      .filter((r) => r.username)

    if (!recipientEmail.trim()) {
      toast.error('Recipient email is required')
      return
    }
    if (validUsers.length === 0) {
      toast.error('Add at least one client username')
      return
    }

    setSendingInvite(true)
    setLastInviteResult(null)
    try {
      const res = await api.post(`/colab/projects/${encodeURIComponent(slug!)}/invites`, {
        recipientEmail: recipientEmail.trim(),
        sendEmail,
        resetExistingPassword,
        linkMatchingProjects,
        workxCustomerId,
        users: validUsers,
      })
      setLastInviteResult(res.data)
      setInviteRows([{ username: '', displayName: '' }])
      if (res.data.linkedExistingOnly) {
        toast.success(
          res.data.emailSent
            ? `Existing login linked and notified at ${res.data.recipientEmail}`
            : 'Existing client login linked to this project (password unchanged)!'
        )
      } else {
        toast.success(
          res.data.emailSent
            ? `Invite emailed to ${res.data.recipientEmail}`
            : 'Client invite link generated!'
        )
      }
      await Promise.all([loadProject(), loadDirectory()])
    } catch (err: any) {
      toast.error('Invite failed', err?.response?.data?.message || err.message)
    } finally {
      setSendingInvite(false)
    }
  }

  const handleDeleteProject = async () => {
    const typed = prompt(`Type "${name}" to permanently delete this Colab project (linked workx invoices/estimates will be preserved):`)
    if (typed !== name) return
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(slug!)}`)
      toast.success('Colab project deleted')
      navigate('/admin/colab')
    } catch (err: any) {
      toast.error('Delete failed', err?.response?.data?.message || err.message)
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-400">Loading Colab project...</div>
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={isNew ? 'New Colab Project' : `Manage: ${name || slug}`}
        subtitle={
          isNew
            ? 'Create a shared client project workspace directly in Hookitup Colab'
            : 'Configure project details, sections/tasks, and client portal invites'
        }
        actions={
          <>
            <Link to={isNew ? '/admin/colab' : `/admin/colab/workspace/${slug}`}>
              <Button variant="outline" size="sm">
                <ArrowLeft className="w-4 h-4" /> {isNew ? 'Back to Projects' : 'Back to Workspace'}
              </Button>
            </Link>
            {!isNew && (
              <Link to={`/admin/colab/workspace/${slug}`}>
                <Button size="sm">
                  <ExternalLink className="w-4 h-4" /> Open Workspace
                </Button>
              </Link>
            )}
          </>
        }
      />

      {isNew && caps.canAdmin && (
        <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 rounded-xl bg-slate-100/95 dark:bg-slate-800/80 gap-1">
          <button
            type="button"
            onClick={() => setTab('details')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab !== 'ai'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Manual Builder
          </button>
          <button
            type="button"
            onClick={() => setTab('ai')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === 'ai'
                ? 'bg-white dark:bg-slate-900 text-brand shadow-xs'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" /> AI Project Builder
          </button>
        </div>
      )}

      {!isNew && (
        <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 rounded-xl bg-slate-100/95 dark:bg-slate-800/80 gap-1">
          {([
            ['details', 'Project Details'],
            ['checklists', `Checklists (${sections.length})`],
            ...(caps.canAdmin ? [['clients', `Clients & Invites (${clientUsers.length})`], ['ai', 'AI Builder']] : []),
          ] as [any, string][]).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === k
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {k === 'ai' && <Sparkles className="w-3.5 h-3.5 text-brand" />}
              {label}
            </button>
          ))}
        </div>
      )}

      {isNew && tab === 'ai' && caps.canAdmin && (
        <ColabAiBuilder lockedMode="create" />
      )}

      {!isNew && tab === 'ai' && caps.canAdmin && (
        <ColabAiBuilder
          lockedMode="edit"
          lockedProjectSlug={slug}
          lockedProjectName={name}
          onImportedToExisting={async () => {
            await loadProject()
            setTab('checklists')
          }}
        />
      )}

      {/* DETAILS TAB */}
      {(isNew ? tab !== 'ai' : tab === 'details') && (
        <form onSubmit={handleSaveDetails} className="space-y-6">
          <Card className="p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input label="Project Name *" required value={name} onChange={(e) => setName(e.target.value)} />
              {isNew ? (
                <Input
                  label="URL Slug (Optional)"
                  placeholder="auto-generated-if-blank"
                  value={customSlug}
                  onChange={(e) => setCustomSlug(e.target.value)}
                />
              ) : (
                <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value as any)}>
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </Select>
              )}
              <Select
                label="Workx Client (Auto-Link Logins)"
                value={workxCustomerId ? String(workxCustomerId) : ''}
                onChange={(e) => handleSelectWorkxCustomer(e.target.value)}
              >
                <option value="">— None / Manual Entry —</option>
                {workxCustomers.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                    {c.email ? ` (${c.email})` : ''}
                  </option>
                ))}
              </Select>
              <Input label="Business / Client Name" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
              <Input label="Contact Email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Accent Color
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-10 w-12 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                  />
                  <input
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <Textarea label="Project Intro / Summary" rows={3} value={intro} onChange={(e) => setIntro(e.target.value)} />

            {caps.canAdmin && (
              <div className="p-4 rounded-xl border border-indigo-200/75 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/20 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <Link2 className="w-4 h-4 text-brand" />
                    Automatic Client Login Linking
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoLinkOnSave}
                      onChange={(e) => setAutoLinkOnSave(e.target.checked)}
                    />
                    Auto-link matching client logins on save
                  </label>
                </div>
                {matchingCompanyClients.length > 0 ? (
                  <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                    <div>
                      Matched {matchingCompanyClients.length} existing Colab client login
                      {matchingCompanyClients.length === 1 ? '' : 's'} — they will immediately access this project using their default sent credentials:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {matchingCompanyClients.map((c) => (
                        <span
                          key={c.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                        >
                          {c.displayName} (@{c.username})
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {contactEmail || workxCustomerId
                      ? 'No existing Colab client login matches this customer/email yet. After saving, send default credentials from the Clients & Invites tab.'
                      : 'Select a Workx Client or enter a Contact Email to automatically link any existing Colab client logins.'}
                  </p>
                )}

                {isNew && companyClients.length > 0 && (
                  <div className="pt-2 border-t border-indigo-200/60 dark:border-indigo-900/50 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Also grant access to existing client logins (optional)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {companyClients
                        .filter((c) => c.active && !matchingClientIdSet.has(c.id))
                        .map((c) => {
                          const checked = selectedCreateClientIds.includes(c.id)
                          return (
                            <label
                              key={c.id}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-brand text-white border-brand'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <input
                                type="checkbox"
                                className="sr-only"
                                checked={checked}
                                onChange={() =>
                                  setSelectedCreateClientIds((prev) =>
                                    prev.includes(c.id)
                                      ? prev.filter((id) => id !== c.id)
                                      : [...prev, c.id]
                                  )
                                }
                              />
                              <span>{c.displayName}</span>
                              <span className="opacity-75">@{c.username}</span>
                            </label>
                          )
                        })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Reference Links</label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setReferences((prev) => [...prev, ['', '']])}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Reference
                </Button>
              </div>
              {references.map(([label, url], idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <div className="sm:col-span-4">
                    <Input
                      placeholder="Label (e.g. Staging)"
                      value={label}
                      onChange={(e) =>
                        setReferences((prev) => prev.map((r, i) => (i === idx ? [e.target.value, r[1]] : r)))
                      }
                    />
                  </div>
                  <div className="sm:col-span-7">
                    <Input
                      placeholder="https://..."
                      type="url"
                      value={url}
                      onChange={(e) =>
                        setReferences((prev) => prev.map((r, i) => (i === idx ? [r[0], e.target.value] : r)))
                      }
                    />
                  </div>
                  <div className="sm:col-span-1 text-right">
                    <button
                      type="button"
                      onClick={() => setReferences((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-3">
              {!isNew && caps.canDeleteProject ? (
                <Button type="button" variant="danger" size="sm" onClick={handleDeleteProject}>
                  <Trash2 className="w-4 h-4" /> Delete Project
                </Button>
              ) : (
                <div />
              )}
              {(isNew || caps.canAdmin) && (
                <Button type="submit" disabled={saving}>
                  <Save className="w-4 h-4" /> {saving ? 'Saving...' : isNew ? 'Create Colab Project' : 'Save Details'}
                </Button>
              )}
            </div>
          </Card>
        </form>
      )}

      {/* CHECKLISTS TAB (also shown inline on New Project) */}
      {(isNew ? tab !== 'ai' : tab === 'checklists') && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-bold">Add Checklist Section</h3>
            <form onSubmit={handleAddSection} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <Input
                  label="Section Name"
                  placeholder="e.g. API Integration"
                  value={newSection.name}
                  onChange={(e) => setNewSection({ ...newSection, name: e.target.value })}
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  label="Workstream Group"
                  placeholder="Delivery"
                  value={newSection.group}
                  onChange={(e) => setNewSection({ ...newSection, group: e.target.value })}
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  label="Intro (optional)"
                  value={newSection.intro}
                  onChange={(e) => setNewSection({ ...newSection, intro: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" size="sm" className="w-full">
                  <Plus className="w-4 h-4" /> Add Section
                </Button>
              </div>
            </form>
          </Card>

          {sections.map((sec: ColabSection | any) => {
            const secKey = sec.tempId || String(sec.id)
            const draft = taskDrafts[secKey] || { title: '', detail: '' }
            return (
              <Card key={secKey} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  {editingSecId === sec.id ? (
                    <div className="flex flex-wrap items-center gap-2 flex-1">
                      <input
                        value={editSecDraft.name}
                        onChange={(e) => setEditSecDraft({ ...editSecDraft, name: e.target.value })}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs"
                      />
                      <input
                        value={editSecDraft.group}
                        onChange={(e) => setEditSecDraft({ ...editSecDraft, group: e.target.value })}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs"
                      />
                      <Button size="sm" onClick={() => handleSaveSectionEdit(sec.id)}><Check className="w-3.5 h-3.5" /></Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingSecId(null)}>Cancel</Button>
                    </div>
                  ) : (
                    <div>
                      <span className="text-[11px] font-bold uppercase text-brand mr-2">{sec.group}</span>
                      <span className="font-bold text-sm">{sec.name}</span>
                      {sec.intro && <div className="text-xs text-slate-400">{sec.intro}</div>}
                    </div>
                  )}

                  <div className="flex items-center gap-1">
                    {!isNew && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSecId(sec.id)
                          setEditSecDraft({ name: sec.name, group: sec.group, intro: sec.intro || '' })
                        }}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(isNew || caps.canAdmin) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSection(sec)}
                        className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  {(sec.tasks || []).map((t: any) => (
                    <div
                      key={t.tempId || t.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{t.title}</div>
                        {t.detail && <div className="text-slate-400 truncate">{t.detail}</div>}
                      </div>
                      {(isNew || caps.canAdmin) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(secKey, t)}
                          className="p-1 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  <input
                    placeholder="New task title..."
                    value={draft.title}
                    onChange={(e) =>
                      setTaskDrafts((prev) => ({ ...prev, [secKey]: { ...draft, title: e.target.value } }))
                    }
                    className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                  <input
                    placeholder="Detail (optional)"
                    value={draft.detail}
                    onChange={(e) =>
                      setTaskDrafts((prev) => ({ ...prev, [secKey]: { ...draft, detail: e.target.value } }))
                    }
                    className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                  <Button type="button" size="sm" variant="outline" onClick={() => handleAddTask(secKey, sec.id)}>
                    <Plus className="w-3.5 h-3.5" /> Add Task
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* CLIENTS & INVITES TAB */}
      {!isNew && tab === 'clients' && caps.canAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 space-y-6">
            {/* LINK EXISTING CLIENT LOGINS */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-brand" />
                  <h3 className="text-sm font-bold">Link Existing Client Logins</h3>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleAutoLinkProjectClients}
                  disabled={linkingClientId !== null}
                >
                  <Sparkles className="w-3.5 h-3.5 text-brand" />
                  {linkingClientId === 'auto' ? 'Auto-linking...' : 'Auto-Link Matching'}
                </Button>
              </div>
              <p className="text-xs text-slate-500">
                Grant existing client accounts immediate access to <strong>{name}</strong> using their default sent credentials — no password reset required.
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={existingClientSearch}
                    onChange={(e) => setExistingClientSearch(e.target.value)}
                    placeholder="Filter existing client logins..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyOnLink}
                    onChange={(e) => setNotifyOnLink(e.target.checked)}
                  />
                  Email notification
                </label>
              </div>

              {unlinkedCompanyClients.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  {companyClients.length === 0
                    ? 'No existing client logins in this company yet. Create one below.'
                    : 'All matching/available company client logins are already linked to this project.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto text-xs">
                  {unlinkedCompanyClients.map((u) => {
                    const isMatch = matchingClientIdSet.has(u.id)
                    return (
                      <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {u.displayName}
                            </span>
                            {isMatch && (
                              <span className="px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-[10px] font-semibold">
                                Auto-match
                              </span>
                            )}
                          </div>
                          <div className="text-slate-400 truncate">
                            @{u.username} · {u.email || 'no email'} · {u.projectCount || 0} project
                            {(u.projectCount || 0) === 1 ? '' : 's'}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={isMatch ? 'primary' : 'outline'}
                          disabled={linkingClientId !== null}
                          onClick={() => handleLinkExistingClient(u.id)}
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          {linkingClientId === u.id ? 'Linking...' : 'Link'}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </Card>

            {/* CREATE / SEND DEFAULT CLIENT CREDENTIALS */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-brand" />
                  <h3 className="text-sm font-bold">Invite New Client / Send Default Login</h3>
                </div>
                {(contactEmail || workxCustomerId) && (
                  <Button type="button" size="sm" variant="ghost" onClick={handlePrefillInviteFromClient}>
                    Pre-fill from Client
                  </Button>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Creates new client login(s) with a 7-day one-time credential link. If a username already exists for this company, their current password is preserved unless you choose to reset it.
              </p>
              <form onSubmit={handleSendInvites} className="space-y-4">
                <Input
                  label="Recipient Email *"
                  type="email"
                  required
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="client@company.com"
                />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Client Accounts</label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setInviteRows((prev) => [...prev, { username: '', displayName: '' }])}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add User
                    </Button>
                  </div>
                  {inviteRows.map((row, idx) => {
                    const existingMatch = row.username.trim()
                      ? companyUsernameMap.get(row.username.trim().toLowerCase())
                      : undefined
                    return (
                      <div key={idx} className="space-y-1">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-5">
                            <Input
                              placeholder="username or email"
                              value={row.username}
                              onChange={(e) =>
                                setInviteRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, username: e.target.value } : r))
                                )
                              }
                            />
                          </div>
                          <div className="sm:col-span-6">
                            <Input
                              placeholder="Display Name"
                              value={row.displayName}
                              onChange={(e) =>
                                setInviteRows((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, displayName: e.target.value } : r))
                                )
                              }
                            />
                          </div>
                          <div className="sm:col-span-1 text-right">
                            {inviteRows.length > 1 && (
                              <button
                                type="button"
                                aria-label="Remove user row"
                                onClick={() => setInviteRows((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                        {existingMatch && (
                          <div className="text-[11px] text-indigo-600 dark:text-indigo-300 px-1">
                            Existing login <strong>@{existingMatch.username}</strong> found —{' '}
                            {resetExistingPassword
                              ? 'password will be reset and a new one-time link generated.'
                              : 'will be linked using their existing password (all current projects kept).'}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={linkMatchingProjects}
                      onChange={(e) => setLinkMatchingProjects(e.target.checked)}
                    />
                    Also auto-link to all other projects matching this client/email
                  </label>
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetExistingPassword}
                      onChange={(e) => setResetExistingPassword(e.target.checked)}
                    />
                    Reset password if username already exists
                  </label>
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendEmail}
                      onChange={(e) => setSendEmail(e.target.checked)}
                    />
                    Email invite / access notification via Colab SMTP
                  </label>
                </div>
                <Button type="submit" disabled={sendingInvite}>
                  <Send className="w-4 h-4" /> {sendingInvite ? 'Processing...' : 'Send / Link Client Access'}
                </Button>
              </form>

              {lastInviteResult && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2 text-xs">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    {lastInviteResult.linkedExistingOnly
                      ? `Existing Login Linked (${lastInviteResult.userCount} user${lastInviteResult.userCount === 1 ? '' : 's'})`
                      : `Invite Link Ready (${lastInviteResult.userCount} user${lastInviteResult.userCount === 1 ? '' : 's'})`}
                  </div>
                  {lastInviteResult.linkedOtherProjects?.length > 0 && (
                    <div className="text-emerald-700 dark:text-emerald-300">
                      Also auto-linked to {lastInviteResult.linkedOtherProjects.length} other matching project
                      {lastInviteResult.linkedOtherProjects.length === 1 ? '' : 's'}:{' '}
                      {lastInviteResult.linkedOtherProjects.map((p: any) => p.name).join(', ')}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={lastInviteResult.inviteUrl || lastInviteResult.portalUrl || portalUrl || ''}
                      className="flex-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(
                          lastInviteResult.inviteUrl || lastInviteResult.portalUrl || portalUrl || ''
                        )
                        toast.success(lastInviteResult.inviteUrl ? 'Invite URL copied!' : 'Portal URL copied!')
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  {lastInviteResult.emailError && (
                    <div className="text-amber-700 dark:text-amber-300">
                      SMTP note: {lastInviteResult.emailError}
                    </div>
                  )}
                </div>
              )}
            </Card>
          </div>

          <div className="lg:col-span-6 space-y-6">
            <Card className="p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-brand" />
                  <h3 className="text-sm font-bold">Assigned Client Accounts ({clientUsers.length})</h3>
                </div>
                {portalUrl && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      navigator.clipboard.writeText(portalUrl)
                      toast.success('Client login portal URL copied!')
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy Portal URL
                  </Button>
                )}
              </div>
              {clientUsers.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No client accounts linked to this project yet. Link an existing client or send an invite on the left.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {clientUsers.map((u) => (
                    <div key={u.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white">{u.displayName}</div>
                          <div className="text-slate-400 truncate">
                            @{u.username} · {u.email || 'no email'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              u.active ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {u.active ? 'Active' : 'Inactive'}
                          </span>
                          {u.collaborator ? (
                            <span className="text-[10px] font-semibold text-slate-500" title="Manage access from Team + in the project workspace">Collaborator</span>
                          ) : <button
                            type="button"
                            title="Unlink client from this project"
                            disabled={unlinkingClientId === u.id}
                            onClick={() => handleUnlinkClient(u)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </button>}
                        </div>
                      </div>
                      {u.projects && u.projects.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            Access ({u.projects.length}):
                          </span>
                          {u.projects.map((p) => (
                            <Link
                              key={p.slug}
                              to={`/admin/colab/workspace/${p.slug}`}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${
                                p.slug === slug
                                  ? 'bg-brand-soft text-brand font-semibold'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-brand'
                              }`}
                            >
                              {p.name}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-6 space-y-3">
              <h3 className="text-sm font-bold">Invite History ({invites.length})</h3>
              {invites.length === 0 ? (
                <p className="text-xs text-slate-400">No invites sent yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {invites.map((inv) => (
                    <div key={inv.id} className="py-2.5 space-y-0.5">
                      <div className="flex justify-between font-semibold">
                        <span>{inv.recipientEmail}</span>
                        <span className="text-slate-400">{inv.viewedAt ? 'Viewed' : 'Unopened'}</span>
                      </div>
                      <div className="text-slate-400">
                        Sent {formatDateTimeShort(inv.createdAt)} · Expires {formatDateTimeShort(inv.expiresAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
