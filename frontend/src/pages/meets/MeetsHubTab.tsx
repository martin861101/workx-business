import React, { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderKanban,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { Customer, ZoomCapabilityStatus, ZoomHubItem } from '../../types'
import { Button, Card, Modal, Select } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'
import { formatBytes } from '../colab/colabUtils'
import { HUB_KIND_META } from './HubItemDetailModal'
import { ImportHubItemModal } from './ImportHubItemModal'

function renderHighlightedSnippet(snippet: string) {
  const parts = String(snippet || '').split(/(\[\[.*?\]\])/g)
  return parts.map((p, idx) =>
    p.startsWith('[[') && p.endsWith(']]') ? (
      <mark key={idx} className="px-1 rounded bg-brand-soft text-brand-soft font-semibold">
        {p.slice(2, -2)}
      </mark>
    ) : (
      <React.Fragment key={idx}>{p}</React.Fragment>
    )
  )
}

const KIND_TABS = [
  { id: 'all', label: 'All Items' },
  { id: 'canvas', label: 'Canvas Docs' },
  { id: 'note', label: 'Notes & Summaries' },
  { id: 'file', label: 'Files' },
  { id: 'recording', label: 'Recordings & Clips' },
  { id: 'transcript', label: 'Transcripts' },
  { id: 'whiteboard', label: 'Whiteboards' },
  { id: 'folder', label: 'Folders' },
] as const

export function MeetsHubTab({
  connected,
  customers,
  capabilities,
  onSelectHubItem,
  onChanged,
}: {
  connected: boolean
  customers: Customer[]
  capabilities: Record<string, ZoomCapabilityStatus>
  onSelectHubItem: (hubItemId: number) => void
  onChanged: () => void
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()

  const [items, setItems] = useState<ZoomHubItem[]>([])
  const [meta, setMeta] = useState<{
    total: number
    total_all: number
    counts_by_kind: Record<string, number>
    current_page: number
    last_page: number
  }>({ total: 0, total_all: 0, counts_by_kind: {}, current_page: 1, last_page: 1 })
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)

  // Filters
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [filterCustomerId, setFilterCustomerId] = useState('')
  const [onlyUnlinked, setOnlyUnlinked] = useState(false)
  const [onlyHasContent, setOnlyHasContent] = useState(false)
  const [page, setPage] = useState(1)

  // Multi-select + Bulk link + Import modal
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [importOpen, setImportOpen] = useState(false)
  const [bulkLinkOpen, setBulkLinkOpen] = useState(false)
  const [bulkCustomerId, setBulkCustomerId] = useState('')
  const [bulkProject, setBulkProject] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })
  const [linkingBulk, setLinkingBulk] = useState(false)

  const loadItems = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get('/zoom/hub/items', {
        params: {
          kind: kindFilter !== 'all' ? kindFilter : undefined,
          search: search.trim() || undefined,
          customer_id: filterCustomerId || undefined,
          unlinked_only: onlyUnlinked ? '1' : undefined,
          has_content: onlyHasContent ? '1' : undefined,
          page,
          limit: 24,
        },
      })
      setItems(res.data?.data || [])
      setMeta(
        res.data?.meta || {
          total: 0,
          total_all: 0,
          counts_by_kind: {},
          current_page: 1,
          last_page: 1,
        }
      )
    } catch (err: any) {
      toast.error('Failed to load Canvas & Hub items', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }, [kindFilter, search, filterCustomerId, onlyUnlinked, onlyHasContent, page])

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadItems()
    }, 150)
    return () => clearTimeout(timer)
  }, [loadItems])

  const handleSyncHub = async () => {
    setSyncing(true)
    try {
      const res = await api.post('/zoom/sync', { scope: 'hub', immediate: true })
      const warnings: string[] = res.data?.summary?.warnings || []
      toast.success(
        warnings.length > 0 ? 'Canvas & Hub sync finished with scope notices' : 'Canvas & Hub synced'
      )
      await loadItems()
      onChanged()
    } catch (err: any) {
      toast.error('Hub sync failed', err?.response?.data?.message || err.message)
    } finally {
      setSyncing(false)
    }
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleBulkLink = async (e: React.FormEvent) => {
    e.preventDefault()
    if (selectedIds.length === 0) return
    setLinkingBulk(true)
    try {
      await api.post('/zoom/hub/items/link-bulk', {
        item_ids: selectedIds,
        customer_id: bulkCustomerId ? Number(bulkCustomerId) : undefined,
        project_id: bulkProject.project_id ?? undefined,
        colab_project_slug: bulkProject.colab_project_slug ?? undefined,
      })
      toast.success(`Linked ${selectedIds.length} Hub item(s)`)
      setBulkLinkOpen(false)
      setSelectedIds([])
      await loadItems()
      onChanged()
    } catch (err: any) {
      toast.error('Bulk link failed', err?.response?.data?.message || err.message)
    } finally {
      setLinkingBulk(false)
    }
  }

  const handleBuildAiFromSelected = () => {
    if (selectedIds.length === 0) return
    const qs = new URLSearchParams({ hubItemIds: selectedIds.join(',') })
    navigate(`/admin/colab/ai?${qs.toString()}`)
  }

  const missingHubCaps = ['canvas_hub', 'whiteboards', 'clips']
    .map((k) => ({ key: k, cap: capabilities[k] }))
    .filter((entry) => entry.cap && !entry.cap.available)

  return (
    <div className="space-y-4">
      {/* Capability Scope Notice (graceful degradation) */}
      {missingHubCaps.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>Some Zoom Canvas / Hub scopes are not yet enabled on your Zoom OAuth token:</strong>{' '}
              {missingHubCaps.map((m) => m.key.replace(/_/g, ' ')).join(', ')}. Meeting summaries, transcripts, recordings, Team Chat files, and imported notes still work below.
            </div>
          </div>
          <Link to="/admin/settings/zoom" className="shrink-0 font-semibold underline">
            View Required Scopes →
          </Link>
        </div>
      )}

      {/* Filter & Actions Bar */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {KIND_TABS.map((kt) => {
              const cnt =
                kt.id === 'all' ? meta.total_all : Number(meta.counts_by_kind?.[kt.id] || 0)
              const active = kindFilter === kt.id
              return (
                <button
                  key={kt.id}
                  type="button"
                  onClick={() => {
                    setKindFilter(kt.id)
                    setPage(1)
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-brand text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{kt.label}</span>
                  {cnt > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-500'
                      }`}
                    >
                      {cnt}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {connected && (
              <Button size="sm" variant="outline" onClick={handleSyncHub} disabled={syncing}>
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing Hub...' : 'Sync Hub'}
              </Button>
            )}
            <Button size="sm" onClick={() => setImportOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> Import Canvas / Note
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Search Canvas docs, notes, transcripts, files, recordings, or folder paths..."
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 ring-brand"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={filterCustomerId}
              onChange={(e) => {
                setFilterCustomerId(e.target.value)
                setPage(1)
              }}
              className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
            >
              <option value="">All Clients</option>
              {customers.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyHasContent}
                onChange={(e) => {
                  setOnlyHasContent(e.target.checked)
                  setPage(1)
                }}
                className="w-3.5 h-3.5 rounded"
              />
              Text Ready
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyUnlinked}
                onChange={(e) => {
                  setOnlyUnlinked(e.target.checked)
                  setPage(1)
                }}
                className="w-3.5 h-3.5 rounded"
              />
              Unlinked Only
            </label>
          </div>
        </div>
      </Card>

      {/* Multi-Select Floating Action Bar */}
      {selectedIds.length > 0 && (
        <Card className="p-3.5 border-brand/40 bg-brand-soft/45 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <CheckCircle2 className="w-4 h-4 text-brand" />
            <span>
              {selectedIds.length} Canvas / Hub item{selectedIds.length === 1 ? '' : 's'} selected
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setBulkLinkOpen(true)}>
              <Link2 className="w-3.5 h-3.5" /> Link Selected to Project
            </Button>
            {colabStatus.connected && (
              <Button size="sm" onClick={handleBuildAiFromSelected}>
                <Sparkles className="w-3.5 h-3.5" /> Build AI Project from Selected ({selectedIds.length})
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
              <X className="w-3.5 h-3.5" /> Clear
            </Button>
          </div>
        </Card>
      )}

      {/* Items List */}
      {loading && items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-400">
          Loading Zoom Canvas &amp; Hub items...
        </Card>
      ) : items.length === 0 ? (
        <Card className="p-10 text-center space-y-3">
          <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            No Zoom Canvas or Hub items found yet.
          </div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Sync your Zoom Hub to pull Canvas docs, shared folders, Team Chat files, whiteboards, clips, meeting summaries, transcripts, and recordings — or import a Canvas URL, note, or exported file directly.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {connected && (
              <Button size="sm" variant="outline" onClick={handleSyncHub} disabled={syncing}>
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Sync Zoom Hub
              </Button>
            )}
            <Button size="sm" onClick={() => setImportOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> Import Canvas / Note
            </Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {items.map((it) => {
            const kMeta = HUB_KIND_META[it.item_kind] || HUB_KIND_META.file
            const Icon = kMeta.icon
            const checked = selectedIds.includes(it.id)
            return (
              <Card
                key={it.id}
                className={`p-4 hover:border-brand/40 transition-colors ${
                  checked ? 'border-brand/60 bg-brand-soft/15' : ''
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(it.id)}
                      aria-label={`Select ${it.title}`}
                      className="w-4 h-4 mt-1 rounded shrink-0 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${kMeta.badgeClass}`}
                        >
                          <Icon className="w-3 h-3" /> {kMeta.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectHubItem(it.id)}
                          className="text-sm font-bold text-slate-900 dark:text-white hover:text-brand text-left cursor-pointer truncate max-w-xl"
                        >
                          {it.title}
                        </button>
                        {it.has_content && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
                            Text Ready
                          </span>
                        )}
                        {it.synced_to_colab_file_id && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800">
                            In Colab Files
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {it.folder_path && <span>{it.folder_path}</span>}
                        {it.file_extension && (
                          <span className="uppercase font-mono">{it.file_extension}</span>
                        )}
                        {it.file_size > 0 && <span>{formatBytes(it.file_size)}</span>}
                        {it.owner_name && <span>· {it.owner_name}</span>}
                        {it.zoom_modified_at && (
                          <span className="tabular-nums">
                            · {new Date(it.zoom_modified_at).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {it.search_snippet ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {renderHighlightedSnippet(it.search_snippet)}
                        </p>
                      ) : it.content_preview ? (
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {it.content_preview}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {it.customer && (
                          <Link
                            to={`/admin/customers/${it.customer.id}/view`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-brand"
                          >
                            <Building2 className="w-3 h-3 text-brand" /> {it.customer.name}
                          </Link>
                        )}
                        {it.colab_project_slug && (
                          <Link
                            to={`/admin/colab/workspace/${it.colab_project_slug}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-brand-soft text-brand-soft"
                          >
                            <FolderKanban className="w-3 h-3" />{' '}
                            {it.colab_project_name || it.colab_project_slug}
                          </Link>
                        )}
                        {it.project && !it.colab_project_slug && (
                          <Link
                            to={`/admin/colab/local/${it.project.id}/edit`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-brand-soft text-brand-soft"
                          >
                            <FolderKanban className="w-3 h-3" /> {it.project.name}
                          </Link>
                        )}
                        {!it.customer &&
                          !it.colab_project_slug &&
                          !it.project &&
                          ((it.suggested_links_json?.customers?.length || 0) > 0 ||
                            (it.suggested_links_json?.projects?.length || 0) > 0) && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              <Sparkles className="w-3 h-3" /> Client/project match suggested
                            </span>
                          )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-7 lg:pl-0">
                    <Button size="sm" variant="outline" onClick={() => onSelectHubItem(it.id)}>
                      <FileText className="w-3.5 h-3.5" /> Inspect
                    </Button>
                    {colabStatus.connected && it.item_kind !== 'folder' && (
                      <Button
                        size="sm"
                        onClick={() => {
                          const qs = new URLSearchParams({ hubItemIds: String(it.id) })
                          if (it.colab_project_slug) {
                            qs.set('mode', 'edit')
                            qs.set('slug', it.colab_project_slug)
                          }
                          navigate(`/admin/colab/ai?${qs.toString()}`)
                        }}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {it.colab_project_slug ? 'Update Project' : 'AI Project'}
                      </Button>
                    )}
                    {it.web_url && (
                      <a
                        href={it.web_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open in Zoom"
                      >
                        <Button size="sm" variant="ghost">
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Button>
                      </a>
                    )}
                  </div>
                </div>
              </Card>
            )
          })}

          {meta.last_page > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
              <span>
                Page {meta.current_page} of {meta.last_page} ({meta.total} items)
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= meta.last_page}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Import Canvas / Note Modal */}
      <ImportHubItemModal
        open={importOpen}
        customers={customers}
        onClose={() => setImportOpen(false)}
        onImported={(newId) => {
          void loadItems()
          onChanged()
          if (newId) onSelectHubItem(newId)
        }}
      />

      {/* Bulk Link Selected Items Modal */}
      <Modal
        open={bulkLinkOpen}
        onClose={() => setBulkLinkOpen(false)}
        title={`Link ${selectedIds.length} Selected Hub Item(s)`}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleBulkLink} className="space-y-4">
          <Select
            label="Workx Client (optional)"
            value={bulkCustomerId}
            onChange={(e) => setBulkCustomerId(e.target.value)}
          >
            <option value="">Leave unchanged / none</option>
            {customers.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </Select>

          <ProjectLinkSelect
            label="Target Workx / Colab Project"
            customerId={bulkCustomerId || null}
            value={bulkProject}
            onChange={setBulkProject}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setBulkLinkOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                linkingBulk ||
                (!bulkCustomerId && !bulkProject.project_id && !bulkProject.colab_project_slug)
              }
            >
              {linkingBulk ? 'Linking...' : 'Save Links'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
