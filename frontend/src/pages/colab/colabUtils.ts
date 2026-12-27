export const COLAB_FILE_CATEGORIES = [
  'General',
  'Specs',
  'Contracts',
  'Design',
  'Reports',
  'Deliverables',
  'Reference',
] as const

export const COLAB_LINK_CATEGORIES = [
  'General',
  'Preview',
  'Design',
  'Docs',
  'Staging',
  'Reference',
] as const

export const TASK_STATUS_META: Record<
  'open' | 'active' | 'done',
  { label: string; badgeClass: string; dotClass: string }
> = {
  open: {
    label: 'Not started',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dotClass: 'bg-slate-400',
  },
  active: {
    label: 'In progress',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    dotClass: 'bg-amber-500',
  },
  done: {
    label: 'Completed',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    dotClass: 'bg-emerald-500',
  },
}

export function getColabCapabilities(scopes: string[] = [], projectSlug?: string | null) {
  const hasAdmin = scopes.includes('admin')
  const hasWrite = scopes.includes('write')
  const hasRead = scopes.includes('read')
  return {
    canRead: hasRead,
    canWrite: hasWrite,
    canAdmin: hasAdmin,
    canCreateProject: hasAdmin && !projectSlug,
    canDeleteProject: hasAdmin && !projectSlug,
  }
}

/**
 * Builds an authenticated URL for <img src>, <iframe src>, or <a href download>
 * pointing at Cash-Track's /api/v1/colab/* proxy endpoints.
 * Downloads use the HttpOnly session cookie and explicit company.
 */
export function buildColabMediaUrl(apiPath: string | null | undefined): string {
  if (!apiPath) return ''
  if (/^https?:\/\//i.test(apiPath)) return apiPath
  const companyId = localStorage.getItem('cashtrack_company_id') || ''
  const sep = apiPath.includes('?') ? '&' : '?'
  const params = new URLSearchParams()
  if (companyId) params.set('company', companyId)
  const qs = params.toString()
  return qs ? `${apiPath}${sep}${qs}` : apiPath
}

export function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0)
  if (!n) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return String(iso)
  }
}

export function formatHost(url: string | null | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname
  } catch {
    return String(url)
  }
}

export function detectExternalDocProvider(rawUrl: string): { kind: string; label: string } | null {
  const v = String(rawUrl || '').trim()
  if (!v) return null
  try {
    const u = new URL(v)
    const host = u.hostname.toLowerCase()
    const p = u.pathname.toLowerCase()
    if (host.includes('docs.google.com')) {
      if (p.includes('/document/')) return { kind: 'google_docs', label: 'Google Docs' }
      if (p.includes('/spreadsheets/')) return { kind: 'google_sheets', label: 'Google Sheets' }
      if (p.includes('/presentation/')) return { kind: 'google_slides', label: 'Google Slides' }
      if (p.includes('/forms/')) return { kind: 'google_forms', label: 'Google Forms' }
    }
    if (host.includes('drive.google.com')) return { kind: 'google_drive', label: 'Google Drive' }
    if (host.includes('figma.com')) return { kind: 'figma', label: 'Figma' }
    if (host.includes('loom.com')) return { kind: 'loom', label: 'Loom' }
    if (host.includes('onedrive.live.com') || host.includes('1drv.ms') || host.endsWith('.sharepoint.com')) {
      return { kind: 'onedrive', label: 'OneDrive / SharePoint' }
    }
    if (host.includes('notion.so') || host.endsWith('.notion.site')) return { kind: 'notion', label: 'Notion' }
    if (host.includes('airtable.com')) return { kind: 'airtable', label: 'Airtable' }
    if (p.endsWith('.pdf')) return { kind: 'external_pdf', label: 'External PDF' }
    return { kind: 'external_link', label: 'Web Document' }
  } catch {
    return null
  }
}
