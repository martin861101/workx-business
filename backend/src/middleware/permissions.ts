import { NextFunction, Response } from 'express'
import type { AuthRequest } from './auth'
import { queryOne } from '../db/pool'
import { assistantAllowed, isAssistantKey } from './assistantScopes'

const billing = new Set(['customers','invoices','estimates','payments','recurring-invoices','items'])
const references = new Set(['payment-methods','tax-types','units','notes','custom-fields','projects',
  'next-number','number-placeholders','recurring-invoice-frequency','company'])
const common = new Set(['bootstrap','auth','me','current-company','countries','currencies','timezones','date'])
const admin = new Set(['files','roles','abilities','users','telemetry','categories','expenses','reports','dashboard',
  'search','webhooks','api-keys','exchange-rate-providers','mail','banking','credentials','payment-reviews','colab','zoom'])
const owner = new Set(['backups','download-backup','settings','companies'])
const targets: Record<string,string> = {
  customers:'customers', invoices:'invoices', estimates:'estimates', payments:'payments',
  'recurring-invoices':'recurring_invoices', items:'items', expenses:'expenses', projects:'projects'
}

export function allowed(req: AuthRequest) {
  const [,area, action, slug, resource] = req.path.replace(/\/+$/, '').split('/')
  const role = req.user!.role
  const read = ['GET','HEAD'].includes(req.method)
  const manager = role === 'super admin' || role === 'company admin'
  if (!manager && role !== 'billing' && role !== 'project') return false
  if (isAssistantKey(req)) return assistantAllowed(req)
  if (req.apiKey) {
    if (area==='payments' && (req.method==='PUT'||req.method==='DELETE'||action==='delete')) return false
    if (!billing.has(area) || !req.apiKey.scopes.includes(area + (read ? ':read' : ':write'))) return false
  }
  if (owner.has(area)) return role === 'super admin'
  if (common.has(area)) return true
  if (/^\/mail\/template-preview\/?$/.test(req.path)) return manager && req.method === 'POST'
  if (area === 'mail' && (action !== 'companies' || slug !== String(req.companyId))) return false
  if (manager) return admin.has(area) || billing.has(area) || references.has(area)
  if (role === 'project') {
    return area === 'colab' && ((action === 'asset' && read) ||
      (action === 'projects' && (!resource ? read :
        ['tasks','subtasks','comments','messages','links','screenshots','files','folders'].includes(resource))))
  }
  if (area==='payment-reviews') return (!action && (read || req.method==='POST')) ||
    (req.method==='POST' && /^\d+$/.test(action) && slug==='refer')
  if (area === 'payments' && (req.method === 'PUT' || req.method === 'DELETE' || action === 'delete')) return false
  if (area === 'colab') return read && action === 'projects' && !slug
  if (area === 'company') return read && action === 'info'
  if (area === 'projects') return read && !action
  return billing.has(area) || (read && references.has(area))
}

export async function authorize(req: AuthRequest, res: Response, next: NextFunction) {
  if (!allowed(req)) return res.sendStatus(403)
  if (isAssistantKey(req) && !['GET','HEAD'].includes(req.method)) {
    // An operation attempt is not a successful mutation. Preserve this distinction in the audit log.
    await queryOne('INSERT INTO audit_events(company_id,actor_id,action,details) VALUES($1,$2,$3,$4) RETURNING id',
      [req.companyId, req.user!.id, 'assistant.requested', JSON.stringify({keyId:req.apiKey!.id, method:req.method, path:req.path})])
    if (/^\/customers(?:\/\d+)?$/.test(req.path.replace(/\/$/, '')) &&
        (Object.hasOwn(req.body || {}, 'password') || Object.hasOwn(req.body || {}, 'enable_portal'))) return res.sendStatus(403)
    if (/^\/(invoices|estimates)(?:\/\d+)?$/.test(req.path.replace(/\/$/, '')) &&
        req.body?.status !== undefined && req.body.status !== 'DRAFT') return res.sendStatus(403)
  }
  const [,area,id] = req.path.split('/')
  if ((area==='colab' || area==='zoom' || targets[area]) && /%|\\/.test(req.path)) return res.sendStatus(400)
  const table = Object.hasOwn(targets, area) && targets[area]
  const ids = id === 'delete' ? req.body?.ids : /^\d+$/.test(id) ? [id] : []
  if (table && id && !/^\d+$/.test(id) && !['delete','templates'].includes(id)) return res.sendStatus(404)
  if (table && Array.isArray(ids) && ids.length) {
    const valid = await queryOne(`SELECT count(*)::int AS n FROM ${table} WHERE company_id=$1 AND id=ANY($2::bigint[])`, [req.companyId,ids])
    if (valid?.n !== ids.length) return res.sendStatus(404)
  }
  if (!['GET','HEAD'].includes(req.method) && req.body) {
    const body = req.body
    const items = Array.isArray(body.items) ? body.items : []
    const taxes = [body,...items].flatMap(i => Array.isArray(i?.taxes) ? i.taxes : [])
    if (body.colab_project_slug && ['invoices','estimates'].includes(area)) {
      const slug=String(body.colab_project_slug)
      if (!/^[a-z0-9-]+$/.test(slug)) return res.sendStatus(422)
      const {getCompanyColabConfig,colabFetchJson}=await import('../services/colab')
      const cfg=await getCompanyColabConfig(req.companyId!)
      if (!cfg) return res.sendStatus(412)
      const data=await colabFetchJson(cfg,'/projects')
      if (!data.projects.some((p:any)=>p.slug===slug)) return res.sendStatus(403)
    }
    const links = {
      units:[body.unit_id],
      customers:[body.customer_id], projects:[body.project_id], payment_methods:[body.payment_method_id],
      expense_categories:[body.expense_category_id], items:items.map((i:any)=>i.item_id),
      tax_types:taxes.map(t=>t.tax_type_id)
    }
    for (const [name,values] of Object.entries(links)) {
      const refs = [...new Set(values.filter(Boolean))]
      if (refs.length && (await queryOne(`SELECT count(*)::int AS n FROM ${name} WHERE company_id=$1 AND id=ANY($2::bigint[])`,
        [req.companyId,refs]))?.n !== refs.length) return res.sendStatus(422)
    }
  }
  next()
}
