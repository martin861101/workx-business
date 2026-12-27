import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { randomHash, sha256Hex } from '../utils/crypto'
import { colabFetchJson, getCompanyColabConfig } from './colab'
import {
  downloadHubItemBinary,
  isGeminiBinaryExtension,
  refreshSingleHubItemContent,
} from './zoomHubSync'
import { computeHubItemSuggestions, computeMeetingSuggestions } from './zoomMatcher'

export type ZoomExtractedItemType =
  | 'action_item'
  | 'decision'
  | 'requirement'
  | 'deliverable'
  | 'scope_change'

export interface ParsedMeetingChatLine {
  id: string
  senderName: string
  timeOffset: string
  text: string
}

/**
 * Parses a WebVTT transcript (Zoom audio_transcript) into readable speaker-attributed text.
 */
export function parseVttTranscript(vtt: string): string {
  const raw = String(vtt || '').replace(/\r\n/g, '\n').trim()
  if (!raw) return ''

  const lines = raw.split('\n')
  const turns: Array<{ speaker: string; text: string }> = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^WEBVTT/i.test(line)) continue
    if (/^NOTE\b/i.test(line)) continue
    if (/^\d+$/.test(line)) continue
    if (/^\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[.,]\d{3}/.test(line)) continue
    if (/^\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}[.,]\d{3}/.test(line)) continue

    const clean = line.replace(/<\/?[^>]+>/g, '').trim()
    if (!clean) continue

    const speakerMatch = clean.match(/^([^:]{1,60}):\s+(.+)$/)
    if (speakerMatch) {
      const speaker = speakerMatch[1].trim()
      const text = speakerMatch[2].trim()
      const prev = turns[turns.length - 1]
      if (prev && prev.speaker === speaker) {
        prev.text = `${prev.text} ${text}`
      } else {
        turns.push({ speaker, text })
      }
    } else {
      const prev = turns[turns.length - 1]
      if (prev) {
        prev.text = `${prev.text} ${clean}`
      } else {
        turns.push({ speaker: '', text: clean })
      }
    }
  }

  return turns
    .map((t) => (t.speaker ? `${t.speaker}: ${t.text}` : t.text))
    .join('\n')
    .trim()
}

/**
 * Parses Zoom cloud recording in-meeting chat .txt files:
 * e.g. "00:12:34\tFrom Alice Smith to Everyone:\n\tHello team"
 * or   "00:12:34 From Alice Smith to Everyone: Hello team"
 */
export function parseMeetingChatTxt(rawText: string): ParsedMeetingChatLine[] {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim()
  if (!normalized) return []

  const lines = normalized.split('\n')
  const entries: ParsedMeetingChatLine[] = []
  let current: ParsedMeetingChatLine | null = null

  const headerRegex =
    /^(\d{2}:\d{2}:\d{2})\s+From\s+(.+?)\s+(?:to\s+.+?):\s*(.*)$/i

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const match = rawLine.trim().match(headerRegex)
    if (match) {
      if (current && current.text.trim()) {
        entries.push(current)
      }
      const timeOffset = match[1]
      const senderName = match[2].trim()
      const rest = (match[3] || '').trim()
      current = {
        id: sha256Hex(`${i}:${timeOffset}:${senderName}:${rest}`).slice(0, 32),
        senderName,
        timeOffset,
        text: rest,
      }
    } else if (current) {
      const trimmed = rawLine.trim()
      if (trimmed) {
        current.text = current.text ? `${current.text}\n${trimmed}` : trimmed
      }
    }
  }

  if (current && current.text.trim()) {
    entries.push(current)
  }

  return entries
}

function makeActionDedupeHash(meetingId: number, itemType: string, title: string): string {
  return sha256Hex(
    `${meetingId}:${itemType.toLowerCase()}:${title.trim().toLowerCase().replace(/\s+/g, ' ')}`
  )
}

function classifySectionItemType(group: string, sectionName: string): ZoomExtractedItemType {
  const hay = `${group} ${sectionName}`.toLowerCase()
  if (hay.includes('scope') || hay.includes('change request') || hay.includes('revision')) {
    return 'scope_change'
  }
  if (hay.includes('decision') || hay.includes('agreed') || hay.includes('resolution')) {
    return 'decision'
  }
  if (hay.includes('requirement') || hay.includes('spec') || hay.includes('criteria')) {
    return 'requirement'
  }
  if (hay.includes('deliverable') || hay.includes('milestone') || hay.includes('output')) {
    return 'deliverable'
  }
  return 'action_item'
}

function extractAssigneeHint(detail: string): string | null {
  const m = String(detail || '').match(/(?:owner|assignee|assigned to|responsible)\s*:\s*([^.;,\n]{2,60})/i)
  return m ? m[1].trim() : null
}

function extractDueHint(detail: string): string | null {
  const m = String(detail || '').match(/(?:due|deadline|target|by)\s*:\s*([^.;,\n]{2,40})/i)
  return m ? m[1].trim() : null
}

export async function seedZoomNextStepsAsActionItems(
  companyId: number,
  meetingId: number,
  nextSteps: string[]
): Promise<number> {
  let added = 0
  for (const rawStep of nextSteps) {
    const clean = String(rawStep || '').trim()
    if (!clean) continue
    const title = clean.slice(0, 290)
    const dedupeHash = makeActionDedupeHash(meetingId, 'action_item', title)
    const res = await pool.query(
      `INSERT INTO zoom_action_items (
         company_id, meeting_id, item_type, source, title, detail, priority,
         approval_status, dedupe_hash, created_at, updated_at
       ) VALUES ($1, $2, 'action_item', 'zoom_next_steps', $3, $4, 'medium', 'pending', $5, NOW(), NOW())
       ON CONFLICT (meeting_id, dedupe_hash) DO NOTHING`,
      [companyId, meetingId, title, clean.length > 290 ? clean : null, dedupeHash]
    )
    if (res.rowCount) added++
  }
  return added
}

