import { Router } from 'express'
import swaggerUi from 'swagger-ui-express'
import { assistantModules } from '../middleware/assistantScopes'

const baseSpec = {
  openapi: '3.1.0',
  info: {
    title: 'workx Integration & Billing API',
    version: '1.0.0',
    description:
      'Workx REST API. JWT sessions are subject to user roles. Company API keys use X-API-Key or Authorization: Bearer ctk_... and are bound to one company. Assistant keys use explicit assistant module scopes; see x-assistant-scopes on operations and GET /capabilities. Legacy keys retain their existing billing scopes.',
  },
  servers: [{ url: '/api/v1', description: 'workx API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT or ctk_ API Key' },
      apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/auth/login': {
      post: { summary: 'Authenticate admin user and receive JWT', tags: ['Auth'] },
    },
    '/bootstrap': {
      get: { summary: 'Load user, companies, settings, currencies, abilities', tags: ['General'] },
    },
    '/dashboard': {
      get: { summary: 'Fiscal-year dashboard KPIs and monthly chart series', tags: ['Dashboard'] },
    },
    '/customers': {
      get: { summary: 'List customers', tags: ['Customers'] },
      post: { summary: 'Create customer with billing/shipping addresses & custom fields', tags: ['Customers'] },
    },
    '/customers/{id}': {
      get: { summary: 'Get customer details', tags: ['Customers'] },
      put: { summary: 'Update customer', tags: ['Customers'] },
      delete: { summary: 'Delete customer', tags: ['Customers'] },
    },
    '/items': {
      get: { summary: 'List items', tags: ['Items'] },
      post: { summary: 'Create item', tags: ['Items'] },
    },
    '/invoices': {
      get: { summary: 'List invoices', tags: ['Invoices'] },
      post: { summary: 'Create invoice (minor-unit cents)', tags: ['Invoices'] },
    },
    '/invoices/{id}/send': {
      post: { summary: 'Email invoice to customer & additional recipients', tags: ['Invoices'] },
    },
    '/invoices/{id}/clone': {
      post: { summary: 'Clone an invoice', tags: ['Invoices'] },
    },
    '/recurring-invoices': {
      get: { summary: 'List recurring invoice schedules', tags: ['Recurring Invoices'] },
      post: { summary: 'Create recurring invoice schedule', tags: ['Recurring Invoices'] },
    },
    '/estimates': {
      get: { summary: 'List estimates/quotes', tags: ['Estimates'] },
      post: { summary: 'Create estimate (supports dual-option quotes & project linking)', tags: ['Estimates'] },
    },
    '/estimates/{id}/convert-to-invoice': {
      post: { summary: 'Convert estimate (and selected option) into an invoice', tags: ['Estimates'] },
    },
    '/projects': {
      get: { summary: 'List projects', tags: ['Projects'] },
      post: { summary: 'Create project (supports optional 10MB PDF upload)', tags: ['Projects'] },
    },
    '/payments': {
      get: { summary: 'List payments', tags: ['Payments'] },
      post: { summary: 'Record payment and update linked invoice status', tags: ['Payments'] },
    },
    '/expenses': {
      get: { summary: 'List expenses', tags: ['Expenses'] },
      post: { summary: 'Create expense', tags: ['Expenses'] },
    },
    '/reports/sales/customers': { get: { summary: 'Sales by customer (JSON, CSV, PDF)', tags: ['Reports'] } },
    '/reports/sales/items': { get: { summary: 'Sales by item (JSON, CSV, PDF)', tags: ['Reports'] } },
    '/reports/expenses': { get: { summary: 'Expenses by category (JSON, CSV, PDF)', tags: ['Reports'] } },
    '/reports/tax-summary': { get: { summary: 'Tax summary (JSON, CSV, PDF)', tags: ['Reports'] } },
    '/reports/profit-loss': { get: { summary: 'Profit & Loss (JSON, CSV, PDF)', tags: ['Reports'] } },
    '/telemetry/nodes': {
      get: { summary: 'List telemetry agent nodes', tags: ['Telemetry'] },
      post: { summary: 'Provision telemetry node & one-time token', tags: ['Telemetry'] },
    },
    '/telemetry/heartbeat': {
      post: { summary: 'Agent heartbeat batch ingestion (Node Token)', tags: ['Telemetry'] },
    },
    '/api-keys': {
      get: { summary: 'List integration API keys', tags: ['Integrations'] },
      post: { summary: 'Create integration API key', tags: ['Integrations'] },
    },
    '/webhooks': {
      get: { summary: 'List outbound webhooks', tags: ['Integrations'] },
      post: { summary: 'Register outbound webhook', tags: ['Integrations'] },
    },
    '/zoom/settings': {
      get: { summary: 'Get Zoom integration status, non-secret configuration and capabilities', tags: ['Zoom / Meets'] },
      put: { summary: 'Save encrypted Zoom Client ID, Client Secret, Webhook Secret Token and sync preferences', tags: ['Zoom / Meets'] },
    },
    '/zoom/oauth/start': {
      post: { summary: 'Generate PKCE-protected Zoom OAuth 2.0 authorization URL', tags: ['Zoom / Meets'] },
    },
    '/zoom/settings/test': {
      post: { summary: 'Verify Zoom OAuth connection and probe feature capabilities', tags: ['Zoom / Meets'] },
    },
    '/zoom/disconnect': {
      post: { summary: 'Revoke and disconnect Zoom OAuth tokens for the active company', tags: ['Zoom / Meets'] },
    },
    '/zoom/sync': {
      post: { summary: 'Trigger manual Zoom synchronisation (meetings, recordings, transcripts, summaries, chats, contacts)', tags: ['Zoom / Meets'] },
    },
    '/zoom/meetings': {
      get: { summary: 'Search and filter upcoming and historical Zoom meetings, transcripts and AI summaries', tags: ['Zoom / Meets'] },
      post: { summary: 'Launch an instant Zoom meeting or schedule a future meeting externally', tags: ['Zoom / Meets'] },
    },
    '/zoom/meetings/{id}': {
      get: { summary: 'Get meeting details, participants, transcript, AI summary, action items and in-meeting chat', tags: ['Zoom / Meets'] },
      patch: { summary: 'Link a Zoom meeting to a Workx client/project or update notes', tags: ['Zoom / Meets'] },
    },
    '/zoom/meetings/{id}/project-brief': {
      get: { summary: 'Compile meeting transcript and AI summary brief for Colab AI project generation', tags: ['Zoom / Meets'] },
    },
    '/zoom/approvals': {
      get: { summary: 'List extracted post-meeting action items, decisions, deliverables and scope changes awaiting approval', tags: ['Zoom / Meets'] },
    },
    '/zoom/action-items/{itemId}/approve': {
      post: { summary: 'Approve an extracted action item and convert it into a Colab or local project task', tags: ['Zoom / Meets'] },
    },
    '/zoom/chats': {
      get: { summary: 'List synced Zoom Team Chat channels, direct messages and in-meeting chats', tags: ['Zoom / Meets'] },
    },
    '/zoom/contacts': {
      get: { summary: 'List internal, external and participant Zoom contacts with Workx client associations', tags: ['Zoom / Meets'] },
    },
    '/zoom/hub/items': {
      get: { summary: 'Search and filter synced Zoom Canvas docs, Hub files, notes, recordings, transcripts, whiteboards and clips', tags: ['Zoom / Meets'] },
    },
    '/zoom/hub/import': {
      post: { summary: 'Import a Zoom Canvas/Hub item by URL or File ID, or create a Hub note / upload a file export', tags: ['Zoom / Meets'] },
    },
    '/zoom/hub/items/{id}/push-to-colab': {
      post: { summary: 'Push a Zoom Canvas/Hub item or recording link into a Hookitup Colab project Files tab', tags: ['Zoom / Meets'] },
    },
    '/zoom/ai/project-brief': {
      post: { summary: 'Compile a multi-source AI project brief from selected Zoom Canvas docs, Hub files, notes, transcripts and meetings', tags: ['Zoom / Meets'] },
    },
    '/zoom/project-context': {
      get: { summary: 'Retrieve Zoom meetings and Canvas/Hub items linked to a Colab or local Workx project', tags: ['Zoom / Meets'] },
    },
  },
}


