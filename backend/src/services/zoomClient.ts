import crypto from 'crypto'
import { env } from '../config/env'
import { pool, queryOne, withTransaction } from '../db/pool'
import {
  credential,
  credentialJson,
  credentialStatus,
  deleteCredential,
  setCredential,
} from './credentials'

export const ZOOM_CRED_CLIENT_ID = 'zoom_client_id'
export const ZOOM_CRED_CLIENT_SECRET = 'zoom_client_secret'
export const ZOOM_CRED_WEBHOOK_SECRET = 'zoom_webhook_secret'
export const ZOOM_CRED_TOKENS = 'zoom_oauth_tokens'

export const ZOOM_ALL_CREDENTIAL_NAMES = [
  ZOOM_CRED_CLIENT_ID,
  ZOOM_CRED_CLIENT_SECRET,
  ZOOM_CRED_WEBHOOK_SECRET,
  ZOOM_CRED_TOKENS,
]

export interface ZoomTokenBundle {
  access_token: string
  refresh_token: string
  expires_at: string
  token_type: string
  scope: string
}

export interface ZoomCapabilityEntry {
  available: boolean
  reason?: string | null
  checked_at: string
}

export type ZoomCapabilitiesMap = Record<string, ZoomCapabilityEntry>

export class ZoomApiError extends Error {
  status: number
  zoomCode?: number
  publicMessage: string
  isScopeOrPlanError: boolean
  isNotFound: boolean
  isAuthError: boolean

  constructor(
    status: number,
    publicMessage: string,
    opts?: { zoomCode?: number; isScopeOrPlanError?: boolean; isNotFound?: boolean; isAuthError?: boolean }
  ) {
    super(publicMessage)
    this.name = 'ZoomApiError'
    this.status = status
    this.zoomCode = opts?.zoomCode
    this.publicMessage = publicMessage
    this.isScopeOrPlanError = Boolean(opts?.isScopeOrPlanError)
    this.isNotFound = Boolean(opts?.isNotFound)
    this.isAuthError = Boolean(opts?.isAuthError)
  }
}

/**
 * Zoom API requires double URL-encoding meeting UUIDs when the UUID begins
 * with `/` or contains `//` (or any `/` character).
 */