/**
 * Compiles a structured prompt brief for a meeting so the existing Colab AI Project Builder
 * (`/admin/colab/ai?meetingId=...`) can turn meeting transcripts & summaries into a full Colab project.
 */
export async function buildMeetingProjectBrief(companyId: number, meetingId: number) {
  const meeting = await queryOne<any>(
    `SELECT m.*,
            c.name AS customer_name, c.email AS customer_email, c.company_name AS customer_company_name
     FROM zoom_meetings m
     LEFT JOIN customers c ON c.id = m.customer_id AND c.company_id = m.company_id
     WHERE m.id = $1 AND m.company_id = $2`,
    [meetingId, companyId]
  )
  if (!meeting) return null

  const itemsRes = await pool.query<any>(
    `SELECT item_type, title, detail, assignee_name, due_hint, approval_status
     FROM zoom_action_items
     WHERE company_id = $1 AND meeting_id = $2 AND approval_status <> 'rejected'
     ORDER BY id ASC`,
    [companyId, meetingId]
  )

  const participants: any[] = Array.isArray(meeting.participants_json) ? meeting.participants_json : []
  const summaryDetails: any[] = Array.isArray(meeting.ai_summary_details_json)
    ? meeting.ai_summary_details_json
    : []
  const zoomNextSteps: string[] = Array.isArray(meeting.zoom_next_steps_json)
    ? meeting.zoom_next_steps_json
    : []

  const blocks: string[] = [
    `MEETING SOURCE: ${meeting.topic || 'Zoom Meeting'}`,
    meeting.start_time ? `Date: ${new Date(meeting.start_time).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '',
    meeting.customer_name ? `Client: ${meeting.customer_name}${meeting.customer_company_name ? ` (${meeting.customer_company_name})` : ''}` : '',
    participants.length > 0
      ? `Participants: ${participants
          .map((p) => [p.name, p.email ? `<${p.email}>` : ''].filter(Boolean).join(' '))
          .filter(Boolean)
          .slice(0, 20)
          .join(', ')}`
      : '',
  ].filter(Boolean)

  if (meeting.ai_summary_overview) {
    blocks.push(`\nZOOM AI SUMMARY OVERVIEW:\n${meeting.ai_summary_overview}`)
  }

  if (summaryDetails.length > 0) {
    const formattedDetails = summaryDetails
      .map((d) => `- ${d.label || d.title || 'Topic'}: ${d.summary || d.detail || ''}`)
      .join('\n')
    blocks.push(`\nKEY DISCUSSION POINTS:\n${formattedDetails}`)
  }

  if (meeting.ai_notes) {
    blocks.push(`\nMEETING NOTES:\n${meeting.ai_notes}`)
  }

  if (itemsRes.rows.length > 0) {
    const grouped: Record<string, string[]> = {}
    for (const row of itemsRes.rows) {
      const key = String(row.item_type || 'action_item').replace(/_/g, ' ').toUpperCase()
      grouped[key] = grouped[key] || []
      const suffix = [row.detail, row.assignee_name ? `Owner: ${row.assignee_name}` : '', row.due_hint ? `Due: ${row.due_hint}` : '']
        .filter(Boolean)
        .join(' | ')
      grouped[key].push(`- ${row.title}${suffix ? ` — ${suffix}` : ''}`)
    }
    for (const [label, lines] of Object.entries(grouped)) {
      blocks.push(`\nEXTRACTED ${label}S:\n${lines.join('\n')}`)
    }
  } else if (zoomNextSteps.length > 0) {
    blocks.push(`\nZOOM NEXT STEPS:\n${zoomNextSteps.map((s) => `- ${s}`).join('\n')}`)
  }

  if (meeting.transcript_text) {
    const excerpt = String(meeting.transcript_text).trim().slice(0, 45000)
    blocks.push(`\nMEETING TRANSCRIPT:\n${excerpt}`)
  }

  const suggestedCustomer =
    Array.isArray(meeting.suggested_links_json?.customers) && meeting.suggested_links_json.customers[0]
      ? meeting.suggested_links_json.customers[0]
      : null

  return {
    meeting_id: Number(meeting.id),
    topic: meeting.topic,
    start_time: meeting.start_time,
    customer_id: meeting.customer_id ? Number(meeting.customer_id) : null,
    business_name:
      meeting.customer_company_name ||
      meeting.customer_name ||
      suggestedCustomer?.company_name ||
      suggestedCustomer?.name ||
      '',
    contact_email: meeting.customer_email || suggestedCustomer?.email || '',
    linked_colab_project_slug: meeting.colab_project_slug || null,
    linked_colab_project_name: meeting.colab_project_name || null,
    prompt_text: blocks.join('\n').trim(),
    has_transcript: Boolean(meeting.has_transcript && meeting.transcript_text),
    has_ai_summary: Boolean(meeting.has_ai_summary && meeting.ai_summary_overview),
  }
}

/**
 * Automated Post-Meeting AI Extraction — reuses the existing Colab AI (Gemini) integration
 * (`POST /api/v1/ai/generate` on Hookitup Colab) without duplicating AI providers or keys.
 */
export async function analyzeMeetingWithExistingAi(
  companyId: number,
  meetingId: number
): Promise<{
  status: 'completed' | 'skipped' | 'failed'
  itemsCreated: number
  modelUsed?: string
  error?: string
}> {
  const meeting = await queryOne<any>(
    'SELECT * FROM zoom_meetings WHERE id = $1 AND company_id = $2',
    [meetingId, companyId]
  )
  if (!meeting) {
    return { status: 'failed', itemsCreated: 0, error: 'Meeting not found.' }
  }

  // Always seed Zoom's native next_steps first so they are never lost even without Gemini
  const zoomSteps: string[] = Array.isArray(meeting.zoom_next_steps_json)
    ? meeting.zoom_next_steps_json
    : []
  let itemsCreated = await seedZoomNextStepsAsActionItems(companyId, meetingId, zoomSteps)

  const hasContent = Boolean(
    (meeting.transcript_text && String(meeting.transcript_text).trim().length > 20) ||
      (meeting.ai_summary_overview && String(meeting.ai_summary_overview).trim().length > 10) ||
      (meeting.ai_notes && String(meeting.ai_notes).trim().length > 10) ||
      zoomSteps.length > 0
  )

  if (!hasContent) {
    await pool.query(
      `UPDATE zoom_meetings
       SET ai_analysis_status = 'skipped',
           ai_analysis_error = 'No transcript, AI summary, or meeting notes available yet to analyze.',
           updated_at = NOW()
       WHERE id = $1 AND company_id = $2`,
      [meetingId, companyId]
    )
    await computeMeetingSuggestions(companyId, meetingId)
    return {
      status: 'skipped',
      itemsCreated,
      error: 'No transcript, AI summary, or meeting notes available yet to analyze.',
    }
  }

  const colabCfg = await getCompanyColabConfig(companyId)
  if (!colabCfg) {
    const reason =
      'Connect Hookitup Colab and configure Gemini in Settings → Colab mail and Gemini to enable automated AI extraction.'
    await pool.query(
      `UPDATE zoom_meetings
       SET ai_analysis_status = 'skipped',
           ai_analysis_error = $1,
           updated_at = NOW()
       WHERE id = $2 AND company_id = $3`,
      [reason, meetingId, companyId]
    )
    await computeMeetingSuggestions(companyId, meetingId)
    return { status: 'skipped', itemsCreated, error: reason }
  }

  try {
    const aiStatus = await colabFetchJson<{ configured?: boolean; model?: string }>(
      colabCfg,
      '/ai/status',
      { timeoutMs: 10000 }
    )
    if (!aiStatus?.configured) {
      const reason =
        'Configure Gemini in Settings → Colab mail and Gemini to enable automated AI post-meeting extraction.'
      await pool.query(
        `UPDATE zoom_meetings
         SET ai_analysis_status = 'skipped',
             ai_analysis_error = $1,
             updated_at = NOW()
         WHERE id = $2 AND company_id = $3`,
        [reason, meetingId, companyId]
      )
      await computeMeetingSuggestions(companyId, meetingId)
      return { status: 'skipped', itemsCreated, error: reason }
    }

    await pool.query(
      `UPDATE zoom_meetings
       SET ai_analysis_status = 'pending', ai_analysis_error = NULL, updated_at = NOW()
       WHERE id = $1 AND company_id = $2`,
      [meetingId, companyId]
    )

    const brief = await buildMeetingProjectBrief(companyId, meetingId)
    const isExistingColabProject = Boolean(meeting.colab_project_slug)

    const extractionPrompt = [
      'Analyze the Zoom meeting below and extract structured post-meeting project intelligence.',
      'Organize the output sections into these exact Milestone Workstream group names whenever items exist:',
      '1. group: "Decisions" — key decisions agreed upon during the meeting.',
      '2. group: "Requirements" — client or technical requirements identified.',
      '3. group: "Deliverables" — concrete project deliverables or milestones.',
      '4. group: "Scope Changes" — any additions, scope changes, or timeline adjustments discussed.',
      '5. group: "Action Items" — specific follow-up tasks (include "Owner: <name>." and "Due: <date/timeframe>." inside the detail field when mentioned).',
      'Keep titles crisp, factual, and grounded strictly in the meeting content.',
      '',
      brief?.prompt_text || '',
    ]
      .join('\n')
      .slice(0, 120000)

    const generated = await colabFetchJson<{ ok?: boolean; result?: any }>(
      colabCfg,
      '/ai/generate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: isExistingColabProject ? 'edit' : 'create',
          projectSlug: isExistingColabProject ? meeting.colab_project_slug : '',
          promptText: extractionPrompt,
          document: null,
        }),
        timeoutMs: 90000,
      }
    )

    const result = generated?.result
    if (!result || !Array.isArray(result.sections)) {
      throw new Error('Unexpected response from Colab AI generator.')
    }

    const decisions: Array<{ title: string; detail: string }> = []
    const requirements: Array<{ title: string; detail: string }> = []
    const deliverables: Array<{ title: string; detail: string }> = []
    const scopeChanges: Array<{ title: string; detail: string }> = []
    const actionItems: Array<{ title: string; detail: string; assignee?: string | null; due?: string | null }> = []

    for (const sec of result.sections) {
      const itemType = classifySectionItemType(String(sec.group || ''), String(sec.name || ''))
      const tasks = Array.isArray(sec.tasks) ? sec.tasks : []
      for (const t of tasks) {
        const title = String(t.title || '').trim().slice(0, 290)
        if (!title) continue
        const detail = String(t.detail || '').trim()
        const assignee = extractAssigneeHint(detail)
        const dueHint = extractDueHint(detail)

        if (itemType === 'decision') decisions.push({ title, detail })
        else if (itemType === 'requirement') requirements.push({ title, detail })
        else if (itemType === 'deliverable') deliverables.push({ title, detail })
        else if (itemType === 'scope_change') scopeChanges.push({ title, detail })
        else actionItems.push({ title, detail, assignee, due: dueHint })

        const dedupeHash = makeActionDedupeHash(meetingId, itemType, title)
        const ins = await pool.query(
          `INSERT INTO zoom_action_items (
             company_id, meeting_id, item_type, source, title, detail,
             assignee_name, due_hint, priority, approval_status, dedupe_hash,
             created_at, updated_at
           ) VALUES ($1, $2, $3, 'ai', $4, $5, $6, $7, $8, 'pending', $9, NOW(), NOW())
           ON CONFLICT (meeting_id, dedupe_hash) DO NOTHING`,
          [
            companyId,
            meetingId,
            itemType,
            title,
            detail || null,
            assignee,
            dueHint,
            itemType === 'scope_change' ? 'high' : 'medium',
            dedupeHash,
          ]
        )
        if (ins.rowCount) itemsCreated++
      }
    }

    const analysisPayload = {
      executive_summary: result.intro || meeting.ai_summary_overview || '',
      suggested_project_name: result.projectName || meeting.topic,
      suggested_business_name: result.businessName || '',
      decisions,
      requirements,
      deliverables,
      scope_changes: scopeChanges,
      action_items: actionItems,
      project_plan_preview: result,
    }

    await pool.query(
      `UPDATE zoom_meetings
       SET ai_analysis_status = 'completed',
           ai_analysis_error = NULL,
           ai_analysis_model = $1,
           ai_analyzed_at = NOW(),
           ai_analysis_json = $2::jsonb,
           updated_at = NOW()
       WHERE id = $3 AND company_id = $4`,
      [result.modelUsed || aiStatus.model || 'gemini', JSON.stringify(analysisPayload), meetingId, companyId]
    )

    await computeMeetingSuggestions(companyId, meetingId)
    return {
      status: 'completed',
      itemsCreated,
      modelUsed: result.modelUsed || aiStatus.model || 'gemini',
    }
  } catch (err: any) {
    const msg = String(err?.message || 'AI post-meeting analysis failed.').slice(0, 400)
    await pool.query(
      `UPDATE zoom_meetings
       SET ai_analysis_status = 'failed',
           ai_analysis_error = $1,
           updated_at = NOW()
       WHERE id = $2 AND company_id = $3`,
      [msg, meetingId, companyId]
    )
    await computeMeetingSuggestions(companyId, meetingId).catch(() => {})
    return { status: 'failed', itemsCreated, error: msg }
  }
}

/**
 * Approves an extracted Zoom action item / deliverable / scope change and optionally
 * converts it into a project task in Hookitup Colab or appends to a Local Workx project.
 */
export async function approveZoomActionItem(
  req: AuthRequest,
  companyId: number,
  itemId: number,
  options: {
    convertToTask?: boolean
    targetColabProjectSlug?: string | null
    targetColabSectionId?: number | null
    sectionName?: string | null
    targetProjectId?: number | null
  }
) {
  const item = await queryOne<any>(
    `SELECT ai.*, m.topic AS meeting_topic, m.start_time AS meeting_start_time,
            m.colab_project_slug AS meeting_colab_slug, m.project_id AS meeting_project_id
     FROM zoom_action_items ai
     JOIN zoom_meetings m ON m.id = ai.meeting_id AND m.company_id = ai.company_id
     WHERE ai.id = $1 AND ai.company_id = $2`,
    [itemId, companyId]
  )
  if (!item) return null

  const convertToTask = options.convertToTask !== false
  const colabSlug = (
    options.targetColabProjectSlug !== undefined
      ? options.targetColabProjectSlug
      : item.target_colab_project_slug || item.meeting_colab_slug || ''
  )
    ?.toString()
    .trim()
  const localProjectId =
    options.targetProjectId !== undefined
      ? options.targetProjectId
      : !colabSlug
      ? item.target_project_id || item.meeting_project_id || null
      : null

  let createdColabTaskId: number | null = null
  let finalStatus: 'approved' | 'converted' = 'approved'
  let resolvedColabSlug: string | null = colabSlug || null
  let resolvedSectionId: number | null = options.targetColabSectionId
    ? Number(options.targetColabSectionId)
    : null
  let resolvedLocalProjectId: number | null = localProjectId ? Number(localProjectId) : null

  if (convertToTask && resolvedColabSlug) {
    if (!/^[a-z0-9-]+$/.test(resolvedColabSlug)) {
      throw Object.assign(new Error('Invalid Colab project slug.'), { status: 422 })
    }
    const cfg = await getCompanyColabConfig(companyId)
    if (!cfg) {
      throw Object.assign(new Error('Hookitup Colab integration is not connected for this company.'), {
        status: 412,
      })
    }
    cfg.actorId = req.user!.id

    // Verify Colab project belongs to this company's Colab workspace
    const listData = await colabFetchJson<{ projects?: any[] }>(cfg, '/projects', { timeoutMs: 10000 })
    const targetProject = (listData?.projects || []).find((p) => p.slug === resolvedColabSlug)
    if (!targetProject) {
      throw Object.assign(new Error('Target Colab project not found for this company.'), { status: 404 })
    }

    const detailBody = [
      item.detail || '',
      item.assignee_name ? `Assignee: ${item.assignee_name}` : '',
      item.due_hint ? `Due: ${item.due_hint}` : '',
      `Source: Zoom meeting "${item.meeting_topic || 'Meeting'}"`,
    ]
      .filter(Boolean)
      .join('\n')

    if (resolvedSectionId) {
      const created = await colabFetchJson<any>(
        cfg,
        `/projects/${encodeURIComponent(resolvedColabSlug)}/tasks`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sectionId: resolvedSectionId,
            title: item.title,
            detail: detailBody,
            status: 'open',
          }),
        }
      )
      createdColabTaskId = Number(created?.task?.id || created?.id || 0) || null
    } else {
      const sectionHeading =
        (options.sectionName && options.sectionName.trim()) ||
        (item.item_type === 'scope_change' ? 'Meeting Scope Changes' : 'Meeting Action Items')
      await colabFetchJson<any>(
        cfg,
        `/projects/${encodeURIComponent(resolvedColabSlug)}/batch-import`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            author: req.user?.name || 'workx User',
            role: 'owner',
            sections: [
              {
                group: 'Meetings',
                name: sectionHeading,
                intro: `Approved items from Zoom meeting "${item.meeting_topic || 'Meeting'}"`,
                targetSectionId: 'new',
                tasks: [
                  {
                    title: item.title,
                    detail: detailBody,
                    status: 'open',
                  },
                ],
              },
            ],
          }),
        }
      )
    }

    finalStatus = 'converted'
    resolvedLocalProjectId = null
  } else if (convertToTask && resolvedLocalProjectId) {
    const localProj = await queryOne<any>(
      'SELECT id, scope, deliverables FROM projects WHERE id = $1 AND company_id = $2',
      [resolvedLocalProjectId, companyId]
    )
    if (!localProj) {
      throw Object.assign(new Error('Target local project not found for this company.'), { status: 422 })
    }
    const field = item.item_type === 'scope_change' ? 'scope' : 'deliverables'
    const existingText = String(localProj[field] || '').trim()
    const addition = `- [Zoom: ${item.meeting_topic || 'Meeting'}] ${item.title}${item.detail ? ` — ${item.detail}` : ''}`
    const nextText = existingText ? `${existingText}\n${addition}` : addition
    await pool.query(
      `UPDATE projects SET ${field} = $1, updated_at = NOW() WHERE id = $2 AND company_id = $3`,
      [nextText, resolvedLocalProjectId, companyId]
    )
    finalStatus = 'converted'
    resolvedColabSlug = null
    resolvedSectionId = null
  }

  const updated = await queryOne<any>(
    `UPDATE zoom_action_items
     SET approval_status = $1,
         target_project_id = $2,
         target_colab_project_slug = $3,
         target_colab_section_id = $4,
         created_colab_task_id = COALESCE($5, created_colab_task_id),
         approved_by = $6,
         approved_at = NOW(),
         updated_at = NOW()
     WHERE id = $7 AND company_id = $8
     RETURNING *`,
    [
      finalStatus,
      resolvedLocalProjectId,
      resolvedColabSlug,
      resolvedSectionId,
      createdColabTaskId,
      req.user!.id,
      itemId,
      companyId,
    ]
  )

  return updated
}

// =========================================================================
// Multi-Source Zoom Canvas / Hub / Meeting AI Project Brief & Analysis
// =========================================================================

function hubKindHeading(kind: string, subType?: string | null): string {
  switch (kind) {
    case 'canvas':
      return subType === 'spreadsheet' || subType === 'data_table'
        ? 'ZOOM CANVAS DATA TABLE / SHEET'
        : subType === 'presentation'
        ? 'ZOOM CANVAS PRESENTATION'
        : 'ZOOM CANVAS DOC'
    case 'note':
      return subType === 'meeting_summary' ? 'ZOOM MEETING SUMMARY & NOTES' : 'ZOOM NOTE'
    case 'transcript':
      return 'ZOOM MEETING TRANSCRIPT'
    case 'file':
      return 'ZOOM HUB / TEAM CHAT FILE'
    case 'recording':
      return subType === 'clip' ? 'ZOOM CLIP RECORDING' : 'ZOOM CLOUD RECORDING'
    case 'whiteboard':
      return 'ZOOM WHITEBOARD'
    case 'folder':
      return 'ZOOM HUB FOLDER'
    default:
      return 'ZOOM HUB ITEM'
  }
}

export async function buildMultiSourceProjectBrief(
  companyId: number,
  input: {
    hubItemIds?: number[]
    meetingIds?: number[]
    includeBinaryAttachment?: boolean
  }
): Promise<{
  hub_item_ids: number[]
  meeting_ids: number[]
  sources: Array<{
    source_type: 'hub_item' | 'meeting'
    id: number
    kind: string
    title: string
    has_content: boolean
    has_binary_doc: boolean
    web_url: string | null
  }>
  warnings: string[]
  customer_id: number | null
  business_name: string
  contact_email: string
  linked_colab_project_slug: string | null
  linked_colab_project_name: string | null
  references: [string, string][]
  prompt_text: string
  attachment: {
    hub_item_id: number
    filename: string
    mimeType: string
    sizeBytes: number
    base64: string
  } | null
}> {
  const hubIds = [...new Set((input.hubItemIds || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 25)
  const meetingIds = [...new Set((input.meetingIds || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 15)

  const warnings: string[] = []
  const sources: Array<{
    source_type: 'hub_item' | 'meeting'
    id: number
    kind: string
    title: string
    has_content: boolean
    has_binary_doc: boolean
    web_url: string | null
  }> = []
  const referencesMap = new Map<string, string>()

  const hubRows: any[] = hubIds.length
    ? (
        await pool.query<any>(
          `SELECT h.*,
                  c.name AS customer_name, c.email AS customer_email, c.company_name AS customer_company_name
           FROM zoom_hub_items h
           LEFT JOIN customers c ON c.id = h.customer_id AND c.company_id = h.company_id
           WHERE h.company_id = $1 AND h.id = ANY($2::bigint[])
           ORDER BY COALESCE(h.zoom_modified_at, h.created_at) DESC, h.id ASC`,
          [companyId, hubIds]
        )
      ).rows
    : []

  // Best-effort live content fetch for up to 5 Canvas/Note items missing text
  let liveFetches = 0
  for (let i = 0; i < hubRows.length && liveFetches < 5; i++) {
    const row = hubRows[i]
    if (
      !row.content_text &&
      ['canvas', 'note'].includes(row.item_kind) &&
      row.zoom_external_id &&
      !row.local_storage_path
    ) {
      liveFetches++
      try {
        const refreshed = await refreshSingleHubItemContent(companyId, Number(row.id))
        if (refreshed.item) {
          hubRows[i] = { ...row, ...refreshed.item }
        }
      } catch {
        // Non-fatal
      }
    }
  }

  // Load meeting briefs
  const meetingBriefs: any[] = []
  for (const mId of meetingIds) {
    const mb = await buildMeetingProjectBrief(companyId, mId)
    if (mb) meetingBriefs.push(mb)
  }

  const totalSources = hubRows.length + meetingBriefs.length
  const totalBudget = 90_000
  const perSourceBudget = totalSources > 0 ? Math.max(4000, Math.floor(totalBudget / totalSources)) : totalBudget

  let customerId: number | null = null
  let businessName = ''
  let contactEmail = ''
  let linkedColabSlug: string | null = null
  let linkedColabName: string | null = null

  const blocks: string[] = []
  if (totalSources > 1) {
    blocks.push(
      `MULTI-SOURCE ZOOM PROJECT BRIEF (${totalSources} sources: ${hubRows.length} Hub/Canvas item(s), ${meetingBriefs.length} Meeting(s))`
    )
  }

  let attachment: {
    hub_item_id: number
    filename: string
    mimeType: string
    sizeBytes: number
    base64: string
  } | null = null
  const wantBinary = input.includeBinaryAttachment !== false

  for (const h of hubRows) {
    if (!customerId && h.customer_id) customerId = Number(h.customer_id)
    if (!businessName) {
      const sug = Array.isArray(h.suggested_links_json?.customers) ? h.suggested_links_json.customers[0] : null
      businessName = h.customer_company_name || h.customer_name || sug?.company_name || sug?.name || ''
    }
    if (!contactEmail) {
      const sug = Array.isArray(h.suggested_links_json?.customers) ? h.suggested_links_json.customers[0] : null
      contactEmail = h.customer_email || sug?.email || ''
    }
    if (!linkedColabSlug && h.colab_project_slug) {
      linkedColabSlug = h.colab_project_slug
      linkedColabName = h.colab_project_name || h.colab_project_slug
    }

    if (h.web_url) {
      referencesMap.set(h.web_url, h.title || 'Zoom Hub Item')
    }

    const isBinaryDoc =
      !h.content_text &&
      Boolean(h.local_storage_path || h.download_url) &&
      isGeminiBinaryExtension(h.file_extension || h.title)

    if (wantBinary && !attachment && isBinaryDoc) {
      try {
        const dl = await downloadHubItemBinary(companyId, Number(h.id))
        attachment = {
          hub_item_id: Number(h.id),
          filename: dl.filename,
          mimeType: dl.mimeType,
          sizeBytes: dl.buffer.length,
          base64: dl.buffer.toString('base64'),
        }
      } catch (dlErr: any) {
        warnings.push(
          `Could not attach binary file "${h.title}": ${dlErr?.publicMessage || dlErr?.message || 'download failed'}`
        )
      }
    }

    const heading = hubKindHeading(h.item_kind, h.sub_type)
    const sectionLines: string[] = [
      `=== ${heading}: ${h.title} ===`,
      h.folder_path ? `Location: ${h.folder_path}` : '',
      h.owner_name || h.owner_email ? `Owner: ${[h.owner_name, h.owner_email ? `<${h.owner_email}>` : ''].filter(Boolean).join(' ')}` : '',
      h.zoom_modified_at ? `Updated: ${new Date(h.zoom_modified_at).toISOString().slice(0, 16).replace('T', ' ')} UTC` : '',
      h.web_url ? `Zoom Link: ${h.web_url}` : '',
      h.description ? `Description: ${h.description}` : '',
    ].filter(Boolean)

    const hasContent = Boolean(h.content_text && String(h.content_text).trim())
    if (hasContent) {
      sectionLines.push(`\n${String(h.content_text).trim().slice(0, perSourceBudget)}`)
    } else if (attachment && attachment.hub_item_id === Number(h.id)) {
      sectionLines.push(`\n[Attached as binary document "${attachment.filename}" for direct Gemini parsing.]`)
    } else if (!h.user_notes) {
      warnings.push(
        `"${h.title}" (${h.item_kind}) has no extracted text content — only metadata & link were included.`
      )
    }

    if (h.user_notes && String(h.user_notes).trim()) {
      sectionLines.push(`\nWORKX NOTES:\n${String(h.user_notes).trim()}`)
    }

    blocks.push(sectionLines.join('\n'))
    sources.push({
      source_type: 'hub_item',
      id: Number(h.id),
      kind: h.item_kind,
      title: h.title,
      has_content: hasContent || Boolean(h.user_notes && String(h.user_notes).trim()),
      has_binary_doc: Boolean(attachment && attachment.hub_item_id === Number(h.id)),
      web_url: h.web_url || null,
    })
  }

  for (const mb of meetingBriefs) {
    if (!customerId && mb.customer_id) customerId = Number(mb.customer_id)
    if (!businessName && mb.business_name) businessName = mb.business_name
    if (!contactEmail && mb.contact_email) contactEmail = mb.contact_email
    if (!linkedColabSlug && mb.linked_colab_project_slug) {
      linkedColabSlug = mb.linked_colab_project_slug
      linkedColabName = mb.linked_colab_project_name || mb.linked_colab_project_slug
    }

    const meetingRow = await queryOne<{ recording_share_url: string | null }>(
      'SELECT recording_share_url FROM zoom_meetings WHERE id = $1 AND company_id = $2',
      [mb.meeting_id, companyId]
    )
    if (meetingRow?.recording_share_url) {
      referencesMap.set(meetingRow.recording_share_url, `${mb.topic} (Recording)`)
    }

    blocks.push(
      `=== ZOOM MEETING: ${mb.topic} ===\n${String(mb.prompt_text || '').slice(0, perSourceBudget)}`
    )
    sources.push({
      source_type: 'meeting',
      id: Number(mb.meeting_id),
      kind: 'meeting',
      title: mb.topic,
      has_content: Boolean(mb.has_transcript || mb.has_ai_summary),
      has_binary_doc: false,
      web_url: meetingRow?.recording_share_url || null,
    })
  }

  const references: [string, string][] = [...referencesMap.entries()]
    .slice(0, 12)
    .map(([url, label]) => [label.slice(0, 100), url])

  return {
    hub_item_ids: hubRows.map((h) => Number(h.id)),
    meeting_ids: meetingBriefs.map((m) => Number(m.meeting_id)),
    sources,
    warnings,
    customer_id: customerId,
    business_name: businessName,
    contact_email: contactEmail,
    linked_colab_project_slug: linkedColabSlug,
    linked_colab_project_name: linkedColabName,
    references,
    prompt_text: blocks.join('\n\n').trim().slice(0, 110_000),
    attachment,
  }
}

export async function analyzeHubItemWithExistingAi(
  companyId: number,
  hubItemId: number
): Promise<{
  status: 'completed' | 'skipped' | 'failed'
  modelUsed?: string
  analysis?: any
  error?: string
}> {
  const item = await queryOne<any>(
    'SELECT * FROM zoom_hub_items WHERE id = $1 AND company_id = $2',
    [hubItemId, companyId]
  )
  if (!item) {
    return { status: 'failed', error: 'Zoom Hub item not found.' }
  }

  const brief = await buildMultiSourceProjectBrief(companyId, {
    hubItemIds: [hubItemId],
    includeBinaryAttachment: true,
  })

  const hasAnalyzableData = Boolean(
    brief.attachment ||
      (item.content_text && String(item.content_text).trim().length > 15) ||
      (item.user_notes && String(item.user_notes).trim().length > 10) ||
      (item.description && String(item.description).trim().length > 15)
  )

  if (!hasAnalyzableData) {
    const reason = 'No extractable content, notes, or supported document attached yet to analyze.'
    await pool.query(
      `UPDATE zoom_hub_items
       SET ai_analysis_status = 'skipped', ai_analysis_error = $1, updated_at = NOW()
       WHERE id = $2 AND company_id = $3`,
      [reason, hubItemId, companyId]
    )
    return { status: 'skipped', error: reason }
  }

  const colabCfg = await getCompanyColabConfig(companyId)
  if (!colabCfg) {
    const reason =
      'Connect Hookitup Colab and configure Gemini in Settings → Colab mail and Gemini to enable AI analysis.'
    await pool.query(
      `UPDATE zoom_hub_items
       SET ai_analysis_status = 'skipped', ai_analysis_error = $1, updated_at = NOW()
       WHERE id = $2 AND company_id = $3`,
      [reason, hubItemId, companyId]
    )
    return { status: 'skipped', error: reason }
  }

  try {
    const aiStatus = await colabFetchJson<{ configured?: boolean; model?: string }>(
      colabCfg,
      '/ai/status',
      { timeoutMs: 10000 }
    )
    if (!aiStatus?.configured) {
      const reason =
        'Configure Gemini in Settings → Colab mail and Gemini to enable AI analysis.'
      await pool.query(
        `UPDATE zoom_hub_items
         SET ai_analysis_status = 'skipped', ai_analysis_error = $1, updated_at = NOW()
         WHERE id = $2 AND company_id = $3`,
        [reason, hubItemId, companyId]
      )
      return { status: 'skipped', error: reason }
    }

    await pool.query(
      `UPDATE zoom_hub_items
       SET ai_analysis_status = 'pending', ai_analysis_error = NULL, updated_at = NOW()
       WHERE id = $1 AND company_id = $2`,
      [hubItemId, companyId]
    )

    const extractionPrompt = [
      'Analyze the Zoom Canvas / Hub asset below and extract structured project intelligence.',
      'Organize sections into these exact Milestone Workstream group names whenever items exist:',
      '1. group: "Decisions" — key decisions documented.',
      '2. group: "Requirements" — client, product, or technical requirements.',
      '3. group: "Deliverables" — concrete project deliverables or milestones.',
      '4. group: "Scope Changes" — revisions, additions, or timeline adjustments.',
      '5. group: "Action Items" — specific follow-up tasks (include "Owner: <name>." and "Due: <date>." when mentioned).',
      'Keep titles crisp, factual, and grounded strictly in the source content.',
      '',
      brief.prompt_text,
    ]
      .join('\n')
      .slice(0, 120_000)

    const generated = await colabFetchJson<{ ok?: boolean; result?: any }>(
      colabCfg,
      '/ai/generate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: item.colab_project_slug ? 'edit' : 'create',
          projectSlug: item.colab_project_slug || '',
          promptText: extractionPrompt,
          document: brief.attachment
            ? {
                filename: brief.attachment.filename,
                mimeType: brief.attachment.mimeType,
                base64: brief.attachment.base64,
              }
            : null,
        }),
        timeoutMs: 90000,
      }
    )

    const result = generated?.result
    if (!result || !Array.isArray(result.sections)) {
      throw new Error('Unexpected response from Colab AI generator.')
    }

    const decisions: Array<{ title: string; detail: string }> = []
    const requirements: Array<{ title: string; detail: string }> = []
    const deliverables: Array<{ title: string; detail: string }> = []
    const scopeChanges: Array<{ title: string; detail: string }> = []
    const actionItems: Array<{ title: string; detail: string; assignee?: string | null; due?: string | null }> = []

    for (const sec of result.sections) {
      const itemType = classifySectionItemType(String(sec.group || ''), String(sec.name || ''))
      const tasks = Array.isArray(sec.tasks) ? sec.tasks : []
      for (const t of tasks) {
        const title = String(t.title || '').trim().slice(0, 290)
        if (!title) continue
        const detail = String(t.detail || '').trim()
        if (itemType === 'decision') decisions.push({ title, detail })
        else if (itemType === 'requirement') requirements.push({ title, detail })
        else if (itemType === 'deliverable') deliverables.push({ title, detail })
        else if (itemType === 'scope_change') scopeChanges.push({ title, detail })
        else {
          actionItems.push({
            title,
            detail,
            assignee: extractAssigneeHint(detail),
            due: extractDueHint(detail),
          })
        }
      }
    }

    const analysisPayload = {
      executive_summary: result.intro || item.description || '',
      suggested_project_name: result.projectName || item.title,
      suggested_business_name: result.businessName || '',
      decisions,
      requirements,
      deliverables,
      scope_changes: scopeChanges,
      action_items: actionItems,
      project_plan_preview: result,
    }

    const modelUsed = result.modelUsed || aiStatus.model || 'gemini'
    await pool.query(
      `UPDATE zoom_hub_items
       SET ai_analysis_status = 'completed',
           ai_analysis_error = NULL,
           ai_analysis_model = $1,
           ai_analyzed_at = NOW(),
           ai_analysis_json = $2::jsonb,
           updated_at = NOW()
       WHERE id = $3 AND company_id = $4`,
      [modelUsed, JSON.stringify(analysisPayload), hubItemId, companyId]
    )

    await computeHubItemSuggestions(companyId, hubItemId).catch(() => {})
    return { status: 'completed', modelUsed, analysis: analysisPayload }
  } catch (err: any) {
    const msg = String(err?.message || 'AI analysis failed.').slice(0, 400)
    await pool.query(
      `UPDATE zoom_hub_items
       SET ai_analysis_status = 'failed', ai_analysis_error = $1, updated_at = NOW()
       WHERE id = $2 AND company_id = $3`,
      [msg, hubItemId, companyId]
    )
    return { status: 'failed', error: msg }
  }
}

export async function createLocalProjectFromZoomBrief(
  companyId: number,
  userId: number,
  input: {
    name: string
    customerId?: number | null
    description?: string | null
    scope?: string | null
    deliverables?: string | null
    timeline?: string | null
    terms?: string | null
    status?: string | null
    sections?: Array<{
      group?: string
      name?: string
      intro?: string
      tasks?: Array<{ title?: string; detail?: string; included?: boolean }>
    }>
    hubItemIds?: number[]
    meetingIds?: number[]
  }
) {
  const name = String(input.name || '').trim()
  if (!name) {
    throw Object.assign(new Error('Project name is required.'), { status: 422 })
  }

  let scopeText = input.scope ? String(input.scope).trim() : ''
  let deliverablesText = input.deliverables ? String(input.deliverables).trim() : ''

  if (Array.isArray(input.sections) && input.sections.length > 0) {
    const scopeLines: string[] = []
    const delivLines: string[] = []
    for (const sec of input.sections) {
      const heading = [sec.group, sec.name].filter(Boolean).join(' — ')
      if (heading) scopeLines.push(`• ${heading}${sec.intro ? `: ${sec.intro}` : ''}`)
      const tasks = Array.isArray(sec.tasks) ? sec.tasks : []
      for (const t of tasks) {
        if (t.included === false) continue
        const title = String(t.title || '').trim()
        if (!title) continue
        const detail = String(t.detail || '').trim()
        delivLines.push(`- ${title}${detail ? ` — ${detail}` : ''}`)
      }
    }
    if (!scopeText && scopeLines.length > 0) scopeText = scopeLines.join('\n')
    if (!deliverablesText && delivLines.length > 0) deliverablesText = delivLines.join('\n')
  }

  const description =
    (input.description && String(input.description).trim()) ||
    'Generated from Zoom Canvas, Hub & Meeting sources.'

  const status = ['DRAFT', 'ACTIVE', 'COMPLETED'].includes(String(input.status || '').toUpperCase())
    ? String(input.status).toUpperCase()
    : 'ACTIVE'

  const proj = await queryOne<any>(
    `INSERT INTO projects (
       name, description, scope, deliverables, timeline, terms, status,
       telemetry_enabled, capture_proofs_enabled, unique_hash,
       customer_id, company_id, creator_id, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE,FALSE,$8,$9,$10,$11,NOW(),NOW())
     RETURNING *`,
    [
      name.slice(0, 250),
      description,
      scopeText || null,
      deliverablesText || null,
      input.timeline ? String(input.timeline).trim() : null,
      input.terms ? String(input.terms).trim() : null,
      status,
      randomHash(20),
      input.customerId ?? null,
      companyId,
      userId,
    ]
  )

  const hubIds = [...new Set((input.hubItemIds || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
  const meetingIds = [...new Set((input.meetingIds || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]

  if (proj && hubIds.length > 0) {
    await pool.query(
      `UPDATE zoom_hub_items
       SET project_id = $1,
           customer_id = COALESCE($2, customer_id),
           updated_at = NOW()
       WHERE company_id = $3 AND id = ANY($4::bigint[])`,
      [proj.id, input.customerId ?? null, companyId, hubIds]
    )
  }

  if (proj && meetingIds.length > 0) {
    await pool.query(
      `UPDATE zoom_meetings
       SET project_id = $1,
           customer_id = COALESCE($2, customer_id),
           updated_at = NOW()
       WHERE company_id = $3 AND id = ANY($4::bigint[])`,
      [proj.id, input.customerId ?? null, companyId, meetingIds]
    )
  }

  return proj
}
