import { deploymentUrls } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { decryptJson, encryptJson } from '../utils/crypto'

export interface ColabConfig {
  actorId?:number
  actorName?:string
  membershipId?:number
  companyId: number
  enabled: boolean
  baseUrl: string
  webOrigin: string
  apiKey: string
  keyPrefix: string | null
  keyName: string | null
  scopes: string[]
  projectSlug: string | null
  lastTestedAt: string | null
  lastStatus: string | null
  lastError: string | null
}

export interface PublicColabStatus {
  updatedAt?:string
  connected: boolean
  enabled: boolean
  baseUrl: string
  webOrigin: string
  hasApiKey: boolean
  keyPrefix: string | null
  keyName: string | null
  scopes: string[]
  projectSlug: string | null
  lastTestedAt: string | null
  lastStatus: string | null
  lastError: string | null
}

export class ColabProxyError extends Error {
  status: number
  code: string

  constructor(status: number, message: string, code = 'COLAB_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function normalizeColabBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed) {
    throw new ColabProxyError(422, 'Colab API URL is required.', 'BAD_REQUEST')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ColabProxyError(422, 'Enter a valid http:// or https:// Colab URL.', 'BAD_REQUEST')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new ColabProxyError(422, 'Colab URL must start with http:// or https://.', 'BAD_REQUEST')
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  const origin = `${parsed.protocol}//${parsed.host}`
  if (cleanPath.endsWith('/api/v1')) {
    return `${origin}${cleanPath}`
  }
  if (cleanPath.endsWith('/api')) {
    return `${origin}${cleanPath}/v1`
  }
  return `${origin}${cleanPath}/api/v1`
}

export function getColabWebOrigin(apiBaseUrl: string): string {
  if (deploymentUrls.colab_public_url) return deploymentUrls.colab_public_url
  if (!apiBaseUrl) return ''
  return apiBaseUrl.replace(/\/api\/v1\/?$/, '')
}

function parseScopes(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((s) => String(s))
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed.map((s) => String(s))
    } catch {}
  }
  return []
}

export async function getRawColabSettingsRow(companyId: number): Promise<any | null> {
  return queryOne<any>('SELECT * FROM company_colab_settings WHERE company_id = $1', [companyId])
}

export function decryptStoredColabKey(encryptedApiKey: string | null | undefined): string {
  if (!encryptedApiKey) return ''
  try {
    const parsed = decryptJson<{ apiKey?: string }>(encryptedApiKey)
    return typeof parsed?.apiKey === 'string' ? parsed.apiKey : ''
  } catch {
    return ''
  }
}

export function encryptColabKey(apiKey: string): string {
  return encryptJson({ apiKey })
}

export async function getCompanyColabConfig(companyId: number): Promise<ColabConfig | null> {
  const row = await getRawColabSettingsRow(companyId)
  if (!row || !row.enabled || !row.base_url || !row.encrypted_api_key) {
    return null
  }
  const apiKey = decryptStoredColabKey(row.encrypted_api_key)
  if (!apiKey) return null

  const baseUrl = row.base_url.replace(/\/+$/, '')
  return {
    companyId,
    enabled: Boolean(row.enabled),
    baseUrl,
    webOrigin: getColabWebOrigin(baseUrl),
    apiKey,
    keyPrefix: null,
    keyName: row.key_name || null,
    scopes: parseScopes(row.scopes),
    projectSlug: row.project_slug || null,
    lastTestedAt: row.last_tested_at || null,
    lastStatus: row.last_status || null,
    lastError: row.last_error || null,
  }
}

export async function getPublicColabStatus(companyId: number): Promise<PublicColabStatus> {
  const row = await getRawColabSettingsRow(companyId)
  if (!row) {
    return {
      connected: false,
      enabled: false,
      baseUrl: '',
      webOrigin: '',
      hasApiKey: false,
      keyPrefix: null,
      keyName: null,
      scopes: [],
      projectSlug: null,
      lastTestedAt: null,
      lastStatus: null,
      lastError: null,
    }
  }
  const baseUrl = (row.base_url || '').replace(/\/+$/, '')
  const hasApiKey = Boolean(row.encrypted_api_key)
  const connected = Boolean(row.enabled && baseUrl && hasApiKey)
  return {
    connected, updatedAt:row.updated_at,
    enabled: Boolean(row.enabled),
    baseUrl,
    webOrigin: getColabWebOrigin(baseUrl),
    hasApiKey,
    keyPrefix: null,
    keyName: row.key_name || null,
    scopes: parseScopes(row.scopes),
    projectSlug: row.project_slug || null,
    lastTestedAt: row.last_tested_at || null,
    lastStatus: row.last_status || null,
    lastError: row.last_error || null,
  }
}

