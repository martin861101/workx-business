import express, { Request, Response, NextFunction } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import path from 'path'
import fs from 'fs'
import { env } from './config/env'
import { waitForDatabase } from './db/pool'
import { initDatabase } from './db/init'
import { authAdminOrApiKey } from './middleware/auth'
import { startCronJobs, processDueRecurringInvoices } from './jobs/recurringInvoices'
import {
  startZoomSchedulers,
  enqueuePeriodicZoomReconciliations,
  drainDueZoomJobs,
} from './jobs/zoomSync'
import { zoomPublicRouter, zoomRouter } from './routes/zoom'
import { companyRouter } from './routes/company'
import { checkoutRouter } from './services/paystack'
import { publicPdfRouter } from './routes/publicPdf'
import { authRouter } from './routes/auth'
import { bootstrapRouter } from './routes/bootstrap'
import { files, sharedFiles } from './routes/files'
import { customersRouter } from './routes/customers'
import { itemsRouter } from './routes/items'
import { invoicesRouter } from './routes/invoices'
import { recurringInvoicesRouter } from './routes/recurringInvoices'
import { estimatesRouter } from './routes/estimates'
import { projectsRouter } from './routes/projects'
import { colabRouter } from './routes/colab'
import { attachmentsRouter } from './routes/attachments'
import { telemetryRouter } from './routes/telemetry'
import { paymentsRouter } from './routes/payments'
import { expensesRouter } from './routes/expenses'
import { reportsRouter } from './routes/reports'
import { settingsRouter } from './routes/settings'
import { backupsRouter } from './routes/backups'
import { initBackupScheduler } from './services/backups'
import { integrationsRouter } from './routes/integrations'
import { openapiRouter } from './routes/openapi'
import { customerPortalRouter } from './routes/customerPortal'

export const app = express()

// Trust reverse proxies (Nginx Proxy Manager / Cloudflare)
app.set('trust proxy', env.trustedProxies === '*' ? true : env.trustedProxies)

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
  })
)

const allowedOrigins = new Set<string>([
  env.appUrl,
  ...env.trustedDomains.flatMap((d) => [`https://${d}`, `http://${d}`]),
])

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true)
      if (
        allowedOrigins.has(origin) || env.nodeEnv!=='production' &&
        /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/i.test(origin)
      ) {
        return callback(null, true)
      }
      return callback(null, false)
    },
    credentials: true,
  })
)
app.use(cookieParser())
app.use(
  express.json({
    limit: '40mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8')
    },
  })
)
app.use(express.urlencoded({ extended: true, limit: '40mb' }))

// Ensure storage directories exist
for (const sub of ['uploads', 'backups', 'proofs']) {
  fs.mkdirSync(path.join(env.storageDir, sub), { recursive: true })
}
app.get('/storage/uploads/:id/:name', async (req, res) => {
  const { queryOne } = await import('./db/pool')
  const logo = await queryOne("SELECT 1 FROM media WHERE id=$1 AND file_name=$2 AND collection_name IN ('logo','admin_avatar')",
    [Number(req.params.id), req.params.name])
  if (!logo || path.basename(req.params.name) !== req.params.name) return res.sendStatus(404)
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  res.sendFile(path.resolve(env.storageDir,'uploads',String(Number(req.params.id)),req.params.name))
})

// Health & OpenAPI Docs
app.get('/api/ping', (_req, res) => {
  res.json({ success: 'cashtrack-self-hosted', version: '1.0.0' })
})
app.get('/api/v1/app/version', (_req, res) => {
  res.json({ version: '6.0.6', engine: 'cashtrack-node-22' })
})
app.use('/api', openapiRouter)

// Cron webhook
app.get('/api/cron', async (req, res) => {
  if (!env.cronToken || req.headers['x-cron-token'] !== env.cronToken) {
    res.status(403).json({ message: 'Forbidden' })
    return
  }
  const generated = await processDueRecurringInvoices()
  let zoomReconciled = 0
  try {
    zoomReconciled = await enqueuePeriodicZoomReconciliations()
    await drainDueZoomJobs(10)
  } catch {}
  res.json({ success: true, generated, zoomReconciled })
})

// Public PDF, option callback, email-log token, Paystack bridge
app.use('/', checkoutRouter)
app.use('/', publicPdfRouter)

// API v1 Public Auth & Telemetry Agent routes (agent uses node token)
app.use('/api/v1/shared-files', sharedFiles)
app.use('/api/v1', authRouter)
app.use('/api/v1', telemetryRouter)
app.use('/api/v1', zoomPublicRouter)

// Customer Portal routes
app.use('/api/v1', customerPortalRouter)

// API v1 Protected Admin / External API Key routes
const v1Protected = express.Router()
v1Protected.use(authAdminOrApiKey)
v1Protected.use(bootstrapRouter)
v1Protected.use('/files', files)
v1Protected.use(customersRouter)
v1Protected.use(itemsRouter)
v1Protected.use(invoicesRouter)
v1Protected.use(recurringInvoicesRouter)
v1Protected.use(estimatesRouter)
v1Protected.use(projectsRouter)
v1Protected.use(colabRouter)
v1Protected.use(zoomRouter)
v1Protected.use(attachmentsRouter)
v1Protected.use(paymentsRouter)
v1Protected.use(expensesRouter)
v1Protected.use(reportsRouter)
v1Protected.use(settingsRouter)
v1Protected.use(backupsRouter)
v1Protected.use(companyRouter)
v1Protected.use(integrationsRouter)

app.use('/api/v1', v1Protected)

// Global Error Handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[API Error]', err?.code || err?.name)
  res.status(err?.status || 500).json({
    message: err?.publicMessage || 'Request failed',
  })
})

async function bootstrap() {
  await waitForDatabase()
  await initDatabase()
  startCronJobs()
  await initBackupScheduler()
  startZoomSchedulers()
  app.listen(env.port, '0.0.0.0', () => {
    console.log(`[Cash-Track API] Listening on port ${env.port}`)
  })
}

if (require.main === module) bootstrap().catch((err) => {
  console.error('[Startup Fatal]', err.code || err.name)
  process.exit(1)
})
