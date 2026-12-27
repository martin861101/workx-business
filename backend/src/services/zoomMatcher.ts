import { pool, queryOne } from '../db/pool'
import { colabFetchJson, getCompanyColabConfig } from './colab'

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.co.za',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'gmx.com',
  'fastmail.com',
])

export interface SuggestedCustomerMatch {
  id: number
  name: string
  email: string | null
  company_name: string | null
  confidence: number
  reasons: string[]
}

export interface SuggestedProjectMatch {
  kind: 'colab' | 'local'
  id?: number | null
  slug?: string | null
  name: string
  business_name?: string | null
  customer_id?: number | null
  confidence: number
  reasons: string[]
}

export interface SuggestedLinksPayload {
  customers: SuggestedCustomerMatch[]
  projects: SuggestedProjectMatch[]
  computed_at: string
}

function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase()
}

function extractCorporateDomain(emailOrUrl: unknown): string {
  const s = String(emailOrUrl || '').trim().toLowerCase()
  if (!s) return ''
  let domain = ''
  if (s.includes('@')) {
    domain = s.split('@').pop() || ''
  } else {
    try {
      const u = new URL(s.startsWith('http') ? s : `https://${s}`)
      domain = u.hostname.toLowerCase()
    } catch {
      return ''
    }
  }
  domain = domain.replace(/^www\./, '').trim()
  if (!domain || !domain.includes('.') || GENERIC_EMAIL_DOMAINS.has(domain)) {
    return ''
  }
  return domain
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
}

function phraseAppears(haystackLower: string, phrase: string | null | undefined): boolean {
  const clean = String(phrase || '').trim().toLowerCase()
  if (clean.length < 3) return false
  return haystackLower.includes(clean)
}