export function encodeZoomMeetingIdentifier(idOrUuid: string): string {
  const raw = String(idOrUuid || '').trim()
  if (!raw) return ''
  if (raw.startsWith('/') || raw.includes('/')) {
    return encodeURIComponent(encodeURIComponent(raw))
  }
  return encodeURIComponent(raw)
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function parseScopesString(scopeStr: string | undefined | null): string[] {
  return String(scopeStr || '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function classifyZoomError(
  status: number,
  body: any
): {
  message: string
  zoomCode?: number
  isScopeOrPlanError: boolean
  isNotFound: boolean
  isAuthError: boolean
} {
  const zoomCode = typeof body?.code === 'number' ? body.code : undefined
  const rawMsg = String(body?.message || body?.reason || body?.error_description || body?.error || '').trim()
  const lower = rawMsg.toLowerCase()

  const isAuthError =
    status === 401 ||
    zoomCode === 124 ||
    lower.includes('invalid access token') ||
    lower.includes('access token is expired')

  const isScopeOrPlanError =
    status === 403 ||
    zoomCode === 4700 ||
    zoomCode === 4711 ||
    zoomCode === 200 ||
    zoomCode === 3000 ||
    lower.includes('does not contain scopes') ||
    lower.includes('invalid scope') ||
    lower.includes('no permission') ||
    lower.includes('only available for') ||
    lower.includes('upgrade') ||
    lower.includes('paid account') ||
    lower.includes('not enabled')

  const isNotFound =
    status === 404 ||
    zoomCode === 3001 ||
    zoomCode === 3301 ||
    zoomCode === 3322 ||
    lower.includes('does not exist') ||
    lower.includes('not found')

  const message = rawMsg ? rawMsg.slice(0, 320) : `Zoom API returned HTTP ${status}`
  return { message, zoomCode, isScopeOrPlanError, isNotFound, isAuthError }
}

export async function ensureZoomIntegrationRow(companyId: number): Promise<void> {
  await pool.query(
    `INSERT INTO company_zoom_integrations (company_id, created_at, updated_at)
     VALUES ($1, NOW(), NOW())
     ON CONFLICT (company_id) DO NOTHING`,
    [companyId]
  )
}

export async function getZoomIntegrationRow(companyId: number): Promise<any | null> {
  return queryOne<any>('SELECT * FROM company_zoom_integrations WHERE company_id = $1', [companyId])
}

export async function getZoomCredentials(companyId: number): Promise<{
  clientId: string | null
  clientSecret: string | null
  webhookSecret: string | null
  tokens: ZoomTokenBundle | null
}> {
  const [clientId, clientSecret, webhookSecret, tokens] = await Promise.all([
    credential(companyId, ZOOM_CRED_CLIENT_ID),
    credential(companyId, ZOOM_CRED_CLIENT_SECRET),
    credential(companyId, ZOOM_CRED_WEBHOOK_SECRET),
    credentialJson<ZoomTokenBundle>(companyId, ZOOM_CRED_TOKENS),
  ])
  return { clientId, clientSecret, webhookSecret, tokens }
}

export async function saveZoomSettingsAndCredentials(
  companyId: number,
  input: {
    clientId?: string
    clientSecret?: string
    webhookSecret?: string
    autoSyncEnabled?: boolean
    autoAnalyzeEnabled?: boolean
  }
): Promise<void> {
  await withTransaction(async (db) => {
    await db.query(
      `INSERT INTO company_zoom_integrations (company_id, created_at, updated_at)
       VALUES ($1, NOW(), NOW())
       ON CONFLICT (company_id) DO NOTHING`,
      [companyId]
    )

    const trimmedClientId = typeof input.clientId === 'string' ? input.clientId.trim() : ''
    const trimmedClientSecret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : ''
    const trimmedWebhookSecret = typeof input.webhookSecret === 'string' ? input.webhookSecret.trim() : ''

    if (trimmedClientId) {
      await setCredential(companyId, ZOOM_CRED_CLIENT_ID, trimmedClientId, db)
    }
    if (trimmedClientSecret) {
      await setCredential(companyId, ZOOM_CRED_CLIENT_SECRET, trimmedClientSecret, db)
    }
    if (trimmedWebhookSecret) {
      await setCredential(companyId, ZOOM_CRED_WEBHOOK_SECRET, trimmedWebhookSecret, db)
    }

    const rowRes = await db.query<any>(
      'SELECT * FROM company_zoom_integrations WHERE company_id = $1 FOR UPDATE',
      [companyId]
    )
    const row = rowRes.rows[0]

    const autoSync =
      typeof input.autoSyncEnabled === 'boolean'
        ? input.autoSyncEnabled
        : row?.auto_sync_enabled ?? true
    const autoAnalyze =
      typeof input.autoAnalyzeEnabled === 'boolean'
        ? input.autoAnalyzeEnabled
        : row?.auto_analyze_enabled ?? true

    const credsRes = await db.query<{ name: string }>(
      'SELECT name FROM company_credentials WHERE company_id = $1 AND name = ANY($2::text[])',
      [companyId, [ZOOM_CRED_CLIENT_ID, ZOOM_CRED_CLIENT_SECRET]]
    )
    const hasOAuthApp = credsRes.rows.length === 2
    const nextStatus = row?.connected
      ? 'connected'
      : hasOAuthApp
      ? 'configured'
      : 'disconnected'

    await db.query(
      `UPDATE company_zoom_integrations
       SET auto_sync_enabled = $1,
           auto_analyze_enabled = $2,
           last_status = $3,
           updated_at = NOW()
       WHERE company_id = $4`,
      [autoSync, autoAnalyze, nextStatus, companyId]
    )
  })
}

export async function removeZoomCredentials(companyId: number): Promise<void> {
  await disconnectZoom(companyId, { silent: true })
  await withTransaction(async (db) => {
    for (const name of ZOOM_ALL_CREDENTIAL_NAMES) {
      await deleteCredential(companyId, name, db)
    }
    await db.query(
      `UPDATE company_zoom_integrations
       SET enabled = FALSE,
           connected = FALSE,
           zoom_account_id = NULL,
           zoom_user_id = NULL,
           zoom_user_email = NULL,
           zoom_user_name = NULL,
           oauth_scopes = '[]'::jsonb,
           token_expires_at = NULL,
           capabilities = '{}'::jsonb,
           last_status = 'disconnected',
           last_error = NULL,
           updated_at = NOW()
       WHERE company_id = $1`,
      [companyId]
    )
  })
}

export async function updateZoomCapabilities(
  companyId: number,
  patch: Record<string, { available: boolean; reason?: string | null }>
): Promise<void> {
  await ensureZoomIntegrationRow(companyId)
  const now = new Date().toISOString()
  const formatted: ZoomCapabilitiesMap = {}
  for (const [k, v] of Object.entries(patch)) {
    formatted[k] = {
      available: v.available,
      reason: v.reason || null,
      checked_at: now,
    }
  }
  await pool.query(
    `UPDATE company_zoom_integrations
     SET capabilities = COALESCE(capabilities, '{}'::jsonb) || $1::jsonb,
         updated_at = NOW()
     WHERE company_id = $2`,
    [JSON.stringify(formatted), companyId]
  )
}

export async function getPublicZoomStatus(companyId: number) {
  const [row, credMeta, pendingRow, hubCountRow] = await Promise.all([
    getZoomIntegrationRow(companyId),
    credentialStatus(companyId, ZOOM_ALL_CREDENTIAL_NAMES),
    queryOne<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM zoom_action_items
       WHERE company_id = $1 AND approval_status = 'pending'`,
      [companyId]
    ).catch(() => ({ cnt: 0 })),
    queryOne<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM zoom_hub_items WHERE company_id = $1`,
      [companyId]
    ).catch(() => ({ cnt: 0 })),
  ])

  const hasClientId = credMeta[ZOOM_CRED_CLIENT_ID]?.configured || false
  const hasClientSecret = credMeta[ZOOM_CRED_CLIENT_SECRET]?.configured || false
  const hasWebhookSecret = credMeta[ZOOM_CRED_WEBHOOK_SECRET]?.configured || false
  const hasTokens = credMeta[ZOOM_CRED_TOKENS]?.configured || false
  const configured = hasClientId && hasClientSecret
  const connected = Boolean(row?.connected && configured && hasTokens)

  return {
    connected,
    enabled: Boolean(row?.enabled && connected),
    configured,
    hasClientId,
    hasClientSecret,
    hasWebhookSecret,
    hasTokens,
    zoomUserEmail: row?.zoom_user_email || null,
    zoomUserName: row?.zoom_user_name || null,
    zoomAccountId: row?.zoom_account_id || null,
    lastSyncAt: row?.last_sync_at || null,
    lastSyncStatus: row?.last_sync_status || 'idle',
    lastStatus: row?.last_status || (configured ? 'configured' : 'disconnected'),
    pendingApprovalsCount: pendingRow?.cnt || 0,
    hubItemsCount: hubCountRow?.cnt || 0,
  }
}

export async function getPublicZoomSettings(companyId: number) {
  const [row, credMeta, company, counts, pendingRow, hubKindRows] = await Promise.all([
    getZoomIntegrationRow(companyId),
    credentialStatus(companyId, ZOOM_ALL_CREDENTIAL_NAMES),
    queryOne<{ slug: string }>('SELECT slug FROM companies WHERE id = $1', [companyId]),
    queryOne<any>(
      `SELECT
        (SELECT COUNT(*)::int FROM zoom_meetings WHERE company_id = $1 AND is_past = TRUE) AS history_count,
        (SELECT COUNT(*)::int FROM zoom_meetings WHERE company_id = $1 AND is_past = FALSE AND status <> 'cancelled') AS upcoming_count,
        (SELECT COUNT(*)::int FROM zoom_chat_channels WHERE company_id = $1) AS chats_count,
        (SELECT COUNT(*)::int FROM zoom_contacts WHERE company_id = $1) AS contacts_count,
        (SELECT COUNT(*)::int FROM zoom_sync_jobs WHERE company_id = $1 AND status IN ('queued','running')) AS active_jobs_count,
        (SELECT COUNT(*)::int FROM zoom_hub_items WHERE company_id = $1) AS hub_items_count`,
      [companyId]
    ).catch(() => ({
      history_count: 0,
      upcoming_count: 0,
      chats_count: 0,
      contacts_count: 0,
      active_jobs_count: 0,
      hub_items_count: 0,
    })),
    queryOne<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM zoom_action_items
       WHERE company_id = $1 AND approval_status = 'pending'`,
      [companyId]
    ).catch(() => ({ cnt: 0 })),
    pool
      .query<{ item_kind: string; cnt: number }>(
        `SELECT item_kind, COUNT(*)::int AS cnt
         FROM zoom_hub_items
         WHERE company_id = $1
         GROUP BY item_kind`,
        [companyId]
      )
      .then((r) => r.rows)
      .catch(() => []),
  ])

  const hubCountsByKind: Record<string, number> = {}
  for (const r of hubKindRows) {
    hubCountsByKind[r.item_kind] = Number(r.cnt || 0)
  }

  const hasClientId = credMeta[ZOOM_CRED_CLIENT_ID]?.configured || false
  const hasClientSecret = credMeta[ZOOM_CRED_CLIENT_SECRET]?.configured || false
  const hasWebhookSecret = credMeta[ZOOM_CRED_WEBHOOK_SECRET]?.configured || false
  const hasTokens = credMeta[ZOOM_CRED_TOKENS]?.configured || false
  const configured = hasClientId && hasClientSecret
  const connected = Boolean(row?.connected && configured && hasTokens)

  return {
    connected,
    enabled: Boolean(row?.enabled && connected),
    configured,
    credentials: {
      has_client_id: hasClientId,
      client_id_updated_at: credMeta[ZOOM_CRED_CLIENT_ID]?.updated_at || null,
      has_client_secret: hasClientSecret,
      client_secret_updated_at: credMeta[ZOOM_CRED_CLIENT_SECRET]?.updated_at || null,
      has_webhook_secret: hasWebhookSecret,
      webhook_secret_updated_at: credMeta[ZOOM_CRED_WEBHOOK_SECRET]?.updated_at || null,
      has_tokens: hasTokens,
      tokens_updated_at: credMeta[ZOOM_CRED_TOKENS]?.updated_at || null,
    },
    account: {
      zoom_account_id: row?.zoom_account_id || null,
      zoom_user_id: row?.zoom_user_id || null,
      zoom_user_email: row?.zoom_user_email || null,
      zoom_user_name: row?.zoom_user_name || null,
      oauth_scopes: Array.isArray(row?.oauth_scopes) ? row.oauth_scopes : [],
      token_expires_at: row?.token_expires_at || null,
    },
    preferences: {
      auto_sync_enabled: row?.auto_sync_enabled ?? true,
      auto_analyze_enabled: row?.auto_analyze_enabled ?? true,
    },
    status: {
      last_status: row?.last_status || (configured ? 'configured' : 'disconnected'),
      last_error: row?.last_error || null,
      last_tested_at: row?.last_tested_at || null,
      last_sync_at: row?.last_sync_at || null,
      last_sync_status: row?.last_sync_status || 'idle',
      last_sync_error: row?.last_sync_error || null,
      last_sync_summary: row?.last_sync_summary || {},
      last_reconciled_at: row?.last_reconciled_at || null,
    },
    capabilities: (row?.capabilities || {}) as ZoomCapabilitiesMap,
    counts: {
      history: counts?.history_count || 0,
      upcoming: counts?.upcoming_count || 0,
      chats: counts?.chats_count || 0,
      contacts: counts?.contacts_count || 0,
      active_jobs: counts?.active_jobs_count || 0,
      pending_approvals: pendingRow?.cnt || 0,
      hub_items: counts?.hub_items_count || 0,
      hub_counts_by_kind: hubCountsByKind,
    },
    environment: {
      api_base_url: env.zoom.apiBaseUrl,
      oauth_base_url: env.zoom.oauthBaseUrl,
      oauth_callback_url: env.zoom.oauthCallbackUrl,
      webhook_url: env.zoom.webhookUrl,
      company_webhook_url: company?.slug
        ? `${env.zoom.webhookUrl}/${encodeURIComponent(company.slug)}`
        : env.zoom.webhookUrl,
      sync_interval_minutes: env.zoom.syncIntervalMinutes,
      reconcile_interval_minutes: env.zoom.reconcileIntervalMinutes,
      lookback_days: env.zoom.lookbackDays,
    },
  }
}

// =========================================================================
// OAuth 2.0 Authorization + PKCE + Serialized Token Refresh
// =========================================================================

export async function createZoomOAuthAuthorizationUrl(
  companyId: number,
  userId: number,
  redirectAfter = '/admin/settings/zoom'
): Promise<{ authorizeUrl: string; state: string }> {
  const { clientId, clientSecret } = await getZoomCredentials(companyId)
  if (!clientId || !clientSecret) {
    throw new ZoomApiError(
      422,
      'Save your Zoom Client ID and Client Secret in Settings before connecting Zoom.'
    )
  }

  const safeRedirect =
    typeof redirectAfter === 'string' && redirectAfter.startsWith('/admin/')
      ? redirectAfter
      : '/admin/settings/zoom'

  const state = base64Url(crypto.randomBytes(32))
  const codeVerifier = base64Url(crypto.randomBytes(32))
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest())

  await pool.query('DELETE FROM zoom_oauth_states WHERE expires_at < NOW()')
  await pool.query(
    `INSERT INTO zoom_oauth_states (state, company_id, user_id, code_verifier, redirect_after, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '10 minutes', NOW())`,
    [state, companyId, userId, codeVerifier, safeRedirect]
  )

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: env.zoom.oauthCallbackUrl,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })
  if (env.zoom.oauthScopes.length > 0) {
    params.set('scope', env.zoom.oauthScopes.join(' '))
  }

  return {
    authorizeUrl: `${env.zoom.oauthBaseUrl}/authorize?${params.toString()}`,
    state,
  }
}

async function exchangeZoomToken(
  clientId: string,
  clientSecret: string,
  formParams: Record<string, string>
): Promise<ZoomTokenBundle> {
  const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
  const body = new URLSearchParams(formParams)

  let res: Response
  try {
    res = await fetch(`${env.zoom.oauthBaseUrl}/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
  } catch (err: any) {
    throw new ZoomApiError(
      502,
      err?.name === 'TimeoutError'
        ? 'Zoom OAuth token request timed out.'
        : 'Unable to reach Zoom OAuth server.'
    )
  }

  const data: any = await res.json().catch(() => ({}))
  if (!res.ok || !data?.access_token) {
    const info = classifyZoomError(res.status, data)
    throw new ZoomApiError(res.status || 401, info.message, {
      zoomCode: info.zoomCode,
      isAuthError: true,
    })
  }

  const expiresInSec = Math.max(60, Number(data.expires_in) || 3600)
  return {
    access_token: String(data.access_token),
    refresh_token: String(data.refresh_token || ''),
    expires_at: new Date(Date.now() + expiresInSec * 1000).toISOString(),
    token_type: String(data.token_type || 'bearer'),
    scope: String(data.scope || ''),
  }
}

export async function completeZoomOAuthCallback(
  code: string,
  state: string
): Promise<{
  companyId: number
  userId: number
  redirectAfter: string
  userEmail: string | null
  userName: string | null
  scopes: string[]
}> {
  if (!code || !state) {
    throw new ZoomApiError(400, 'Missing authorization code or state parameter.')
  }

  // Single-use atomic state consumption
  const stateRow = await queryOne<{
    state: string
    company_id: number
    user_id: number
    code_verifier: string | null
    redirect_after: string
  }>(
    `DELETE FROM zoom_oauth_states
     WHERE state = $1 AND expires_at > NOW()
     RETURNING state, company_id, user_id, code_verifier, redirect_after`,
    [state]
  )

  if (!stateRow) {
    throw new ZoomApiError(400, 'Zoom authorization session expired or already used. Please try again.')
  }

  const companyId = stateRow.company_id
  const { clientId, clientSecret } = await getZoomCredentials(companyId)
  if (!clientId || !clientSecret) {
    throw new ZoomApiError(422, 'Zoom OAuth credentials are no longer configured for this company.')
  }

  const formParams: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.zoom.oauthCallbackUrl,
  }
  if (stateRow.code_verifier) {
    formParams.code_verifier = stateRow.code_verifier
  }

  const tokens = await exchangeZoomToken(clientId, clientSecret, formParams)

  // Save tokens immediately encrypted in company_credentials
  await setCredential(companyId, ZOOM_CRED_TOKENS, tokens)

  // Fetch Zoom authorized user profile
  let profile: any = null
  try {
    profile = await zoomRequestJson<any>(companyId, '/users/me', {
      overrideAccessToken: tokens.access_token,
    })
  } catch {
    // Some narrowly-scoped apps may omit user:read; still complete connection gracefully
  }

  const scopes = parseScopesString(tokens.scope)
  const displayName = profile
    ? [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() || profile.display_name || profile.email || null
    : null

  await ensureZoomIntegrationRow(companyId)
  await pool.query(
    `UPDATE company_zoom_integrations
     SET enabled = TRUE,
         connected = TRUE,
         zoom_account_id = COALESCE($1, zoom_account_id),
         zoom_user_id = COALESCE($2, zoom_user_id),
         zoom_user_email = COALESCE($3, zoom_user_email),
         zoom_user_name = COALESCE($4, zoom_user_name),
         oauth_scopes = $5::jsonb,
         token_expires_at = $6,
         last_tested_at = NOW(),
         last_status = 'connected',
         last_error = NULL,
         connected_by = $7,
         updated_at = NOW()
     WHERE company_id = $8`,
    [
      profile?.account_id || null,
      profile?.id || null,
      profile?.email || null,
      displayName,
      JSON.stringify(scopes),
      tokens.expires_at,
      stateRow.user_id,
      companyId,
    ]
  )

  return {
    companyId,
    userId: stateRow.user_id,
    redirectAfter: stateRow.redirect_after || '/admin/settings/zoom',
    userEmail: profile?.email || null,
    userName: displayName,
    scopes,
  }
}

// Per-company in-flight mutex to prevent concurrent Zoom refresh token rotation races
const refreshLocks = new Map<number, Promise<ZoomTokenBundle>>()

async function refreshZoomTokensInternal(companyId: number): Promise<ZoomTokenBundle> {
  const { clientId, clientSecret, tokens } = await getZoomCredentials(companyId)
  if (!clientId || !clientSecret || !tokens?.refresh_token) {
    throw new ZoomApiError(
      401,
      'Zoom is not connected or is missing a refresh token. Reconnect Zoom in Settings.',
      { isAuthError: true }
    )
  }

  try {
    const refreshed = await exchangeZoomToken(clientId, clientSecret, {
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
    })
    const merged: ZoomTokenBundle = {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || tokens.refresh_token,
      expires_at: refreshed.expires_at,
      token_type: refreshed.token_type || tokens.token_type || 'bearer',
      scope: refreshed.scope || tokens.scope || '',
    }

    await setCredential(companyId, ZOOM_CRED_TOKENS, merged)
    await pool.query(
      `UPDATE company_zoom_integrations
       SET token_expires_at = $1,
           oauth_scopes = CASE WHEN $2::text <> '' THEN $3::jsonb ELSE oauth_scopes END,
           last_status = 'connected',
           last_error = NULL,
           updated_at = NOW()
       WHERE company_id = $4`,
      [merged.expires_at, merged.scope, JSON.stringify(parseScopesString(merged.scope)), companyId]
    )
    return merged
  } catch (err: any) {
    const msg = err?.publicMessage || err?.message || 'Zoom token refresh failed.'
    const isRevoked =
      err instanceof ZoomApiError && (err.status === 400 || err.status === 401 || err.isAuthError)
    if (isRevoked) {
      await pool
        .query(
          `UPDATE company_zoom_integrations
           SET connected = FALSE,
               last_status = 'error',
               last_error = $1,
               updated_at = NOW()
           WHERE company_id = $2`,
          ['Zoom authorization expired or was revoked. Reconnect Zoom in Settings.', companyId]
        )
        .catch(() => {})
    }
    throw new ZoomApiError(401, msg, { isAuthError: true })
  }
}

export async function getValidZoomAccessToken(
  companyId: number,
  forceRefresh = false
): Promise<string> {
  const existingLock = refreshLocks.get(companyId)
  if (existingLock) {
    const awaited = await existingLock
    return awaited.access_token
  }

  const tokens = await credentialJson<ZoomTokenBundle>(companyId, ZOOM_CRED_TOKENS)
  if (!tokens?.access_token) {
    throw new ZoomApiError(412, 'Zoom is not connected for this company.', { isAuthError: true })
  }

  const expiresMs = tokens.expires_at ? new Date(tokens.expires_at).getTime() : 0
  const needsRefresh = forceRefresh || !expiresMs || expiresMs - Date.now() < 120_000

  if (!needsRefresh) {
    return tokens.access_token
  }

  // Re-check lock synchronously after the DB read so concurrent callers share one refresh
  const concurrentLock = refreshLocks.get(companyId)
  if (concurrentLock) {
    const awaited = await concurrentLock
    return awaited.access_token
  }

  const promise = (async () => {
    // Re-read inside the serialized slot in case another caller just finished rotating tokens
    if (!forceRefresh) {
      const latest = await credentialJson<ZoomTokenBundle>(companyId, ZOOM_CRED_TOKENS)
      const latestExp = latest?.expires_at ? new Date(latest.expires_at).getTime() : 0
      if (latest?.access_token && latestExp && latestExp - Date.now() >= 120_000) {
        return latest
      }
    }
    return refreshZoomTokensInternal(companyId)
  })().finally(() => {
    refreshLocks.delete(companyId)
  })
  refreshLocks.set(companyId, promise)
  const fresh = await promise
  return fresh.access_token
}

// =========================================================================
// Resilient Zoom API Request + Pagination + Safe File Download
// =========================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function zoomRequestRaw(
  companyId: number,
  endpointPath: string,
  init: RequestInit & {
    query?: Record<string, string | number | boolean | undefined | null>
    timeoutMs?: number
    overrideAccessToken?: string
    maxRetries?: number
  } = {}
): Promise<Response> {
  const {
    query,
    timeoutMs = 20000,
    overrideAccessToken,
    maxRetries = 3,
    headers,
    ...rest
  } = init

  const cleanPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`
  const url = new URL(`${env.zoom.apiBaseUrl}${cleanPath}`)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v))
      }
    }
  }

  let refreshedOn401 = false
  let token = overrideAccessToken || (await getValidZoomAccessToken(companyId, false))

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const mergedHeaders = new Headers(headers || {})
    mergedHeaders.set('Authorization', `Bearer ${token}`)
    if (!mergedHeaders.has('Accept')) mergedHeaders.set('Accept', 'application/json')

    let res: Response
    try {
      res = await fetch(url.toString(), {
        ...rest,
        headers: mergedHeaders,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err: any) {
      if (attempt < maxRetries) {
        await sleep(Math.min(4000, 350 * 2 ** attempt))
        continue
      }
      throw new ZoomApiError(
        502,
        err?.name === 'TimeoutError'
          ? 'Zoom API request timed out.'
          : 'Unable to reach Zoom API.'
      )
    }

    if (res.status === 401 && !overrideAccessToken && !refreshedOn401) {
      refreshedOn401 = true
      token = await getValidZoomAccessToken(companyId, true)
      continue
    }

    if (res.status === 429 && attempt < maxRetries) {
      const retryAfterSec = parseInt(res.headers.get('retry-after') || '', 10)
      const waitMs = Number.isFinite(retryAfterSec)
        ? Math.min(10000, Math.max(250, retryAfterSec * 1000))
        : Math.min(5000, 500 * 2 ** attempt)
      await sleep(waitMs)
      continue
    }

    if ([502, 503, 504].includes(res.status) && attempt < maxRetries) {
      await sleep(Math.min(4000, 400 * 2 ** attempt))
      continue
    }

    if (!res.ok) {
      let body: any = null
      try {
        body = await res.json()
      } catch {
        try {
          body = { message: await res.text() }
        } catch {}
      }
      const info = classifyZoomError(res.status, body)
      throw new ZoomApiError(res.status, info.message, {
        zoomCode: info.zoomCode,
        isScopeOrPlanError: info.isScopeOrPlanError,
        isNotFound: info.isNotFound,
        isAuthError: info.isAuthError,
      })
    }

    return res
  }

  throw new ZoomApiError(502, 'Zoom API request failed after retries.')
}

export async function zoomRequestJson<T = any>(
  companyId: number,
  endpointPath: string,
  init: RequestInit & {
    query?: Record<string, string | number | boolean | undefined | null>
    timeoutMs?: number
    overrideAccessToken?: string
    maxRetries?: number
  } = {}
): Promise<T> {
  const res = await zoomRequestRaw(companyId, endpointPath, init)
  if (res.status === 204) return {} as T
  const text = await res.text()
  if (!text) return {} as T
  return JSON.parse(text) as T
}

export function isAllowedZoomDownloadUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) return false
  const host = parsed.hostname.toLowerCase()
  const apiHost = new URL(env.zoom.apiBaseUrl).hostname.toLowerCase()
  const webHost = new URL(env.zoom.webBaseUrl).hostname.toLowerCase()
  if (host === apiHost || host === webHost) return true
  return (
    host === 'zoom.us' ||
    host.endsWith('.zoom.us') ||
    host === 'zoom.com' ||
    host.endsWith('.zoom.com') ||
    host === 'zoomgov.com' ||
    host.endsWith('.zoomgov.com')
  )
}

export async function zoomDownloadBuffer(
  companyId: number,
  downloadUrl: string,
  downloadToken?: string | null,
  maxBytes = 16 * 1024 * 1024
): Promise<{ buffer: Buffer; contentType: string }> {
  if (!isAllowedZoomDownloadUrl(downloadUrl)) {
    throw new ZoomApiError(400, 'Untrusted Zoom download URL.')
  }
  const token = downloadToken || (await getValidZoomAccessToken(companyId, false))
  const res = await fetch(downloadUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    throw new ZoomApiError(res.status, `Failed to download Zoom asset (HTTP ${res.status}).`, {
      isScopeOrPlanError: res.status === 403,
      isNotFound: res.status === 404,
      isAuthError: res.status === 401,
    })
  }
  const contentLength = Number(res.headers.get('content-length') || 0)
  if (contentLength > maxBytes) {
    throw new ZoomApiError(413, `Zoom file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB download limit.`)
  }
  const contentType = res.headers.get('content-type') || 'application/octet-stream'
  if (!res.body) {
    const arr = Buffer.from(await res.arrayBuffer())
    if (arr.length > maxBytes) {
      throw new ZoomApiError(413, `Zoom file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB download limit.`)
    }
    return { buffer: arr, contentType }
  }
  const chunks: Buffer[] = []
  let total = 0
  const reader = res.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      total += value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        } catch {}
        throw new ZoomApiError(413, `Zoom file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB download limit.`)
      }
      chunks.push(Buffer.from(value))
    }
  }
  return { buffer: Buffer.concat(chunks, total), contentType }
}

export async function zoomDownloadText(
  companyId: number,
  downloadUrl: string,
  downloadToken?: string | null
): Promise<string> {
  if (!isAllowedZoomDownloadUrl(downloadUrl)) {
    throw new ZoomApiError(400, 'Untrusted Zoom recording download URL.')
  }
  const token = downloadToken || (await getValidZoomAccessToken(companyId, false))
  const res = await fetch(downloadUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  })
  if (!res.ok) {
    throw new ZoomApiError(res.status, `Failed to download Zoom recording asset (HTTP ${res.status}).`, {
      isScopeOrPlanError: res.status === 403,
      isNotFound: res.status === 404,
      isAuthError: res.status === 401,
    })
  }
  return res.text()
}

export async function zoomPaginate<T = any>(
  companyId: number,
  endpointPath: string,
  itemsKey: string,
  queryParams: Record<string, string | number | boolean | undefined | null> = {},
  maxPages = 20
): Promise<T[]> {
  const items: T[] = []
  let nextPageToken = ''
  let pageNumber = 1

  for (let page = 0; page < maxPages; page++) {
    const query: Record<string, string | number | boolean | undefined | null> = {
      ...queryParams,
      page_size: queryParams.page_size ?? 100,
    }
    if (nextPageToken) {
      query.next_page_token = nextPageToken
    } else if (page > 0) {
      query.page_number = pageNumber
    }

    const data = await zoomRequestJson<any>(companyId, endpointPath, { query })
    const batch = Array.isArray(data?.[itemsKey]) ? data[itemsKey] : []
    items.push(...batch)

    if (data?.next_page_token && String(data.next_page_token).trim()) {
      nextPageToken = String(data.next_page_token).trim()
      continue
    }

    const pageCount = Number(data?.page_count || 0)
    if (pageCount > 1 && pageNumber < pageCount && batch.length > 0) {
      pageNumber += 1
      continue
    }

    break
  }

  return items
}

// =========================================================================
// Connection Test & Disconnect
// =========================================================================

export async function testZoomConnection(companyId: number): Promise<{
  ok: boolean
  user?: {
    id: string | null
    account_id: string | null
    email: string | null
    name: string | null
    type: number | null
  }
  scopes?: string[]
  capabilities?: ZoomCapabilitiesMap
  error?: string
  stage?: string
  status?: number
}> {
  const { clientId, clientSecret, tokens } = await getZoomCredentials(companyId)
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      stage: 'credentials_missing',
      status: 422,
      error: 'Enter and save your Zoom Client ID and Client Secret first.',
    }
  }
  if (!tokens?.access_token) {
    return {
      ok: false,
      stage: 'oauth_required',
      status: 422,
      error: 'Credentials are saved. Click "Connect Zoom Account" to complete OAuth authorization.',
    }
  }

  try {
    const me = await zoomRequestJson<any>(companyId, '/users/me')
    const displayName =
      [me?.first_name, me?.last_name].filter(Boolean).join(' ').trim() ||
      me?.display_name ||
      me?.email ||
      null

    const capabilitiesPatch: Record<string, { available: boolean; reason?: string | null }> = {}
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)
    const todayStr = new Date().toISOString().slice(0, 10)

    // Lightweight capability probes — never fail overall test on missing optional scopes
    const probes: Array<{
      key: string
      path: string
      query?: Record<string, any>
      fallbackPath?: string
      fallbackQuery?: Record<string, any>
    }> = [
      {
        key: 'meetings',
        path: '/users/me/meetings',
        query: { type: 'upcoming_meetings', page_size: 1 },
        fallbackPath: '/users/me/upcoming_meetings',
        fallbackQuery: { page_size: 1 },
      },
      {
        key: 'recordings',
        path: '/users/me/recordings',
        query: { from: sevenDaysAgo, to: todayStr, page_size: 1 },
      },
      {
        key: 'summaries',
        path: '/users/me/meeting_summaries',
        query: { from: sevenDaysAgo, to: todayStr, page_size: 1 },
        fallbackPath: '/meetings/meeting_summaries',
        fallbackQuery: { from: sevenDaysAgo, to: todayStr, page_size: 1 },
      },
      {
        key: 'canvas_hub',
        path: '/docs/files/root/children',
        query: { page_size: 1 },
        fallbackPath: '/hub/shared_folders',
        fallbackQuery: { page_size: 1 },
      },
      { key: 'chat_files', path: '/chat/users/me/files', query: { page_size: 1 } },
      { key: 'whiteboards', path: '/whiteboards', query: { page_size: 1 } },
      { key: 'clips', path: '/clips', query: { page_size: 1 } },
      { key: 'chats', path: '/chat/users/me/channels', query: { page_size: 1 } },
      { key: 'contacts', path: '/chat/users/me/contacts', query: { type: 'company', page_size: 1 } },
    ]

    for (const probe of probes) {
      try {
        await zoomRequestJson(companyId, probe.path, { query: probe.query, maxRetries: 1, timeoutMs: 10000 })
        capabilitiesPatch[probe.key] = { available: true, reason: null }
      } catch (probeErr: any) {
        if (probeErr instanceof ZoomApiError && probeErr.isNotFound) {
          capabilitiesPatch[probe.key] = { available: true, reason: null }
        } else if (probe.fallbackPath) {
          try {
            await zoomRequestJson(companyId, probe.fallbackPath, {
              query: probe.fallbackQuery,
              maxRetries: 1,
              timeoutMs: 10000,
            })
            capabilitiesPatch[probe.key] = { available: true, reason: null }
          } catch (fbErr: any) {
            if (fbErr instanceof ZoomApiError && fbErr.isNotFound) {
              capabilitiesPatch[probe.key] = { available: true, reason: null }
            } else {
              capabilitiesPatch[probe.key] = {
                available: false,
                reason:
                  fbErr?.publicMessage ||
                  probeErr?.publicMessage ||
                  'Unavailable on current Zoom plan or scopes',
              }
            }
          }
        } else {
          capabilitiesPatch[probe.key] = {
            available: false,
            reason: probeErr?.publicMessage || probeErr?.message || 'Unavailable on current Zoom plan or scopes',
          }
        }
      }
    }

    await ensureZoomIntegrationRow(companyId)
    await updateZoomCapabilities(companyId, capabilitiesPatch)

    const freshTokens = await credentialJson<ZoomTokenBundle>(companyId, ZOOM_CRED_TOKENS)
    const scopes = parseScopesString(freshTokens?.scope)

    await pool.query(
      `UPDATE company_zoom_integrations
       SET connected = TRUE,
           enabled = TRUE,
           zoom_account_id = COALESCE($1, zoom_account_id),
           zoom_user_id = COALESCE($2, zoom_user_id),
           zoom_user_email = COALESCE($3, zoom_user_email),
           zoom_user_name = COALESCE($4, zoom_user_name),
           oauth_scopes = CASE WHEN jsonb_array_length($5::jsonb) > 0 THEN $5::jsonb ELSE oauth_scopes END,
           last_tested_at = NOW(),
           last_status = 'connected',
           last_error = NULL,
           updated_at = NOW()
       WHERE company_id = $6`,
      [me?.account_id || null, me?.id || null, me?.email || null, displayName, JSON.stringify(scopes), companyId]
    )

    const updated = await getZoomIntegrationRow(companyId)
    return {
      ok: true,
      user: {
        id: me?.id || null,
        account_id: me?.account_id || null,
        email: me?.email || null,
        name: displayName,
        type: me?.type ?? null,
      },
      scopes: Array.isArray(updated?.oauth_scopes) ? updated.oauth_scopes : scopes,
      capabilities: (updated?.capabilities || {}) as ZoomCapabilitiesMap,
    }
  } catch (err: any) {
    const msg = err instanceof ZoomApiError ? err.publicMessage : 'Zoom connection test failed.'
    await pool
      .query(
        `UPDATE company_zoom_integrations
         SET last_tested_at = NOW(),
             last_status = 'error',
             last_error = $1,
             updated_at = NOW()
         WHERE company_id = $2`,
        [msg, companyId]
      )
      .catch(() => {})
    return {
      ok: false,
      stage: 'api_error',
      status: err instanceof ZoomApiError ? err.status : 502,
      error: msg,
    }
  }
}

export async function disconnectZoom(
  companyId: number,
  opts?: { silent?: boolean }
): Promise<void> {
  const { clientId, clientSecret, tokens } = await getZoomCredentials(companyId)

  // Best-effort OAuth token revocation with Zoom
  if (clientId && clientSecret && tokens?.access_token) {
    try {
      const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
      await fetch(
        `${env.zoom.oauthBaseUrl}/revoke?token=${encodeURIComponent(tokens.access_token)}`,
        {
          method: 'POST',
          headers: { Authorization: `Basic ${basic}` },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }
      )
    } catch {
      // Never block local disconnect on upstream revoke failure
    }
  }

  await deleteCredential(companyId, ZOOM_CRED_TOKENS)

  if (!opts?.silent) {
    await ensureZoomIntegrationRow(companyId)
    const configured = Boolean(clientId && clientSecret)
    await pool.query(
      `UPDATE company_zoom_integrations
       SET enabled = FALSE,
           connected = FALSE,
           token_expires_at = NULL,
           oauth_scopes = '[]'::jsonb,
           last_status = $1,
           last_error = NULL,
           updated_at = NOW()
       WHERE company_id = $2`,
      [configured ? 'configured' : 'disconnected', companyId]
    )
  }
}
