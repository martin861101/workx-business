import type { AuthRequest } from './auth'

// Assistant scopes are intentionally distinct from existing integration scopes.
// No wildcard or generic write permission is accepted for assistant keys.
export const assistantModules = [
  { id: 'dashboard', label: 'Dashboard & analytics', actions: ['read'] },
  { id: 'customers', label: 'Customers', actions: ['read','create','update'] },
  { id: 'projects', label: 'Projects', actions: ['read','create','update'] },
  { id: 'milestones', label: 'Milestones', actions: ['read','create','update'] },
  { id: 'tasks', label: 'Tasks', actions: ['read','create','update'] },
  { id: 'invoices', label: 'Invoices', actions: ['read','create','update'], note: 'Draft only for writes' },
  { id: 'estimates', label: 'Quotations', actions: ['read','create','update'], note: 'Draft only for writes' },
  { id: 'payments', label: 'Payments', actions: ['read'] },
  { id: 'expenses', label: 'Expenses', actions: ['read','create','update'] },
  { id: 'calendar', label: 'Calendar', actions: ['read','create','update'], note: 'Zoom calendar; update links/notes only' },
  { id: 'colab', label: 'Colab', actions: ['read','create','update'] },
  { id: 'meets', label: 'Meets', actions: ['read','create','update'] },
  { id: 'reports', label: 'Reports', actions: ['read','create'], note: 'Create = generate PDF/CSV' },
  { id: 'documents', label: 'Documents', actions: ['read','create','update'], note: 'Colab files/folders; billing attachments read only' },
  { id: 'business', label: 'Business profile', actions: ['read'] },
  { id: 'items', label: 'Items & reference data', actions: ['read'] },
  { id: 'recurring-invoices', label: 'Recurring invoices', actions: ['read'] },
  { id: 'users', label: 'User management', actions: [] },
  { id: 'security', label: 'Security settings', actions: [] },
  { id: 'credentials', label: 'Credentials', actions: [] },
]
export const assistantScopes = new Set(assistantModules.flatMap(m => m.actions.map(a => 'assistant:' + m.id + ':' + a)))
export const isAssistantKey = (req: AuthRequest) => Boolean(req.apiKey?.scopes.some(s => typeof s === 'string' && s.startsWith('assistant:')))
export const hasAssistantScope = (req: AuthRequest, scope: string) => Boolean(req.apiKey?.scopes.includes('assistant:' + scope))

// Exact methods and paths, not prefix matching. A newly added route is denied until reviewed.
export function assistantAllowed(req: AuthRequest): boolean {
  const method = req.method === 'HEAD' ? 'GET' : req.method
  const path = req.path.replace(/\/$/, '')
  const has = (s: string) => hasAssistantScope(req, s)
  if (req.user?.role !== 'super admin' && req.user?.role !== 'company admin') return false
  if (!req.apiKey?.scopes.every(s => assistantScopes.has(s))) return false
  if (/%|\\|\/\/|\.\./.test(path)) return false
  if (method === 'GET' && ['/bootstrap','/capabilities'].includes(path)) return true
  if (method === 'GET' && path === '/dashboard') return has('dashboard:read')
  if (method === 'GET' && ['/company/info','/current-company'].includes(path)) return has('business:read')
  const resource = /^\/(customers|projects|invoices|estimates|expenses|payments|items|recurring-invoices)(?:\/(\d+))?$/.exec(path)
  if (resource) {
    const [, area, id] = resource
    if (method === 'GET') return has(area + ':read')
    if (['payments','items','recurring-invoices'].includes(area)) return false
    if (method === 'POST' && !id) return has(area + ':create')
    if (method === 'PUT' && id) return has(area + ':update')
    return false
  }
  if (method === 'GET' && /^\/(invoices|estimates)\/\d+\/attachments$/.test(path)) {
    return has('documents:read') && has(path.split('/')[1] + ':read')
  }
  if (method === 'GET' && ['/items','/units','/tax-types','/currencies','/countries','/payment-methods','/categories','/invoices/templates','/estimates/templates'].includes(path)) return has('items:read')
  if (method === 'GET' && /^\/reports\/(sales\/(customers|items)|expenses|tax-summary|profit-loss|ar-aging|payments|estimates-conversion|customer-360|projects-progress|meetings-activity)$/.test(path)) {
    return has('reports:read') && (!['pdf','csv'].includes(String(req.query?.format)) || has('reports:create'))
  }
  if (method === 'GET' && path === '/zoom/meetings') return has('meets:read') || has('calendar:read')
  if (method === 'POST' && path === '/zoom/meetings') return req.body?.mode === 'instant' ? has('meets:create') : has('calendar:create') || has('meets:create')
  if (/^\/zoom\/meetings\/\d+$/.test(path)) {
    if (method === 'GET') return has('meets:read')
    if (method === 'PATCH') return has('meets:update') || has('calendar:update')
  }
  if (method === 'GET' && /^\/zoom\/(meetings\/\d+\/project-brief|approvals|contacts|chats(?:\/\d+\/messages)?|hub\/items(?:\/\d+)?|project-context)$/.test(path)) return has('meets:read')
  if (method === 'GET' && path === '/colab/projects') return has('colab:read') || has('milestones:read') || has('tasks:read') || has('documents:read')
  if (method === 'POST' && path === '/colab/projects') return has('colab:create')
  const colab = /^\/colab\/projects\/[a-zA-Z0-9_-]+(?:\/(.*))?$/.exec(path)
  if (colab) {
    const sub = colab[1]
    if (!sub) {
      if (method === 'GET') return has('colab:read') || has('milestones:read') || has('tasks:read') || has('documents:read')
      if (method === 'PATCH') return has('colab:update')
      return false
    }
    if (sub === 'sections' && method === 'POST') return has('milestones:create')
    if (/^sections\/\d+$/.test(sub) && method === 'PATCH') return has('milestones:update')
    if ((sub === 'tasks' || /^tasks\/\d+\/subtasks$/.test(sub)) && method === 'POST') return has('tasks:create')
    if (/^(tasks|subtasks)\/\d+$/.test(sub) && method === 'PATCH') return has('tasks:update')
    if (['files','folders'].includes(sub) && method === 'POST') return has('documents:create')
    if (/^(files|folders)\/\d+$/.test(sub) && method === 'PATCH') return has('documents:update')
    if (method === 'GET' && (sub === 'folders' || /^files\/\d+\/(content|preview)$/.test(sub))) return has('documents:read')
  }
  return false
}
