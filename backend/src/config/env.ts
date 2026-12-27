import dotenv from 'dotenv'
import path from 'path'

import fs from 'fs'
import { readDeploymentUrls } from './deploymentUrls'

function required(name: string) {
  const file = process.env[name + '_FILE']
  const value = (file ? fs.readFileSync(file, 'utf8') : process.env[name])?.trim()
  if (!value) throw new Error(name + ' is required')
  return value
}

function readHttpUrl(name: string, fallback: string, stripTrailingSlash = true): string {
  const raw = (process.env[name] || '').trim() || fallback
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`${name} must be a valid HTTP(S) URL`)
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${name} must use http:// or https://`)
  }
  return stripTrailingSlash ? parsed.href.replace(/\/+$/, '') : parsed.href
}

function readClampedInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = parseInt(String(raw), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

dotenv.config({ path: path.resolve(process.cwd(), '../.env') })
dotenv.config()

export const deploymentUrls = readDeploymentUrls(process.env)

const zoomWebhookPathRaw = (process.env.ZOOM_WEBHOOK_PATH || '/api/v1/zoom/webhook').trim()
const zoomWebhookPath = zoomWebhookPathRaw.startsWith('/')
  ? zoomWebhookPathRaw.replace(/\/+$/, '') || '/api/v1/zoom/webhook'
  : '/' + zoomWebhookPathRaw.replace(/\/+$/, '')

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '4000', 10),
  appUrl: deploymentUrls.app_url,
  trustedDomains: (process.env.TRUSTED_DOMAINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  trustedProxies: process.env.TRUSTED_PROXIES || '*',
  appName: process.env.APP_NAME || 'workx',
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  encryptionKey: required('APP_ENCRYPTION_KEY'),
  checkoutEnabled: process.env.PAYSTACK_CHECKOUT_ENABLED === 'true',
  cronToken: process.env.CRON_JOB_AUTH_TOKEN || '',
  storageDir: process.env.STORAGE_DIR || path.resolve(process.cwd(), '../storage'),
  publicAssetsDir:
    process.env.PUBLIC_ASSETS_DIR ||
    (require('fs').existsSync('/app/public_assets')
      ? '/app/public_assets'
      : path.resolve(process.cwd(), '../frontend/public/assets')),
  paystackCallbackUrl: deploymentUrls.paystack_callback_url,
  mail: {
    fromAddress: process.env.MAIL_FROM_ADDRESS || 'noreply@cashtrack.local',
    fromName: process.env.MAIL_FROM_NAME || 'workx',
  },
  zoom: {
    apiBaseUrl: readHttpUrl('ZOOM_API_BASE_URL', 'https://api.zoom.us/v2'),
    oauthBaseUrl: readHttpUrl('ZOOM_OAUTH_BASE_URL', 'https://zoom.us/oauth'),
    webBaseUrl: readHttpUrl('ZOOM_WEB_BASE_URL', 'https://zoom.us'),
    oauthCallbackUrl: readHttpUrl(
      'ZOOM_OAUTH_CALLBACK_URL',
      `${deploymentUrls.app_url}/api/v1/zoom/oauth/callback`,
      false
    ),
    webhookPath: zoomWebhookPath,
    webhookUrl: `${deploymentUrls.app_url}${zoomWebhookPath}`,
    oauthScopes: (process.env.ZOOM_OAUTH_SCOPES || '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    syncIntervalMinutes: readClampedInt('ZOOM_SYNC_INTERVAL_MINUTES', 15, 5, 1440),
    reconcileIntervalMinutes: readClampedInt('ZOOM_RECONCILE_INTERVAL_MINUTES', 60, 15, 1440),
    lookbackDays: readClampedInt('ZOOM_LOOKBACK_DAYS', 30, 1, 365),
    jobPollIntervalSeconds: readClampedInt('ZOOM_JOB_POLL_INTERVAL_SECONDS', 15, 5, 300),
    webhookToleranceSeconds: readClampedInt('ZOOM_WEBHOOK_TOLERANCE_SECONDS', 300, 30, 3600),
  },
}