type Operation = { summary?: string; tags?: string[]; [key: string]: unknown }
const paths: Record<string, Record<string, Operation>> = baseSpec.paths
const assistantOperations: Array<[string,string,string[],string?]> = []
const add = (path:string, method:string, scopes:string[], summary?:string) => assistantOperations.push([path,method,scopes,summary])
add('/capabilities','get',[],'Discover the assistant key, its company and permissions')
add('/bootstrap','get',[],'Load session bootstrap or sanitised assistant context')
add('/dashboard','get',['dashboard:read'])
add('/company/info','get',['business:read'],'Company profile (sanitised for assistants)')
add('/current-company','get',['business:read'],'Current company profile')
for (const area of ['customers','projects','invoices','estimates','expenses','payments','items','recurring-invoices']) {
  add('/'+area,'get',[area+':read'],'List '+area)
  add('/'+area+'/{id}','get',[area+':read'],'Read '+area+' detail')
  if (!['payments','items','recurring-invoices'].includes(area)) {
    const draft = ['invoices','estimates'].includes(area) ? ' (draft only for assistant keys)' : ''
    add('/'+area,'post',[area+':create'],'Create '+area+draft)
    add('/'+area+'/{id}','put',[area+':update'],'Update '+area+draft)
  }
}
for (const area of ['invoices','estimates']) {
  add('/'+area+'/{id}/attachments','get',['documents:read',area+':read'],'List document attachments (requires both scopes)')
}
for (const area of ['units','tax-types','currencies','countries','payment-methods','categories','invoices/templates','estimates/templates']) add('/'+area,'get',['items:read'],'Read reference data')
for (const path of ['sales/customers','sales/items','expenses','tax-summary','profit-loss','ar-aging','payments','estimates-conversion','customer-360','projects-progress','meetings-activity']) add('/reports/'+path,'get',['reports:read'],'Generate report (PDF/CSV additionally requires reports:create)')
add('/zoom/meetings','get',['meets:read','calendar:read'],'List meetings; calendar-only keys receive schedule fields')
add('/zoom/meetings','post',['meets:create','calendar:create'],'Schedule meeting; instant launch requires meets:create')
add('/zoom/meetings/{id}','get',['meets:read'])
add('/zoom/meetings/{id}','patch',['meets:update','calendar:update'],'Update meeting links and notes (not reschedule)')
for (const path of ['meetings/{id}/project-brief','approvals','contacts','chats','chats/{channelId}/messages','hub/items','hub/items/{id}','project-context']) add('/zoom/'+path,'get',['meets:read'],'Read Meets '+path)
for (const path of ['/colab/projects','/colab/projects/{slug}']) add(path,'get',['colab:read','milestones:read','tasks:read','documents:read'],'Read company project workspace with scope-filtered data')
add('/colab/projects','post',['colab:create'],'Create Colab project (nested sections require milestone and task create scopes)')
add('/colab/projects/{slug}','patch',['colab:update'],'Update Colab project metadata')
add('/colab/projects/{slug}/sections','post',['milestones:create'],'Create milestone')
add('/colab/projects/{slug}/sections/{id}','patch',['milestones:update'],'Update milestone')
add('/colab/projects/{slug}/tasks','post',['tasks:create'],'Create task')
add('/colab/projects/{slug}/tasks/{id}','patch',['tasks:update'],'Update task (assistant completion does not send milestone email)')
add('/colab/projects/{slug}/tasks/{id}/subtasks','post',['tasks:create'],'Create subtask')
add('/colab/projects/{slug}/subtasks/{id}','patch',['tasks:update'],'Update subtask')
for (const path of ['files','folders']) {
  add('/colab/projects/{slug}/'+path,'post',['documents:create'],'Create '+path)
  add('/colab/projects/{slug}/'+path+'/{id}','patch',['documents:update'],'Update '+path)
}
for (const path of ['folders','files/{id}/content','files/{id}/preview']) add('/colab/projects/{slug}/'+path,'get',['documents:read'],'Read '+path)
for (const [path, method, scopes, summary] of assistantOperations) {
  const op = (paths[path] ||= {})[method] ||= {summary}
  if (summary) op.summary = summary
  op.security = [{bearerAuth:[]},{apiKeyAuth:[]}]
  op['x-assistant-scopes'] = scopes.map(s => 'assistant:'+s)
  op['x-assistant-scope-mode'] = path.endsWith('/attachments') ? 'all' : 'any'
  if (path.startsWith('/reports/')) op['x-assistant-export-scope'] = 'assistant:reports:create'
}
paths['/api-keys/scopes'] = {get:{summary:'List assistant permission catalog (admin session only)',tags:['Integrations']}}
paths['/api-keys'].post.requestBody = {required:true,content:{'application/json':{schema:{type:'object',required:['name','scopes'],properties:{name:{type:'string'},profile:{type:'string',enum:['assistant','legacy'],default:'legacy'},scopes:{type:'array',items:{type:'string'}},expires_at:{type:'string',format:'date-time'}}}}}}
paths['/auth/login'].post.security = []
paths['/capabilities'].get.security = [{apiKeyAuth:[]},{bearerAuth:[]}]
paths['/capabilities'].get.description = 'Assistant key only; a JWT session or legacy key cannot use this operation.'
for (const [path, methods] of Object.entries(paths)) {
  for (const [method, op] of Object.entries(methods)) {
    // Legacy billing methods retain key auth, irrespective of assistant availability.
    if (/^\/(customers|invoices|estimates|payments|items|recurring-invoices)(\/|$)/.test(path) && !op.security) op.security = [{bearerAuth:[]},{apiKeyAuth:[]}]
    op.responses ||= {'200':{description:'Success'},'201':{description:'Created'},'401':{description:'Invalid or expired authentication'},'403':{description:'Insufficient role, scope or company access'},'422':{description:'Invalid request'}}
    const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(m=>({name:m[1],in:'path',required:true,schema:{type:'string'}}))
    if (path.startsWith('/reports/')) parameters.push({name:'format',in:'query',required:false,schema:{type:'string'}})
    if (parameters.length) op.parameters = parameters
  }
}
export const openApiSpec = {...baseSpec, paths, 'x-assistant-modules':assistantModules}

export const openapiRouter = Router()

openapiRouter.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec)
})

openapiRouter.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, {
  customSiteTitle: 'workx API Documentation',
}))