export async function computeMeetingSuggestions(
  companyId: number,
  meetingId: number
): Promise<SuggestedLinksPayload> {
  const meeting = await queryOne<any>(
    `SELECT id, topic, agenda, host_email, participants_json,
            ai_summary_title, ai_summary_overview, ai_notes, transcript_text,
            customer_id, project_id, colab_project_slug
     FROM zoom_meetings
     WHERE id = $1 AND company_id = $2`,
    [meetingId, companyId]
  )
  if (!meeting) {
    return { customers: [], projects: [], computed_at: new Date().toISOString() }
  }

  const [customersRes, linkedContactsRes, localProjectsRes, colabProjects] = await Promise.all([
    pool.query<any>(
      `SELECT id, name, email, contact_name, company_name, website, additional_email_recipients
       FROM customers
       WHERE company_id = $1`,
      [companyId]
    ),
    pool.query<any>(
      `SELECT zoom_contact_id, LOWER(email) AS email, display_name, customer_id
       FROM zoom_contacts
       WHERE company_id = $1 AND customer_id IS NOT NULL`,
      [companyId]
    ),
    pool.query<any>(
      `SELECT id, name, description, customer_id, status
       FROM projects
       WHERE company_id = $1`,
      [companyId]
    ),
    (async () => {
      try {
        const cfg = await getCompanyColabConfig(companyId)
        if (!cfg) return []
        const data = await colabFetchJson<{ projects?: any[] }>(cfg, '/projects', { timeoutMs: 4000 })
        return Array.isArray(data?.projects) ? data.projects : []
      } catch {
        return []
      }
    })(),
  ])

  const participants: any[] = Array.isArray(meeting.participants_json) ? meeting.participants_json : []
  const participantEmails = new Set<string>()
  const participantDomains = new Set<string>()
  const participantNames = new Set<string>()

  for (const p of participants) {
    const em = normalizeEmail(p?.email || p?.user_email)
    if (em) {
      participantEmails.add(em)
      const dom = extractCorporateDomain(em)
      if (dom) participantDomains.add(dom)
    }
    const nm = String(p?.name || '').trim().toLowerCase()
    if (nm.length >= 3) participantNames.add(nm)
  }

  const linkedContactByEmail = new Map<string, { customer_id: number; display_name: string }>()
  for (const c of linkedContactsRes.rows) {
    if (c.email && c.customer_id) {
      linkedContactByEmail.set(c.email, {
        customer_id: Number(c.customer_id),
        display_name: c.display_name || c.email,
      })
    }
  }

  const topicLower = `${meeting.topic || ''} ${meeting.agenda || ''}`.toLowerCase()
  const bodyLower = [
    meeting.ai_summary_title || '',
    meeting.ai_summary_overview || '',
    meeting.ai_notes || '',
    String(meeting.transcript_text || '').slice(0, 12000),
  ]
    .join(' ')
    .toLowerCase()

  const combinedTokens = new Set(tokenize(`${topicLower} ${bodyLower.slice(0, 3000)}`))

  // 1. Score Workx Customers
  const customerMatches: SuggestedCustomerMatch[] = []
  for (const cust of customersRes.rows) {
    let score = 0
    const reasons: string[] = []
    const custEmails = new Set<string>()
    const primaryEmail = normalizeEmail(cust.email)
    if (primaryEmail) custEmails.add(primaryEmail)
    if (Array.isArray(cust.additional_email_recipients)) {
      for (const extra of cust.additional_email_recipients) {
        const ne = normalizeEmail(extra)
        if (ne) custEmails.add(ne)
      }
    }

    // Linked Zoom contact match
    for (const pe of participantEmails) {
      const linked = linkedContactByEmail.get(pe)
      if (linked && linked.customer_id === Number(cust.id)) {
        score += 65
        reasons.push(`Linked Zoom contact (${linked.display_name})`)
        break
      }
    }

    // Exact email match
    for (const pe of participantEmails) {
      if (custEmails.has(pe)) {
        score += 55
        reasons.push(`Participant email matches client (${pe})`)
        break
      }
    }

    // Corporate domain match
    const custDomains = new Set<string>()
    for (const ce of custEmails) {
      const d = extractCorporateDomain(ce)
      if (d) custDomains.add(d)
    }
    const webDom = extractCorporateDomain(cust.website)
    if (webDom) custDomains.add(webDom)

    if (score < 55) {
      for (const pd of participantDomains) {
        if (custDomains.has(pd)) {
          score += 35
          reasons.push(`Participant domain matches @${pd}`)
          break
        }
      }
    }

    // Name / company name mention in topic or summary/transcript
    const namesToCheck = [cust.name, cust.company_name, cust.contact_name].filter(
      (v): v is string => typeof v === 'string' && v.trim().length >= 3
    )
    for (const nm of namesToCheck) {
      if (phraseAppears(topicLower, nm)) {
        score += 28
        reasons.push(`Mentioned in meeting topic ("${nm.trim()}")`)
        break
      }
      if (phraseAppears(bodyLower, nm)) {
        score += 18
        reasons.push(`Mentioned in meeting notes/transcript ("${nm.trim()}")`)
        break
      }
    }

    if (cust.contact_name && participantNames.has(String(cust.contact_name).trim().toLowerCase())) {
      score += 25
      reasons.push(`Participant name matches contact (${cust.contact_name})`)
    }

    if (score >= 18) {
      customerMatches.push({
        id: Number(cust.id),
        name: cust.name,
        email: cust.email || null,
        company_name: cust.company_name || null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  customerMatches.sort((a, b) => b.confidence - a.confidence)
  const topCustomers = customerMatches.slice(0, 3)
  const effectiveCustomerIds = new Set<number>(
    [meeting.customer_id ? Number(meeting.customer_id) : null, ...topCustomers.map((c) => c.id)].filter(
      (id): id is number => Boolean(id)
    )
  )

  // 2. Score Projects (Colab + Local)
  const projectMatches: SuggestedProjectMatch[] = []

  for (const cp of colabProjects) {
    let score = 0
    const reasons: string[] = []
    const cpEmail = normalizeEmail(cp.contactEmail)
    if (cpEmail && participantEmails.has(cpEmail)) {
      score += 50
      reasons.push(`Participant matches Colab contact (${cpEmail})`)
    } else if (cpEmail) {
      const dom = extractCorporateDomain(cpEmail)
      if (dom && participantDomains.has(dom)) {
        score += 28
        reasons.push(`Participant domain matches @${dom}`)
      }
    }

    if (phraseAppears(topicLower, cp.name)) {
      score += 45
      reasons.push(`Project name in topic ("${cp.name}")`)
    } else if (phraseAppears(bodyLower, cp.name)) {
      score += 28
      reasons.push(`Project name in summary/transcript`)
    }

    if (cp.businessName) {
      if (phraseAppears(topicLower, cp.businessName)) {
        score += 30
        reasons.push(`Client "${cp.businessName}" in topic`)
      } else if (phraseAppears(bodyLower, cp.businessName)) {
        score += 18
        reasons.push(`Client "${cp.businessName}" in meeting content`)
      }
      if (
        topCustomers.some(
          (tc) =>
            tc.name.toLowerCase() === String(cp.businessName).toLowerCase() ||
            (tc.company_name && tc.company_name.toLowerCase() === String(cp.businessName).toLowerCase())
        )
      ) {
        score += 25
        reasons.push(`Matches suggested client (${cp.businessName})`)
      }
    }

    const projTokens = tokenize(`${cp.name || ''} ${cp.businessName || ''}`)
    const overlap = projTokens.filter((t) => combinedTokens.has(t))
    if (overlap.length >= 2 && score < 40) {
      score += Math.min(24, overlap.length * 8)
      reasons.push(`Keyword overlap (${overlap.slice(0, 3).join(', ')})`)
    }

    if (score >= 20) {
      projectMatches.push({
        kind: 'colab',
        slug: cp.slug,
        name: cp.name,
        business_name: cp.businessName || null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  for (const lp of localProjectsRes.rows) {
    let score = 0
    const reasons: string[] = []
    if (lp.customer_id && effectiveCustomerIds.has(Number(lp.customer_id))) {
      score += 25
      reasons.push('Belongs to matched client')
    }
    if (phraseAppears(topicLower, lp.name)) {
      score += 45
      reasons.push(`Project name in topic ("${lp.name}")`)
    } else if (phraseAppears(bodyLower, lp.name)) {
      score += 28
      reasons.push('Project name in summary/transcript')
    }
    const projTokens = tokenize(lp.name || '')
    const overlap = projTokens.filter((t) => combinedTokens.has(t))
    if (overlap.length >= 2 && score < 40) {
      score += Math.min(20, overlap.length * 7)
      reasons.push(`Keyword overlap (${overlap.slice(0, 3).join(', ')})`)
    }
    if (score >= 22) {
      projectMatches.push({
        kind: 'local',
        id: Number(lp.id),
        name: lp.name,
        customer_id: lp.customer_id ? Number(lp.customer_id) : null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  projectMatches.sort((a, b) => b.confidence - a.confidence)

  const payload: SuggestedLinksPayload = {
    customers: topCustomers,
    projects: projectMatches.slice(0, 3),
    computed_at: new Date().toISOString(),
  }

  await pool.query(
    `UPDATE zoom_meetings
     SET suggested_links_json = $1::jsonb, updated_at = NOW()
     WHERE id = $2 AND company_id = $3`,
    [JSON.stringify(payload), meetingId, companyId]
  )

  return payload
}

export async function computeContactSuggestions(companyId: number): Promise<number> {
  const [contactsRes, customersRes] = await Promise.all([
    pool.query<any>(
      `SELECT id, email, display_name, company_name
       FROM zoom_contacts
       WHERE company_id = $1 AND customer_id IS NULL`,
      [companyId]
    ),
    pool.query<any>(
      `SELECT id, name, email, contact_name, company_name, website, additional_email_recipients
       FROM customers
       WHERE company_id = $1`,
      [companyId]
    ),
  ])

  const customers = customersRes.rows
  let updated = 0

  for (const contact of contactsRes.rows) {
    const email = normalizeEmail(contact.email)
    const domain = extractCorporateDomain(email)
    const displayLower = String(contact.display_name || '').trim().toLowerCase()
    const compLower = String(contact.company_name || '').trim().toLowerCase()

    let bestId: number | null = null
    let bestReason: string | null = null
    let bestScore = 0

    for (const cust of customers) {
      let score = 0
      let reason = ''
      const custEmails = [
        normalizeEmail(cust.email),
        ...(Array.isArray(cust.additional_email_recipients)
          ? cust.additional_email_recipients.map(normalizeEmail)
          : []),
      ].filter(Boolean)

      if (email && custEmails.includes(email)) {
        score = 95
        reason = 'Exact email match'
      } else if (domain) {
        const custDomains = [
          ...custEmails.map(extractCorporateDomain),
          extractCorporateDomain(cust.website),
        ].filter(Boolean)
        if (custDomains.includes(domain)) {
          score = 75
          reason = `Company domain match (@${domain})`
        }
      }

      if (score === 0 && compLower.length >= 3) {
        if (
          compLower === String(cust.name || '').trim().toLowerCase() ||
          compLower === String(cust.company_name || '').trim().toLowerCase()
        ) {
          score = 65
          reason = 'Company name match'
        }
      }

      if (score === 0 && displayLower.length >= 3) {
        if (
          displayLower === String(cust.contact_name || '').trim().toLowerCase() ||
          displayLower === String(cust.name || '').trim().toLowerCase()
        ) {
          score = 55
          reason = 'Contact name match'
        }
      }

      if (score > bestScore) {
        bestScore = score
        bestId = Number(cust.id)
        bestReason = reason
      }
    }

    if (bestId) {
      await pool.query(
        `UPDATE zoom_contacts
         SET suggested_customer_id = $1, suggestion_reason = $2, updated_at = NOW()
         WHERE id = $3 AND company_id = $4`,
        [bestId, bestReason, contact.id, companyId]
      )
      updated++
    }
  }

  return updated
}

export async function computeHubItemSuggestions(
  companyId: number,
  hubItemId: number
): Promise<SuggestedLinksPayload> {
  const item = await queryOne<any>(
    `SELECT id, title, description, folder_path, owner_email, owner_name,
            user_notes, content_text, customer_id, project_id, colab_project_slug
     FROM zoom_hub_items
     WHERE id = $1 AND company_id = $2`,
    [hubItemId, companyId]
  )
  if (!item) {
    return { customers: [], projects: [], computed_at: new Date().toISOString() }
  }

  const [customersRes, localProjectsRes, colabProjects] = await Promise.all([
    pool.query<any>(
      `SELECT id, name, email, contact_name, company_name, website, additional_email_recipients
       FROM customers
       WHERE company_id = $1`,
      [companyId]
    ),
    pool.query<any>(
      `SELECT id, name, description, customer_id, status
       FROM projects
       WHERE company_id = $1`,
      [companyId]
    ),
    (async () => {
      try {
        const cfg = await getCompanyColabConfig(companyId)
        if (!cfg) return []
        const data = await colabFetchJson<{ projects?: any[] }>(cfg, '/projects', { timeoutMs: 4000 })
        return Array.isArray(data?.projects) ? data.projects : []
      } catch {
        return []
      }
    })(),
  ])

  const ownerEmail = normalizeEmail(item.owner_email)
  const ownerDomain = extractCorporateDomain(ownerEmail)
  const titleLower = `${item.title || ''} ${item.folder_path || ''}`.toLowerCase()
  const bodyLower = [
    item.description || '',
    item.user_notes || '',
    String(item.content_text || '').slice(0, 12000),
  ]
    .join(' ')
    .toLowerCase()
  const combinedTokens = new Set(tokenize(`${titleLower} ${bodyLower.slice(0, 3000)}`))

  // 1. Score Workx Customers
  const customerMatches: SuggestedCustomerMatch[] = []
  for (const cust of customersRes.rows) {
    let score = 0
    const reasons: string[] = []
    const custEmails = new Set<string>()
    const primaryEmail = normalizeEmail(cust.email)
    if (primaryEmail) custEmails.add(primaryEmail)
    if (Array.isArray(cust.additional_email_recipients)) {
      for (const extra of cust.additional_email_recipients) {
        const ne = normalizeEmail(extra)
        if (ne) custEmails.add(ne)
      }
    }

    if (ownerEmail && custEmails.has(ownerEmail)) {
      score += 55
      reasons.push(`Owner email matches client (${ownerEmail})`)
    } else if (ownerDomain) {
      const custDomains = new Set<string>()
      for (const ce of custEmails) {
        const d = extractCorporateDomain(ce)
        if (d) custDomains.add(d)
      }
      const webDom = extractCorporateDomain(cust.website)
      if (webDom) custDomains.add(webDom)
      if (custDomains.has(ownerDomain)) {
        score += 35
        reasons.push(`Owner domain matches @${ownerDomain}`)
      }
    }

    const namesToCheck = [cust.name, cust.company_name, cust.contact_name].filter(
      (v): v is string => typeof v === 'string' && v.trim().length >= 3
    )
    for (const nm of namesToCheck) {
      if (phraseAppears(titleLower, nm)) {
        score += 32
        reasons.push(`Mentioned in title/folder ("${nm.trim()}")`)
        break
      }
      if (phraseAppears(bodyLower, nm)) {
        score += 20
        reasons.push(`Mentioned in document/notes ("${nm.trim()}")`)
        break
      }
    }

    if (score >= 18) {
      customerMatches.push({
        id: Number(cust.id),
        name: cust.name,
        email: cust.email || null,
        company_name: cust.company_name || null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  customerMatches.sort((a, b) => b.confidence - a.confidence)
  const topCustomers = customerMatches.slice(0, 3)
  const effectiveCustomerIds = new Set<number>(
    [item.customer_id ? Number(item.customer_id) : null, ...topCustomers.map((c) => c.id)].filter(
      (id): id is number => Boolean(id)
    )
  )

  // 2. Score Projects (Colab + Local)
  const projectMatches: SuggestedProjectMatch[] = []
  for (const cp of colabProjects) {
    let score = 0
    const reasons: string[] = []
    const cpEmail = normalizeEmail(cp.contactEmail)
    if (cpEmail && ownerEmail && cpEmail === ownerEmail) {
      score += 45
      reasons.push(`Owner matches Colab contact (${cpEmail})`)
    } else if (cpEmail && ownerDomain) {
      const dom = extractCorporateDomain(cpEmail)
      if (dom && dom === ownerDomain) {
        score += 25
        reasons.push(`Owner domain matches @${dom}`)
      }
    }

    if (phraseAppears(titleLower, cp.name)) {
      score += 45
      reasons.push(`Project name in title ("${cp.name}")`)
    } else if (phraseAppears(bodyLower, cp.name)) {
      score += 28
      reasons.push('Project name in content')
    }

    if (cp.businessName) {
      if (phraseAppears(titleLower, cp.businessName)) {
        score += 30
        reasons.push(`Client "${cp.businessName}" in title`)
      } else if (phraseAppears(bodyLower, cp.businessName)) {
        score += 18
        reasons.push(`Client "${cp.businessName}" in content`)
      }
      if (
        topCustomers.some(
          (tc) =>
            tc.name.toLowerCase() === String(cp.businessName).toLowerCase() ||
            (tc.company_name && tc.company_name.toLowerCase() === String(cp.businessName).toLowerCase())
        )
      ) {
        score += 25
        reasons.push(`Matches suggested client (${cp.businessName})`)
      }
    }

    const projTokens = tokenize(`${cp.name || ''} ${cp.businessName || ''}`)
    const overlap = projTokens.filter((t) => combinedTokens.has(t))
    if (overlap.length >= 2 && score < 40) {
      score += Math.min(24, overlap.length * 8)
      reasons.push(`Keyword overlap (${overlap.slice(0, 3).join(', ')})`)
    }

    if (score >= 20) {
      projectMatches.push({
        kind: 'colab',
        slug: cp.slug,
        name: cp.name,
        business_name: cp.businessName || null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  for (const lp of localProjectsRes.rows) {
    let score = 0
    const reasons: string[] = []
    if (lp.customer_id && effectiveCustomerIds.has(Number(lp.customer_id))) {
      score += 25
      reasons.push('Belongs to matched client')
    }
    if (phraseAppears(titleLower, lp.name)) {
      score += 45
      reasons.push(`Project name in title ("${lp.name}")`)
    } else if (phraseAppears(bodyLower, lp.name)) {
      score += 28
      reasons.push('Project name in content')
    }
    const projTokens = tokenize(lp.name || '')
    const overlap = projTokens.filter((t) => combinedTokens.has(t))
    if (overlap.length >= 2 && score < 40) {
      score += Math.min(20, overlap.length * 7)
      reasons.push(`Keyword overlap (${overlap.slice(0, 3).join(', ')})`)
    }
    if (score >= 22) {
      projectMatches.push({
        kind: 'local',
        id: Number(lp.id),
        name: lp.name,
        customer_id: lp.customer_id ? Number(lp.customer_id) : null,
        confidence: Math.min(99, score),
        reasons: [...new Set(reasons)].slice(0, 3),
      })
    }
  }

  projectMatches.sort((a, b) => b.confidence - a.confidence)

  const payload: SuggestedLinksPayload = {
    customers: topCustomers,
    projects: projectMatches.slice(0, 3),
    computed_at: new Date().toISOString(),
  }

  await pool.query(
    `UPDATE zoom_hub_items
     SET suggested_links_json = $1::jsonb, updated_at = NOW()
     WHERE id = $2 AND company_id = $3`,
    [JSON.stringify(payload), hubItemId, companyId]
  )

  return payload
}
