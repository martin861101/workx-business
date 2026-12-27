import React, { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  FolderKanban,
  LayoutGrid,
  Link2,
  List,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ColabClientUser, ColabProjectSummary, Customer } from '../../types'
import { Button, Card, PageHeader, StatusBadge } from '../../components/ui/Primitives'
import { formatMoney } from '../../utils/format'
import { buildColabMediaUrl, getColabCapabilities } from './colabUtils'

export function ColabPage() {
  const { user,currentCompany, defaultCurrency, colabStatus } = useAuth()
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const staff=user?.role==='project'
  const caps = getColabCapabilities(colabStatus.scopes, colabStatus.projectSlug)
  const requestedView = searchParams.get('view')
  const initialView: 'colab' | 'local' | 'clients' =
    !staff && requestedView === 'local'
      ? 'local'
      : !staff && caps.canAdmin && requestedView === 'clients'
        ? 'clients'
        : 'colab'
  const [viewMode, setViewMode] = useState<'colab' | 'local' | 'clients'>(
    colabStatus.connected ? initialView : 'local'
  )

  // Local Cash-Track projects
  const [localProjects, setLocalProjects] = useState<any[]>([])
  const [localLoading, setLocalLoading] = useState(false)

  // Remote Colab projects
  const [colabProjects, setColabProjects] = useState<ColabProjectSummary[]>([])
  const [colabLoading, setColabLoading] = useState(false)
  const [colabError, setColabError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all')
  const [layoutMode, setLayoutMode] = useState<'cards' | 'list'>(() =>
    localStorage.getItem('cashtrack_projects_layout') === 'list' ? 'list' : 'cards'
  )

  // Company-wide Client Access manager
  const [companyClients, setCompanyClients] = useState<ColabClientUser[]>([])
  const [clientsLoading, setClientsLoading] = useState(false)
  const [clientSearch, setClientSearch] = useState('')
  const [clientPortalUrl, setClientPortalUrl] = useState('')
  const [autoLinkingAll, setAutoLinkingAll] = useState(false)
  const [busyClientId, setBusyClientId] = useState<number | null>(null)
  const [workxCustomers, setWorkxCustomers] = useState<Customer[]>([])

  const setProjectsLayout = (mode: 'cards' | 'list') => {
    setLayoutMode(mode)
    localStorage.setItem('cashtrack_projects_layout', mode)
  }

  const loadLocal = () => {
    setLocalLoading(true)
    api
      .get('/projects')
      .then((res) => setLocalProjects(res.data.data || []))
      .catch(() => {})
      .finally(() => setLocalLoading(false))
  }

  const loadColab = () => {
    if (!colabStatus.connected) return
    setColabLoading(true)
    setColabError('')
    api
      .get('/colab/projects')
      .then((res) => setColabProjects(res.data.data || []))
      .catch((err) => {
        setColabError(err?.response?.data?.message || err.message || 'Unable to load Colab projects.')
      })
      .finally(() => setColabLoading(false))
  }

  const loadColabClients = () => {
    if (!colabStatus.connected || !caps.canAdmin || staff) return
    setClientsLoading(true)
    api
      .get('/colab/clients')
      .then((res) => {
        setCompanyClients(res.data?.clients || [])
        setClientPortalUrl(res.data?.portalUrl || colabStatus.webOrigin || '')
      })
      .catch(() => {})
      .finally(() => setClientsLoading(false))
  }

  useEffect(() => {
    if (!staff) {
      loadLocal()
      api
        .get('/customers?limit=200')
        .then((res) => setWorkxCustomers(res.data?.data || []))
        .catch(() => {})
    }
  }, [currentCompany?.id])

  useEffect(() => {
    if (colabStatus.connected) {
      const rv = searchParams.get('view')
      setViewMode(
        !staff && rv === 'local'
          ? 'local'
          : !staff && caps.canAdmin && rv === 'clients'
            ? 'clients'
            : 'colab'
      )
      loadColab()
      loadColabClients()
    } else {
      setViewMode('local')
      setColabProjects([])
      setCompanyClients([])
    }
  }, [colabStatus.connected, currentCompany?.id])

  const handleAutoLinkAllClients = async () => {
    setAutoLinkingAll(true)
    try {
      const res = await api.post('/colab/clients/auto-link', { notifyClients: false })
      const count = res.data?.linksCreated || 0
      if (count > 0) {
        toast.success(`Auto-linked ${count} client-to-project assignment${count === 1 ? '' : 's'}!`)
      } else {
        toast.success('All matching clients are already linked to their projects.')
      }
      loadColab()
      loadColabClients()
    } catch (err: any) {
      toast.error('Auto-link failed', err?.response?.data?.message || err.message)
    } finally {
      setAutoLinkingAll(false)
    }
  }

  const handleAssignClientProject = async (clientId: number, projectSlug: string) => {
    if (!projectSlug) return
    setBusyClientId(clientId)
    try {
      await api.post(`/colab/projects/${encodeURIComponent(projectSlug)}/clients/link`, {
        userIds: [clientId],
        autoMatch: false,
        notifyEmail: false,
      })
      toast.success('Client linked to project using their existing login')
      loadColab()
      loadColabClients()
    } catch (err: any) {
      toast.error('Link failed', err?.response?.data?.message || err.message)
    } finally {
      setBusyClientId(null)
    }
  }

  const handleRemoveClientProject = async (clientId: number, projectSlug: string, projectName: string) => {
    setBusyClientId(clientId)
    try {
      await api.delete(`/colab/projects/${encodeURIComponent(projectSlug)}/clients/${clientId}`)
      toast.success(`Removed access to "${projectName}"`)
      loadColab()
      loadColabClients()
    } catch (err: any) {
      toast.error('Unlink failed', err?.response?.data?.message || err.message)
    } finally {
      setBusyClientId(null)
    }
  }

  const handleMapClientCustomer = async (clientId: number, rawCustomerId: string) => {
    setBusyClientId(clientId)
    try {
      const res = await api.patch(`/colab/clients/${clientId}`, {
        workxCustomerId: rawCustomerId ? Number(rawCustomerId) : null,
        autoLinkProjects: Boolean(rawCustomerId),
      })
      const linked = res.data?.newlyLinkedProjects?.length || 0
      toast.success(
        linked > 0
          ? `Customer linked and auto-assigned ${linked} matching project${linked === 1 ? '' : 's'}!`
          : 'Workx customer link updated'
      )
      loadColab()
      loadColabClients()
    } catch (err: any) {
      toast.error('Update failed', err?.response?.data?.message || err.message)
    } finally {
      setBusyClientId(null)
    }
  }

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase()
    if (!q) return companyClients
    return companyClients.filter((c) => {
      const projNames = (c.projects || []).map((p) => p.name).join(' ')
      const hay = `${c.displayName} ${c.username} ${c.email || ''} ${c.workxCustomer?.name || ''} ${projNames}`.toLowerCase()
      return hay.includes(q)
    })
  }, [companyClients, clientSearch])

  const handleDeleteLocal = async (id: number) => {
    if (!confirm('Delete this local project? Linked estimates and invoices will be preserved.')) return
    await api.delete(`/projects/${id}`)
    toast.success('Project deleted')
    loadLocal()
  }

  const filteredColab = useMemo(() => {
    const q = search.trim().toLowerCase()
    return colabProjects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false
      if (q) {
        const hay = `${p.name} ${p.businessName || ''} ${p.slug} ${p.intro || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [colabProjects, search, statusFilter])

  const switchView = (mode: 'colab' | 'local' | 'clients') => {
    setViewMode(mode)
    if (mode === 'local') setSearchParams({ view: 'local' })
    else if (mode === 'clients') {
      setSearchParams({ view: 'clients' })
      loadColabClients()
    } else setSearchParams({})
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        subtitle={
          colabStatus.connected
            ? 'Client workspaces, milestones, files, and linked billing synced with Hookitup Colab'
            : 'Standalone Mode (Only-for-You Setup) — connect Hookitup Colab in Settings to unlock client workspaces'
        }
        actions={!staff&&
          <>
            {colabStatus.connected ? (
              <>
                <Button variant="outline" size="sm" onClick={loadColab} disabled={colabLoading}>
                  <RefreshCw className={`w-4 h-4 ${colabLoading ? 'animate-spin' : ''}`} /> Sync
                </Button>
                <Link to="/admin/settings/colab">
                  <Button variant="outline" size="sm">
                    <Settings className="w-4 h-4" /> API Settings
                  </Button>
                </Link>
                {viewMode === 'colab' && caps.canAdmin && (
                  <Link to="/admin/colab/ai">
                    <Button variant="outline" size="sm">
                      <Sparkles className="w-4 h-4 text-brand" /> AI Project Builder
                    </Button>
                  </Link>
                )}
                {viewMode === 'colab' && caps.canCreateProject && (
                  <Link to="/admin/colab/create">
                    <Button size="sm">
                      <Plus className="w-4 h-4" /> New Colab Project
                    </Button>
                  </Link>
                )}
                {viewMode === 'local' && (
                  <Link to="/admin/colab/local/create">
                    <Button size="sm">
                      <Plus className="w-4 h-4" /> New Local Project
                    </Button>
                  </Link>
                )}
              </>
            ) : (
              <>
                <Link to="/admin/settings/colab">
                  <Button variant="outline" size="sm">
                    <Link2 className="w-4 h-4" /> Connect Hookitup Colab
                  </Button>
                </Link>
                <Link to="/admin/colab/local/create">
                  <Button size="sm">
                    <Plus className="w-4 h-4" /> New Project
                  </Button>
                </Link>
              </>
            )}
          </>
        }
      />

      {/* Standalone Mode Callout */}
      {!colabStatus.connected && (
        <Card className="p-5 bg-gradient-to-r from-slate-50 to-indigo-50/40 dark:from-slate-900 dark:to-indigo-950/20 border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              <FolderKanban className="w-4 h-4 text-brand" /> Standalone Mode · Only-for-You Setup
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              You can manage internal project specs, PDFs, telemetry, and link them to Estimates &amp; Invoices standalone. Connect a Hookitup Colab API key to sync live projects, collaborate with clients via chat/checklists/files, and invite client accounts.
            </p>
          </div>
          <Link to="/admin/settings/colab" className="shrink-0">
            <Button size="sm">
              <Link2 className="w-4 h-4" /> Add Colab API Details
            </Button>
          </Link>
        </Card>
      )}

      {/* Mode Switcher when Connected */}
      {colabStatus.connected && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 gap-1">
            <button
              type="button"
              onClick={() => switchView('colab')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                viewMode === 'colab'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Colab Projects ({colabProjects.length})
            </button>
            {!staff && caps.canAdmin && (
              <button
                type="button"
                onClick={() => switchView('clients')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  viewMode === 'clients'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Client Access ({companyClients.length})
              </button>
            )}
            <button
              type="button"
              hidden={staff}
              onClick={() => switchView('local')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                viewMode === 'local'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Local Projects &amp; Telemetry ({localProjects.length})
            </button>
          </div>

          <div className="inline-flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50/90 text-emerald-700 border border-emerald-200/75 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" /> Colab Connected
            </span>
          </div>
        </div>
      )}

      {/* CONNECTED COLAB PROJECTS VIEW */}
      {colabStatus.connected && viewMode === 'colab' && (
        <div className="space-y-4">
          <Card className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'active', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition-colors cursor-pointer ${
                    statusFilter === st
                      ? 'bg-brand text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-60">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search projects..."
                  className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-slate-50/80 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand focus:border-brand"
                />
              </div>
              <div
                className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 gap-0.5 shrink-0"
                role="group"
                aria-label="Project view layout"
              >
                <button
                  type="button"
                  onClick={() => setProjectsLayout('cards')}
                  aria-pressed={layoutMode === 'cards'}
                  title="Card view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    layoutMode === 'cards'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setProjectsLayout('list')}
                  aria-pressed={layoutMode === 'list'}
                  title="List view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    layoutMode === 'list'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">List</span>
                </button>
              </div>
            </div>
          </Card>

          {colabError && (
            <Card className="p-6 border-rose-200 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-rose-700 dark:text-rose-300">Unable to reach Hookitup Colab</div>
                  <p className="text-xs text-slate-500 mt-0.5">{colabError}</p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={loadColab}>Retry</Button>
                <Link to="/admin/settings/colab"><Button size="sm">Check Settings</Button></Link>
              </div>
            </Card>
          )}

          {!colabError && colabLoading && colabProjects.length === 0 ? (
            <Card className="p-10 text-center text-sm text-slate-400">Syncing projects from Hookitup Colab...</Card>
          ) : !colabError && filteredColab.length === 0 ? (
            <Card className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                {colabProjects.length === 0 ? 'No Colab projects found for this API key.' : 'No projects match your filter.'}
              </div>
              {caps.canCreateProject && colabProjects.length === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Link to="/admin/colab/ai">
                    <Button size="sm" variant="outline">
                      <Sparkles className="w-4 h-4 text-brand" /> Build with AI
                    </Button>
                  </Link>
                  <Link to="/admin/colab/create">
                    <Button size="sm"><Plus className="w-4 h-4" /> Create First Colab Project</Button>
                  </Link>
                </div>
              )}
            </Card>
          ) : layoutMode === 'cards' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredColab.map((p) => {
                const total = p.stats?.totalTasks || 0
                const done = p.stats?.doneTasks || 0
                const active = p.stats?.activeTasks || 0
                const pct = total ? Math.round((done / total) * 100) : 0
                const activePct = total ? Math.round((active / total) * 100) : 0
                const accent = p.accentColor || '#4F46E5'

                return (
                  <Card key={p.slug} className="overflow-hidden flex flex-col justify-between">
                    <div>
                      <div className="h-1.5 w-full" style={{ backgroundColor: accent }} />
                      <div className="p-5 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            {p.proxiedLogoUrl ? (
                              <img
                                src={buildColabMediaUrl(p.proxiedLogoUrl)}
                                alt={p.name}
                                className="w-10 h-10 rounded-xl object-contain bg-slate-50 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <span
                                className="w-10 h-10 rounded-xl text-white font-bold text-xs flex items-center justify-center shrink-0"
                                style={{ backgroundColor: accent }}
                              >
                                {p.name.slice(0, 2).toUpperCase()}
                              </span>
                            )}
                            <div className="min-w-0">
                              <Link
                                to={`/admin/colab/workspace/${p.slug}`}
                                className="font-bold text-base text-slate-900 dark:text-white hover:text-brand truncate block"
                              >
                                {p.name}
                              </Link>
                              <div className="text-xs text-slate-500 truncate">
                                {p.businessName || p.slug}
                              </div>
                            </div>
                          </div>
                          <StatusBadge status={p.status} />
                        </div>

                        {p.intro && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{p.intro}</p>
                        )}

                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-500">Checklist progress</span>
                            <span className="font-bold">{done}/{total} ({pct}%)</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                            <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                            <div className="h-full bg-amber-400" style={{ width: `${Math.min(activePct, 100 - pct)}%` }} />
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-2 text-center text-[11px] pt-1 tabular-nums">
                          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <FileText className="w-3.5 h-3.5 mx-auto text-slate-400 mb-0.5" />
                            <div className="font-bold">{p.stats?.fileCount || 0}</div>
                            <div className="text-slate-400">Files</div>
                          </div>
                          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <MessageSquare className="w-3.5 h-3.5 mx-auto text-slate-400 mb-0.5" />
                            <div className="font-bold">{p.stats?.messageCount || 0}</div>
                            <div className="text-slate-400">Chat</div>
                          </div>
                          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <Users className="w-3.5 h-3.5 mx-auto text-slate-400 mb-0.5" />
                            <div className="font-bold">{p.stats?.clientCount || 0}</div>
                            <div className="text-slate-400">Clients</div>
                          </div>
                          <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <Activity className="w-3.5 h-3.5 mx-auto text-slate-400 mb-0.5" />
                            <div className="font-bold">{p.stats?.screenshotCount || 0}</div>
                            <div className="text-slate-400">Shots</div>
                          </div>
                        </div>

                        {(p.linkedBilling?.invoiceCount || 0) + (p.linkedBilling?.estimateCount || 0) + (p.linkedBilling?.paymentCount || 0) > 0 && (
                          <div className="p-2.5 rounded-xl bg-brand-soft/60 text-xs flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-brand-soft">
                              {p.linkedBilling?.estimateCount || 0} Quote(s) · {p.linkedBilling?.invoiceCount || 0} Invoice(s)
                              {(p.linkedBilling?.paymentCount || 0) > 0 ? ` · ${p.linkedBilling?.paymentCount} Payment(s)` : ''}
                            </span>
                            {(p.linkedBilling?.totalDue || 0) > 0 ? (
                              <span className="font-bold text-rose-600 dark:text-rose-400">
                                Due{' '}
                                {(p.linkedBilling?.dueByCurrency?.filter((b) => b.amount > 0).length
                                  ? p.linkedBilling!.dueByCurrency!
                                      .filter((b) => b.amount > 0)
                                      .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                      .join(' + ')
                                  : formatMoney(p.linkedBilling?.totalDue || 0, defaultCurrency))}
                              </span>
                            ) : (p.linkedBilling?.paidByCurrency?.filter((b) => b.amount > 0).length || 0) > 0 ? (
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                Paid{' '}
                                {p.linkedBilling!.paidByCurrency!
                                  .filter((b) => b.amount > 0)
                                  .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                  .join(' + ')}
                              </span>
                            ) : (p.linkedBilling?.quotedByCurrency?.filter((b) => b.amount > 0).length || 0) > 0 ? (
                              <span className="font-bold text-slate-700 dark:text-slate-200">
                                Quoted{' '}
                                {p.linkedBilling!.quotedByCurrency!
                                  .filter((b) => b.amount > 0)
                                  .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                  .join(' + ')}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-900">
                      <Link to={`/admin/colab/workspace/${p.slug}`} className="flex-1">
                        <Button size="sm" className="w-full">Open Workspace</Button>
                      </Link>
                      {caps.canAdmin && (
                        <Link to={`/admin/colab/manage/${p.slug}`}>
                          <Button size="sm" variant="outline" title="Manage project, sections & clients">
                            <Settings className="w-3.5 h-3.5" /> Manage
                          </Button>
                        </Link>
                      )}
                      {p.portalUrl && (
                        <a href={p.portalUrl} target="_blank" rel="noreferrer" title="Open in Hookitup Colab">
                          <Button size="sm" variant="ghost">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Button>
                        </a>
                      )}
                    </div>
                  </Card>
                )
              })}
            </div>
          ) : (
            <Card className="p-4 sm:p-5">
              <div className="-mx-4 sm:mx-0 overflow-x-auto">
                <table className="w-full text-sm min-w-[740px]">
                  <thead>
                    <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 sm:px-3">Project</th>
                      <th className="py-3 px-3 whitespace-nowrap">Status</th>
                      <th className="py-3 px-3 whitespace-nowrap">Progress</th>
                      <th className="py-3 px-3 whitespace-nowrap">Workspace</th>
                      <th className="py-3 px-3 whitespace-nowrap">Billing</th>
                      <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredColab.map((p) => {
                      const total = p.stats?.totalTasks || 0
                      const done = p.stats?.doneTasks || 0
                      const active = p.stats?.activeTasks || 0
                      const pct = total ? Math.round((done / total) * 100) : 0
                      const activePct = total ? Math.round((active / total) * 100) : 0
                      const accent = p.accentColor || '#4F46E5'
                      const hasBilling =
                        (p.linkedBilling?.invoiceCount || 0) +
                          (p.linkedBilling?.estimateCount || 0) +
                          (p.linkedBilling?.paymentCount || 0) >
                        0

                      return (
                        <tr
                          key={p.slug}
                          className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150"
                        >
                          <td className="py-3.5 px-4 sm:px-3">
                            <div className="flex items-center gap-3 min-w-0">
                              {p.proxiedLogoUrl ? (
                                <img
                                  src={buildColabMediaUrl(p.proxiedLogoUrl)}
                                  alt={p.name}
                                  className="w-9 h-9 rounded-xl object-contain bg-slate-50 dark:bg-slate-800 p-1 border border-slate-200 dark:border-slate-700 shrink-0"
                                />
                              ) : (
                                <span
                                  className="w-9 h-9 rounded-xl text-white font-bold text-xs flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: accent }}
                                >
                                  {p.name.slice(0, 2).toUpperCase()}
                                </span>
                              )}
                              <div className="min-w-0">
                                <Link
                                  to={`/admin/colab/workspace/${p.slug}`}
                                  className="font-semibold text-slate-900 dark:text-white hover:text-brand truncate block max-w-[220px]"
                                >
                                  {p.name}
                                </Link>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                                  {p.businessName || p.slug}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <StatusBadge status={p.status} />
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <div className="w-32 space-y-1.5 tabular-nums">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {done}/{total}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">{pct}%</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                                <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                                <div
                                  className="h-full bg-amber-400"
                                  style={{ width: `${Math.min(activePct, 100 - pct)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <div className="inline-flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              <span className="inline-flex items-center gap-1" title="Files">
                                <FileText className="w-3.5 h-3.5 text-slate-400" />
                                {p.stats?.fileCount || 0}
                              </span>
                              <span className="inline-flex items-center gap-1" title="Chat messages">
                                <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                                {p.stats?.messageCount || 0}
                              </span>
                              <span className="inline-flex items-center gap-1" title="Clients">
                                <Users className="w-3.5 h-3.5 text-slate-400" />
                                {p.stats?.clientCount || 0}
                              </span>
                              <span className="inline-flex items-center gap-1" title="Screenshots">
                                <Activity className="w-3.5 h-3.5 text-slate-400" />
                                {p.stats?.screenshotCount || 0}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap text-xs tabular-nums">
                            {hasBilling ? (
                              <div className="space-y-0.5">
                                <div className="font-medium text-slate-700 dark:text-slate-200">
                                  {p.linkedBilling?.estimateCount || 0} Quote(s) ·{' '}
                                  {p.linkedBilling?.invoiceCount || 0} Inv
                                  {(p.linkedBilling?.paymentCount || 0) > 0
                                    ? ` · ${p.linkedBilling?.paymentCount} Pay`
                                    : ''}
                                </div>
                                {(p.linkedBilling?.totalDue || 0) > 0 ? (
                                  <div className="font-bold text-rose-600 dark:text-rose-400">
                                    Due{' '}
                                    {p.linkedBilling?.dueByCurrency?.filter((b) => b.amount > 0).length
                                      ? p.linkedBilling!.dueByCurrency!
                                          .filter((b) => b.amount > 0)
                                          .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                          .join(' + ')
                                      : formatMoney(p.linkedBilling?.totalDue || 0, defaultCurrency)}
                                  </div>
                                ) : (p.linkedBilling?.paidByCurrency?.filter((b) => b.amount > 0).length || 0) > 0 ? (
                                  <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                    Paid{' '}
                                    {p.linkedBilling!.paidByCurrency!
                                      .filter((b) => b.amount > 0)
                                      .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                      .join(' + ')}
                                  </div>
                                ) : (p.linkedBilling?.quotedByCurrency?.filter((b) => b.amount > 0).length || 0) > 0 ? (
                                  <div className="font-semibold text-slate-600 dark:text-slate-300">
                                    Quoted{' '}
                                    {p.linkedBilling!.quotedByCurrency!
                                      .filter((b) => b.amount > 0)
                                      .map((b) => formatMoney(b.amount, b.currency || defaultCurrency))
                                      .join(' + ')}
                                  </div>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Link to={`/admin/colab/workspace/${p.slug}`}>
                                <Button size="sm">Open</Button>
                              </Link>
                              {caps.canAdmin && (
                                <Link
                                  to={`/admin/colab/manage/${p.slug}`}
                                  title="Manage project, sections & clients"
                                  aria-label={`Manage ${p.name}`}
                                >
                                  <Button size="sm" variant="outline">
                                    <Settings className="w-3.5 h-3.5" />
                                  </Button>
                                </Link>
                              )}
                              {p.portalUrl && (
                                <a
                                  href={p.portalUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Open client portal"
                                  aria-label={`Open client portal for ${p.name}`}
                                >
                                  <Button size="sm" variant="ghost">
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </Button>
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* CLIENT ACCESS MULTI-PROJECT MATRIX VIEW */}
      {!staff && caps.canAdmin && colabStatus.connected && viewMode === 'clients' && (
        <div className="space-y-4">
          <Card className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-brand" />
                Multi-Project Client Access
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Link client logins to one or more projects so they can sign in once with their default sent credentials and select which project to view.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Search clients..."
                  className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-slate-50/80 dark:bg-slate-950 text-xs"
                />
              </div>
              {(clientPortalUrl || colabStatus.webOrigin) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard.writeText(clientPortalUrl || colabStatus.webOrigin)
                    toast.success('Standalone client login URL copied!')
                  }}
                >
                  <Copy className="w-3.5 h-3.5" /> Portal Login URL
                </Button>
              )}
              <Button size="sm" onClick={handleAutoLinkAllClients} disabled={autoLinkingAll}>
                <Sparkles className="w-3.5 h-3.5" />
                {autoLinkingAll ? 'Auto-Linking...' : 'Auto-Link All Matching'}
              </Button>
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="-mx-4 sm:mx-0 overflow-x-auto">
              <table className="w-full text-sm min-w-[780px]">
                <thead>
                  <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 sm:px-3">Client Login</th>
                    <th className="py-3 px-3">Workx Customer</th>
                    <th className="py-3 px-3">Assigned Projects</th>
                    <th className="py-3 px-4 sm:px-3 text-right">Add to Project</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {clientsLoading && companyClients.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-sm text-slate-400">
                        Loading client accounts...
                      </td>
                    </tr>
                  ) : filteredClients.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-sm text-slate-400">
                        {companyClients.length === 0
                          ? 'No client logins created yet. Invite a client inside any project\'s Manage → Clients & Invites tab.'
                          : 'No client accounts match your search.'}
                      </td>
                    </tr>
                  ) : (
                    filteredClients.map((c) => {
                      const assignedSlugs = new Set((c.projects || []).map((p) => p.slug))
                      const availableProjects = colabProjects.filter((p) => !assignedSlugs.has(p.slug))
                      const isBusy = busyClientId === c.id

                      return (
                        <tr key={c.id} className="align-top hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="py-3.5 px-4 sm:px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">{c.displayName}</div>
                            <div className="text-xs text-slate-500">
                              @{c.username}
                              {c.email ? ` · ${c.email}` : ''}
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <select
                              disabled={isBusy}
                              value={c.workxCustomerId ? String(c.workxCustomerId) : ''}
                              onChange={(e) => handleMapClientCustomer(c.id, e.target.value)}
                              className="w-full max-w-[210px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                            >
                              <option value="">— Auto by email —</option>
                              {workxCustomers.map((cust) => (
                                <option key={cust.id} value={String(cust.id)}>
                                  {cust.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="flex flex-wrap gap-1.5">
                              {(c.projects || []).length === 0 ? (
                                <span className="text-xs text-slate-400">No projects linked</span>
                              ) : (
                                (c.projects || []).map((p) => (
                                  <span
                                    key={p.slug}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-800/70 text-xs font-medium text-indigo-700 dark:text-indigo-200"
                                  >
                                    <Link to={`/admin/colab/workspace/${p.slug}`} className="hover:underline">
                                      {p.name}
                                    </Link>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      title={`Remove from ${p.name}`}
                                      onClick={() => handleRemoveClientProject(c.id, p.slug, p.name)}
                                      className="ml-0.5 p-0.5 rounded-full hover:bg-indigo-200/70 dark:hover:bg-indigo-800 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 sm:px-3 text-right">
                            {availableProjects.length > 0 ? (
                              <select
                                disabled={isBusy}
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) handleAssignClientProject(c.id, e.target.value)
                                }}
                                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                              >
                                <option value="">+ Link project...</option>
                                {availableProjects.map((p) => (
                                  <option key={p.slug} value={p.slug}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                                All projects linked
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* LOCAL PROJECTS VIEW (Standalone or Secondary Switcher) */}
      {!staff&&(!colabStatus.connected || viewMode === 'local') && (
        <Card className="p-4 sm:p-5">
          <div className="-mx-4 sm:mx-0 overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="border-y border-slate-100 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-800/35 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 sm:px-3">Project Name</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3 whitespace-nowrap">Status</th>
                  <th className="py-3 px-3 whitespace-nowrap">Telemetry</th>
                  <th className="py-3 px-3 whitespace-nowrap">Spec PDF</th>
                  <th className="py-3 px-4 sm:px-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {localLoading && localProjects.length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">Loading projects...</td></tr>
                ) : localProjects.length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">No local projects yet.</td></tr>
                ) : (
                  localProjects.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/85 dark:hover:bg-slate-800/40 transition-colors duration-150">
                      <td className="py-3.5 px-4 sm:px-3 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                      <td className="py-3.5 px-3 text-slate-500 dark:text-slate-400">{p.customer?.name || '—'}</td>
                      <td className="py-3.5 px-3 whitespace-nowrap"><StatusBadge status={p.status} /></td>
                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        {p.telemetry_enabled ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80 font-semibold">
                            Enabled
                          </span>
                        ) : (
                          <span className="text-slate-400">Off</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-xs text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                        {p.uploaded_pdf_name ? p.uploaded_pdf_name : 'Generated'}
                      </td>
                      <td className="py-3.5 px-4 sm:px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <Link
                            to={`/admin/colab/local/${p.id}/activity`}
                            title="Activity & Telemetry"
                            aria-label={`Activity for ${p.name}`}
                            className="p-2 rounded-lg hover:bg-brand-soft text-brand transition-colors"
                          >
                            <Activity className="w-4 h-4" />
                          </Link>
                          <a
                            href={`/projects/pdf/${p.unique_hash}?company=${localStorage.getItem('cashtrack_company_id')}`}
                            target="_blank"
                            rel="noreferrer"
                            title="View PDF"
                            aria-label={`View PDF for ${p.name}`}
                            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                          >
                            <FileDown className="w-4 h-4" />
                          </a>
                          <Link
                            to={`/admin/colab/local/${p.id}/edit`}
                            title="Edit project"
                            aria-label={`Edit ${p.name}`}
                            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </Link>
                          <button
                            type="button"
                            title="Delete project"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => handleDeleteLocal(p.id)}
                            className="p-2 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
