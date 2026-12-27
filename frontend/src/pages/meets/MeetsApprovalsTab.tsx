import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, FolderKanban, Sparkles, X } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ZoomActionItem } from '../../types'
import { Button, Card, StatusBadge } from '../../components/ui/Primitives'
import { LinkedProjectValue, ProjectLinkSelect } from '../../components/ProjectLinkSelect'

export function MeetsApprovalsTab({
  onSelectMeeting,
  onChanged,
}: {
  onSelectMeeting: (meetingId: number) => void
  onChanged: () => void
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const { colabStatus } = useAuth()

  const [items, setItems] = useState<ZoomActionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<'pending' | 'converted' | 'approved' | 'all'>('pending')
  const [typeFilter, setTypeFilter] = useState('all')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [overrideTarget, setOverrideTarget] = useState<LinkedProjectValue>({
    project_id: null,
    colab_project_slug: null,
    colab_project_name: null,
  })

  const loadApprovals = async () => {
    setLoading(true)
    try {
      const res = await api.get('/zoom/approvals', {
        params: {
          status: statusFilter,
          item_type: typeFilter,
        },
      })
      setItems(res.data.data || [])
    } catch (err: any) {
      toast.error('Failed to load approvals', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadApprovals()
  }, [statusFilter, typeFilter])

  const handleApprove = async (item: ZoomActionItem) => {
    setBusyId(item.id)
    try {
      const colabSlug = overrideTarget.colab_project_slug || item.meeting_colab_project_slug || null
      const localProjectId =
        !colabSlug ? overrideTarget.project_id || item.meeting_project_id || null : null
      const convert = Boolean(colabSlug || localProjectId)

      await api.post(`/zoom/action-items/${item.id}/approve`, {
        convert_to_task: convert,
        target_colab_project_slug: colabSlug,
        target_project_id: localProjectId,
      })
      toast.success(convert ? 'Approved & converted to project task' : 'Item approved')
      await loadApprovals()
      onChanged()
    } catch (err: any) {
      toast.error('Approval failed', err?.response?.data?.message || err.message)
    } finally {
      setBusyId(null)
    }
  }

  const handleReject = async (itemId: number) => {
    setBusyId(itemId)
    try {
      await api.post(`/zoom/action-items/${itemId}/reject`)
      toast.success('Item dismissed')
      await loadApprovals()
      onChanged()
    } catch (err: any) {
      toast.error('Dismiss failed', err?.response?.data?.message || err.message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'pending', label: 'Pending Review' },
                { id: 'converted', label: 'Converted to Tasks' },
                { id: 'approved', label: 'Approved' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-brand text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
            >
              <option value="all">All Types</option>
              <option value="action_item">Action Items</option>
              <option value="scope_change">Scope Changes</option>
              <option value="deliverable">Deliverables</option>
              <option value="requirement">Requirements</option>
              <option value="decision">Decisions</option>
            </select>
          </div>
        </div>

        <div className="max-w-md pt-2 border-t border-slate-100 dark:border-slate-800">
          <ProjectLinkSelect
            label="Default Target Project (overrides meeting link when approving)"
            value={overrideTarget}
            onChange={setOverrideTarget}
          />
        </div>
      </Card>

      {loading && items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-400">
          Loading post-meeting approvals...
        </Card>
      ) : items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-400">
          No extracted meeting items awaiting review.
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const effectiveTargetName =
              overrideTarget.colab_project_name ||
              item.meeting_colab_project_name ||
              (overrideTarget.project_id ? `Local Project #${overrideTarget.project_id}` : null) ||
              (item.meeting_project_id ? `Local Project #${item.meeting_project_id}` : null)
            return (
              <Card
                key={item.id}
                className="p-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold uppercase bg-brand-soft text-brand-soft">
                      {item.item_type.replace(/_/g, ' ')}
                    </span>
                    <StatusBadge status={item.approval_status} />
                    <button
                      type="button"
                      onClick={() => onSelectMeeting(item.meeting_id)}
                      className="font-semibold text-brand hover:underline cursor-pointer truncate max-w-xs"
                    >
                      {item.meeting_topic || `Meeting #${item.meeting_id}`}
                    </button>
                    {item.customer_name && (
                      <span className="text-slate-500">· {item.customer_name}</span>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {item.title}
                  </div>
                  {item.detail && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {item.detail}
                    </p>
                  )}
                  {effectiveTargetName && item.approval_status === 'pending' && (
                    <div className="text-[11px] text-slate-500 flex items-center gap-1">
                      <FolderKanban className="w-3.5 h-3.5 text-brand" />
                      Will add to: <strong>{effectiveTargetName}</strong>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {item.approval_status === 'pending' && (
                    <>
                      <Button
                        size="sm"
                        disabled={busyId === item.id}
                        onClick={() => handleApprove(item)}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {effectiveTargetName ? 'Approve → Project Task' : 'Approve'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === item.id}
                        onClick={() => handleReject(item.id)}
                      >
                        <X className="w-4 h-4 text-rose-500" />
                      </Button>
                    </>
                  )}
                  {colabStatus.connected && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/colab/ai?meetingId=${item.meeting_id}`)}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-brand" /> Generate Project
                    </Button>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