export async function colabFetchRaw(
  config: Pick<ColabConfig, 'baseUrl' | 'apiKey' | 'companyId' | 'actorId' | 'actorName' | 'membershipId'>,
  endpointPath: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 20000, headers, ...rest } = init
  const url=internalUrl(config.baseUrl)+endpointPath

  const mergedHeaders = new Headers(headers || {})
  mergedHeaders.set('Authorization', `Bearer ${config.apiKey}`)

  mergedHeaders.set('X-CashTrack-Company',String(config.companyId))
  if (config.actorId) mergedHeaders.set('X-CashTrack-User',String(config.actorId))
  if (config.actorName) mergedHeaders.set('X-CashTrack-Name',encodeURIComponent(config.actorName))
  if (config.membershipId) mergedHeaders.set('X-Project-Membership',String(config.membershipId))
  let res: Response
  try {
    res = await fetch(url, {
      ...rest, redirect:'manual',
      headers: mergedHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err: any) {
    const msg =
      err?.name === 'TimeoutError'
        ? 'Hookitup Colab request timed out.'
        : `Unable to reach Hookitup Colab (${err?.message || 'network error'}).`
    throw new ColabProxyError(502, msg, 'COLAB_UNREACHABLE')
  }

  if (res.status===302 && endpointPath.includes('/content')) {
    const target=new URL(res.headers.get('location') || '')
    if (target.protocol!=='https:' || !target.hostname.endsWith('.r2.cloudflarestorage.com')) throw new ColabProxyError(502,'Invalid download destination')
    res=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(timeoutMs)})
  }
  if (!res.ok) {
    let message = `Hookitup Colab returned HTTP ${res.status}`
    let code = 'COLAB_ERROR'
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      try {
        const body = (await res.json()) as any
        const remoteMsg = String(body?.error || body?.message || '').trim()
        if (remoteMsg) message = remoteMsg.slice(0, 300)
        if (typeof body?.code === 'string' && body.code.trim()) code = body.code.trim()
      } catch {}
    }
    throw new ColabProxyError(res.status, message, code)
  }

  return res
}

export async function colabFetchJson<T = any>(
  config: Pick<ColabConfig, 'baseUrl' | 'apiKey' | 'companyId' | 'actorId' | 'actorName' | 'membershipId'>,
  endpointPath: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const res = await colabFetchRaw(config, endpointPath, init)
  return (await res.json()) as T
}

function internalUrl(base:string) {
  return process.env.COLAB_INTERNAL_URL || base
}

export async function testColabConnection(
  companyId:number,
  rawBaseUrl: string,
  apiKey: string
): Promise<{
  ok: boolean
  baseUrl?: string
  webOrigin?: string
  health?: any
  apiKey?: any
  error?: string
  status?: number
}> {
  let baseUrl: string
  try {
    baseUrl = normalizeColabBaseUrl(rawBaseUrl)
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Invalid Colab URL', status: 422 }
  }

  if (!apiKey || !apiKey.trim()) {
    return { ok: false, error: 'Colab API key is required.', status: 422 }
  }

  try {
    const healthRes = await fetch(`${internalUrl(baseUrl)}/health`, {
      signal: AbortSignal.timeout(10000),
    })
    if (!healthRes.ok) {
      return {
        ok: false,
        error: `Colab health check failed (HTTP ${healthRes.status}). Verify the base URL.`,
        status: healthRes.status,
      }
    }
    const health = await healthRes.json()
    if (!health?.ok) {
      return { ok: false, error: 'Unexpected health check response from Colab.', status: 502 }
    }

    const me = await colabFetchJson<{ apiKey: any }>(
      { companyId, baseUrl, apiKey: apiKey.trim() },
      '/me',
      { timeoutMs: 10000 }
    )
    return {
      ok: true,
      baseUrl,
      webOrigin: getColabWebOrigin(baseUrl),
      health,
      apiKey: {name:me.apiKey.name,scopes:me.apiKey.scopes,projectSlug:me.apiKey.projectSlug},
    }
  } catch (err: any) {
    if (err instanceof ColabProxyError) {
      return { ok: false, error: err.message, status: err.status }
    }
    return {
      ok: false,
      error: err?.message || 'Failed to connect to Hookitup Colab.',
      status: 502,
    }
  }
}

export async function searchColabProjectsQuick(companyId: number, queryText: string) {
  const config = await getCompanyColabConfig(companyId)
  if (!config) return []
  try {
    const data = await colabFetchJson<{ projects: any[] }>(config, '/projects', {
      timeoutMs: 2000,
    })
    const q = queryText.trim().toLowerCase()
    return (data.projects || [])
      .filter((p) => {
        if (!q) return true
        return `${p.name || ''} ${p.businessName || ''} ${p.slug || ''}`.toLowerCase().includes(q)
      })
      .slice(0, 6)
      .map((p) => ({
        slug: p.slug,
        name: p.name,
        businessName: p.businessName,
        status: p.status,
      }))
  } catch {
    return []
  }
}

export async function clearColabStatusError(companyId: number): Promise<void> {
  await pool.query(
    `UPDATE company_colab_settings SET last_status = 'connected', last_error = NULL, updated_at = NOW() WHERE company_id = $1`,
    [companyId]
  ).catch(() => {})
}
