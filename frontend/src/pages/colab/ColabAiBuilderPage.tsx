import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Layers, Video } from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ColabProjectSummary, ZoomMultiSourceBrief } from '../../types'
import { Button, Card, PageHeader } from '../../components/ui/Primitives'
import { ColabAiBuilder } from './ColabAiBuilder'
import { getColabCapabilities } from './colabUtils'

function parseIdList(raw: string | null): number[] {
  if (!raw) return []
  return [...new Set(raw.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0))]
}

export function ColabAiBuilderPage() {
  const navigate = useNavigate()
  const toast = useToast()
  const [searchParams] = useSearchParams()
  const { colabStatus } = useAuth()
  const caps = getColabCapabilities(colabStatus.scopes, colabStatus.projectSlug)

  const [projects, setProjects] = useState<ColabProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [multiBrief, setMultiBrief] = useState<ZoomMultiSourceBrief | null>(null)

  const initialMode = searchParams.get('mode') === 'edit' ? 'edit' : null
  const initialSlug = searchParams.get('slug') || ''
  const meetingIdParam = searchParams.get('meetingId')
  const meetingIdsParam = searchParams.get('meetingIds')
  const hubItemIdsParam = searchParams.get('hubItemIds')

  const requestedHubIds = useMemo(() => parseIdList(hubItemIdsParam), [hubItemIdsParam])
  const requestedMeetingIds = useMemo(() => {
    const merged = [...parseIdList(meetingIdsParam), ...parseIdList(meetingIdParam)]
    return [...new Set(merged)]
  }, [meetingIdParam, meetingIdsParam])

  useEffect(() => {
    if (!colabStatus.connected) {
      setLoading(false)
      return
    }
    const jobs: Promise<any>[] = [
      api
        .get('/colab/projects')
        .then((res) => setProjects(res.data?.data || []))
        .catch((err: any) => {
          toast.error('Failed to load Colab projects', err?.response?.data?.message || err.message)
        }),
    ]
    if (requestedHubIds.length > 0 || requestedMeetingIds.length > 0) {
      jobs.push(
        api
          .post('/zoom/ai/project-brief', {
            hub_item_ids: requestedHubIds,
            meeting_ids: requestedMeetingIds,
            include_binary_attachment: true,
          })
          .then((res) => setMultiBrief(res.data?.data || null))
          .catch((err: any) => {
            toast.error('Failed to load Zoom project brief', err?.response?.data?.message || err.message)
          })
      )
    } else {
      setMultiBrief(null)
    }
    Promise.all(jobs).finally(() => setLoading(false))
  }, [colabStatus.connected, hubItemIdsParam, meetingIdParam, meetingIdsParam])

  const effectiveSlug = initialSlug || multiBrief?.linked_colab_project_slug || ''
  const effectiveMode = initialMode || (!caps.canCreateProject ? 'edit' : null)

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Project & Milestone Builder"
        subtitle="Turn proposals, Zoom Canvas docs, Hub files, notes, recordings & meeting transcripts into structured Colab project milestones and checklists"
        actions={
          <>
            {multiBrief && multiBrief.hub_item_ids.length > 0 && (
              <Link to="/admin/meets?tab=hub">
                <Button variant="outline" size="sm">
                  <Layers className="w-4 h-4 text-brand" /> Back to Zoom Hub
                </Button>
              </Link>
            )}
            {multiBrief && multiBrief.meeting_ids.length === 1 && multiBrief.hub_item_ids.length === 0 && (
              <Link to={`/admin/meets/${multiBrief.meeting_ids[0]}`}>
                <Button variant="outline" size="sm">
                  <Video className="w-4 h-4 text-brand" /> Back to Meet
                </Button>
              </Link>
            )}
            <Link to="/admin/colab">
              <Button variant="outline" size="sm">
                <ArrowLeft className="w-4 h-4" /> Back to Projects
              </Button>
            </Link>
          </>
        }
      />

      {!colabStatus.connected ? (
        <Card className="p-6 text-sm text-slate-600 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>Connect Hookitup Colab in Settings before using the AI Project Builder.</div>
          <Link to="/admin/settings/colab">
            <Button size="sm">Open Colab Settings</Button>
          </Link>
        </Card>
      ) : !caps.canAdmin ? (
        <Card className="p-6 text-sm text-slate-600 dark:text-slate-300">
          Your Colab API key needs the <code className="font-mono">admin</code> scope to create or import AI-generated project structures.
        </Card>
      ) : loading ? (
        <Card className="p-6 text-sm text-slate-400">Loading Colab projects…</Card>
      ) : (
        <ColabAiBuilder
          lockedMode={effectiveMode}
          lockedProjectSlug={effectiveSlug}
          projectsList={projects}
          initialPromptText={multiBrief?.prompt_text || ''}
          initialBusinessName={multiBrief?.business_name || ''}
          initialContactEmail={multiBrief?.contact_email || ''}
          initialZoomBrief={multiBrief}
          sourceContextBanner={
            multiBrief && multiBrief.sources.length > 0 ? (
              <Card className="p-4 border-brand/30 bg-brand-soft/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs">
                  <Layers className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      Pre-populated from {multiBrief.sources.length} Zoom source
                      {multiBrief.sources.length === 1 ? '' : 's'}
                      {multiBrief.sources.length === 1 ? `: ${multiBrief.sources[0].title}` : ''}
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                      Canvas docs, Hub notes, files, transcripts, and meeting summaries have been compiled below. Creating or updating a project will automatically link all sources back to it.
                    </p>
                  </div>
                </div>
              </Card>
            ) : null
          }
          onCreated={(slug) => {
            navigate(`/admin/colab/workspace/${slug}`)
          }}
          onImportedToExisting={() => {
            if (effectiveSlug) {
              navigate(`/admin/colab/workspace/${effectiveSlug}`)
            } else {
              navigate('/admin/colab')
            }
          }}
        />
      )}
    </div>
  )
}
