import { decryptJson } from '../utils/crypto'
import crypto from 'crypto'
import { pool, queryOne } from '../db/pool'

export type WebhookEvent =
  | 'invoice.created'
  | 'invoice.updated'
  | 'invoice.sent'
  | 'invoice.paid'
  | 'invoice.viewed'
  | 'estimate.created'
  | 'estimate.sent'
  | 'estimate.accepted'
  | 'estimate.option_selected'
  | 'payment.created'
  | 'customer.created'
  | 'project.created'
  | 'webhook.test'

export async function dispatchWebhookEvent(
  companyId: number,
  event: WebhookEvent,
  data: unknown
): Promise<void> {
  try {
    const res = await pool.query(
      `SELECT id, url, secret, events FROM webhooks
       WHERE company_id = $1 AND active = TRUE`,
      [companyId]
    )

    for (const hook of res.rows) {
      const subscribed: string[] = Array.isArray(hook.events) ? hook.events : []
      if (subscribed.length > 0 && !subscribed.includes('*') && !subscribed.includes(event)) {
        continue
      }
      await deliverSingleWebhook(hook.id, hook.url, hook.secret, event, data)
    }
  } catch (err) {
    console.error('[Webhooks] Dispatch error:', err)
  }
}

export async function deliverSingleWebhook(
  webhookId: number,
  url: string,
  secret: string,
  event: string,
  data: unknown
): Promise<{ status: number | null; body: string | null; error: string | null }> {
  const payload = {
    event,
    timestamp: new Date().toISOString(),
    data,
  }
  const rawBody = JSON.stringify(payload)
  const signature = crypto
    .createHmac('sha256', decryptJson<string>(secret.slice(4)))
    .update(rawBody)
    .digest('hex')

  let responseStatus: number | null = null
  let responseBody: string | null = null
  let errorMsg: string | null = null

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CashTrack-Event': event,
        'X-CashTrack-Signature': `sha256=${signature}`,
      },
      body: rawBody,
      signal: controller.signal,
    })
    clearTimeout(timer)
    responseStatus = resp.status
    responseBody = (await resp.text()).slice(0, 2000)
  } catch (err: any) {
    errorMsg = err?.message || 'Delivery failed'
  }

  await queryOne(
    `INSERT INTO webhook_deliveries (webhook_id, event, payload, response_status, response_body, delivered_at, error)
     VALUES ($1, $2, $3::jsonb, $4, $5, NOW(), $6)`,
    [webhookId, event, rawBody, responseStatus, responseBody, errorMsg]
  )

  return { status: responseStatus, body: responseBody, error: errorMsg }
}
