import nodemailer, { Transporter } from 'nodemailer'
import { env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { decryptJson, randomToken } from '../utils/crypto'

export interface ResolvedSmtpConfig {
  source: 'saved' | 'unconfigured'
  updated_at?: string
  host: string
  port: number
  username: string | null
  password: string | null
  encryption: 'ssl' | 'tls' | ''
  fromAddress: string
  fromName: string
}

export async function resolveCompanySmtp(companyId: number): Promise<ResolvedSmtpConfig> {
  const company = await queryOne<{ name: string }>('SELECT name FROM companies WHERE id = $1', [
    companyId,
  ])

  const savedRow = await queryOne<{ smtp:string; updated_at:string }>(
    'SELECT smtp,updated_at FROM company_smtp_settings WHERE company_id = $1',
    [companyId]
  )

  if (savedRow?.smtp) {
    try {
      const cfg = decryptJson<any>(savedRow.smtp)
      return {
        source: 'saved', updated_at: savedRow.updated_at,
        host: cfg.host || '',
        port: Number(cfg.port || 587),
        username: cfg.username ?? null,
        password: cfg.password ?? null,
        encryption: cfg.encryption === 'ssl' ? 'ssl' : cfg.encryption === 'tls' ? 'tls' : '',
        fromAddress: cfg.from?.address || env.mail.fromAddress,
        fromName: cfg.from?.name || company?.name || env.mail.fromName,
      }
    } catch {
      throw new Error('Unreadable SMTP configuration')
    }
  }

  return {
    source:'unconfigured', host:'', port:587, username:null, password:null, encryption:'tls',
    fromAddress: env.mail.fromAddress,
    fromName: company?.name || env.mail.fromName,
  }
}

export function createTransportFromConfig(cfg: ResolvedSmtpConfig): Transporter {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.encryption === 'ssl' || cfg.port === 465,
    auth:
      cfg.username && cfg.password
        ? { user: cfg.username, pass: cfg.password }
        : undefined,
    requireTLS: cfg.encryption === 'tls',
    tls: {
      rejectUnauthorized: true,
    },
    connectionTimeout: 10000,
  })
}

export async function sendCompanyEmail(params: {
  companyId: number
  from?: string
  to: string | string[]
  subject: string
  html: string
  token?: string
  mailableType?: string
  mailableId?: number | string
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>
}): Promise<{ token: string; recipients: string[] }> {
  const cfg = await resolveCompanySmtp(params.companyId)
  const recipients = Array.isArray(params.to)
    ? params.to.map((e) => e.trim()).filter(Boolean)
    : params.to
        .split(/\s*,\s*/)
        .map((e) => e.trim())
        .filter(Boolean)

  const token = params.token || randomToken(16)
  const fromAddress = params.from || cfg.fromAddress
  const fromHeader = `"${cfg.fromName}" <${fromAddress}>`

  if (cfg.host) {
    const transporter = createTransportFromConfig(cfg)
    await transporter.sendMail({
      from: fromHeader,
      to: recipients.join(', '),
      subject: params.subject,
      html: params.html,
      attachments: params.attachments,
    })
  } else {
    throw new Error('SMTP is not configured')
  }

  if (params.mailableType && params.mailableId !== undefined) {
    await queryOne(
      `INSERT INTO email_logs ("from", "to", subject, body, mailable_type, mailable_id, token, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())`,
      [
        fromAddress,
        JSON.stringify(recipients),
        params.subject,
        params.html,
        params.mailableType,
        String(params.mailableId),
        token,
      ]
    )
  }

  return { token, recipients }
}
