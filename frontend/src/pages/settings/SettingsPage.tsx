import React, { useEffect, useState } from 'react'
import {
  Palette,
  User as UserIcon,
  Building2,
  Sliders,
  Mail,
  Key,
  Database,
  Tags,
  Plus,
  Trash2,
  Send,
  ExternalLink,
  Copy,
  Sun,
  Moon,
  Monitor,
  Sparkles,
  Link2,
  CheckCircle2,
  AlertCircle,
  Unplug,
  RefreshCw,
  FileText,
  Video,
  Plug,
  Cloud,
  CreditCard,
  ArrowLeft,
  ArrowRight,
  Cpu,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useTheme, APP_THEMES, THEME_PALETTES, ColorMode } from '../../context/ThemeContext'
import { useToast } from '../../context/ToastContext'
import { Button, Card, Input, PageHeader, Select, Textarea } from '../../components/ui/Primitives'

import { CompanyControls } from './CompanyControls'
import { BackupSettingsPanel } from './BackupSettingsPanel'
import { PdfThemeBuilderPanel } from './PdfThemeBuilderPanel'
import { ZoomSettingsPanel } from './ZoomSettingsPanel'

type IntegrationSpace =
  | 'colab'
  | 'zoom'
  | 'smtp'
  | 'colabKeys'
  | 'storage'
  | 'paystack'
  | 'apiKeys'

type SettingsTab =
  | 'colabKeys' | 'banking' | 'paystack' | 'storage' | 'access'
  | 'appearance'
  | 'account'
  | 'company'
  | 'preferences'
  | 'templates'
  | 'pdfTheme'
  | 'smtp'
  | 'catalogs'
  | 'integrations'
  | 'colab'
  | 'zoom'
  | 'companies'
  | 'backups'

const LEGACY_INTEGRATION_TABS: Record<string, IntegrationSpace> = {
  colab: 'colab',
  zoom: 'zoom',
  smtp: 'smtp',
  colabKeys: 'colabKeys',
  storage: 'storage',
  paystack: 'paystack',
}

const TABS: Array<{ id: SettingsTab; label: string; icon: any }> = [
  { id: 'appearance', label: 'Appearance & Theme', icon: Palette },
  { id: 'account', label: 'Account', icon: UserIcon },
  { id: 'company', label: 'Company Info', icon: Building2 },
  { id: 'preferences', label: 'Preferences & Numbering', icon: Sliders },
  { id: 'templates', label: 'Email & Public Links', icon: Sparkles },
  { id: 'pdfTheme', label: 'PDF Theme Builder', icon: FileText },
  { id: 'banking', label: 'Banking Details', icon: Building2 },
  { id: 'access', label: 'Project Permissions', icon: UserIcon },
  { id: 'catalogs', label: 'Taxes, Methods & Custom Fields', icon: Tags },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'backups', label: 'Database Backups', icon: Database },
]

export function SettingsPage({
  initialTab,
  initialIntegration,
}: {
  initialTab?: SettingsTab
  initialIntegration?: IntegrationSpace
}) {
  const {
    user,
    currentCompany,
    companies,
    currencies,
    globalSettings,
    companySettings,
    colabStatus,
    zoomStatus,
    refreshBootstrap,
  } = useAuth()
  const { theme, mode, appTheme, setTheme, setMode, setAppTheme } = useTheme()
  const toast = useToast()
  const owner=user?.role==='super admin'
  const manager=owner||user?.role==='company admin'
  const [scopes,setScopes]=useState<string[]>([])
  const [keyProfile,setKeyProfile]=useState<'assistant'|'legacy'>('assistant')
  const [assistantModules,setAssistantModules]=useState<{id:string;label:string;actions:string[];note?:string}[]>([])
  const resolveInitialTab = (t?: SettingsTab): SettingsTab =>
    t && LEGACY_INTEGRATION_TABS[t] ? 'integrations' : t || 'appearance'
  const resolveInitialSpace = (
    t?: SettingsTab,
    space?: IntegrationSpace
  ): IntegrationSpace | null => space || (t ? LEGACY_INTEGRATION_TABS[t] || null : null)
  const [tab, setTab] = useState<SettingsTab>(resolveInitialTab(initialTab))
  const [activeIntegration, setActiveIntegration] = useState<IntegrationSpace | null>(
    resolveInitialSpace(initialTab, initialIntegration)
  )
  const [integrationStatusSummary, setIntegrationStatusSummary] = useState<{
    colabMailConfigured?: boolean
    colabGeminiConfigured?: boolean
    r2Configured?: boolean
    paystackConfigured?: boolean
  }>({})

  // Account
  const [acc, setAcc] = useState({ name: '', email: '', phone: '', password: '' })
  // Company Info
  const [compForm, setCompForm] = useState<any>({
    name: '',
    logo_url: '',
    address: { address_street_1: '', address_street_2: '', city: '', state: '', zip: '', phone: '' },
  })
  // Preferences
  const [prefs, setPrefs] = useState<Record<string, string>>({})
  // SMTP
  const [smtp, setSmtp] = useState<any>({
    mail_host: '',
    mail_port: 587,
    mail_username: '',
    mail_password: '',
    has_password: false,
    mail_encryption: 'tls',
    from_mail: '',
    from_name: '',
    source: 'default',
  })
  const [testEmail, setTestEmail] = useState('')
  // Catalogs
  const [taxes, setTaxes] = useState<any[]>([])
  const [newTax, setNewTax] = useState({ name: '', percent: '' })
  const [methods, setMethods] = useState<any[]>([])
  const [newMethod, setNewMethod] = useState('')
  const [categories, setCategories] = useState<any[]>([])
  const [newCat, setNewCat] = useState('')
  const [customFields, setCustomFields] = useState<any[]>([])
  const [newCf, setNewCf] = useState({ name: '', model_type: 'Customer', type: 'Input' })
  // Integrations
  const [apiKeys, setApiKeys] = useState<any[]>([])
  const [newKeyName, setNewKeyName] = useState('')
  const [createdKeyPlain, setCreatedKeyPlain] = useState<string | null>(null)
  const [webhooks, setWebhooks] = useState<any[]>([])
  const [newHook, setNewHook] = useState({ name: '', url: '', secret:'' })
  // Companies
  const [newCompName, setNewCompName] = useState('')
  // Live Email Template Preview
  const [emailPreviewHtml, setEmailPreviewHtml] = useState('')
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const [previewDocType, setPreviewDocType] = useState<'invoice' | 'estimate' | 'payment'>('invoice')
  // Hookitup Colab Integration
  const [colabForm, setColabForm] = useState<{
    enabled: boolean
    baseUrl: string
    apiKey: string
    hasApiKey: boolean
    keyPrefix: string | null
    keyName: string | null
    scopes: string[]
    projectSlug: string | null
    lastStatus: string | null
    lastError: string | null
    lastTestedAt: string | null
  }>({
    enabled: false,
    baseUrl: '',
    apiKey: '',
    hasApiKey: false,
    keyPrefix: null,
    keyName: null,
    scopes: [],
    projectSlug: null,
    lastStatus: null,
    lastError: null,
    lastTestedAt: null,
  })
  const [colabTesting, setColabTesting] = useState(false)
  const [colabSaving, setColabSaving] = useState(false)
  const [colabTestResult, setColabTestResult] = useState<any>(null)

  useEffect(() => {
    setTab(resolveInitialTab(initialTab))
    setActiveIntegration(resolveInitialSpace(initialTab, initialIntegration))
  }, [initialTab, initialIntegration])

  useEffect(() => {
    if (user) setAcc({ name: user.name || '', email: user.email || '', phone: user.phone || '', password: '' })
  }, [user])

  useEffect(() => {
    if (!currentCompany || !manager) return
    api.get('/company/info').then((res) => {
      const c = res.data.company
      setCompForm({
        name: c.name || '',
        logo_url: c.logo_url || '',
        address: c.address || { address_street_1: '', address_street_2: '', city: '', state: '', zip: '', phone: '' },
      })
    })
    api.get('/company/settings').then((res) => setPrefs(res.data || {}))
    api.get(`/mail/companies/${currentCompany.id}/smtp`).then((res) => setSmtp(res.data))
    api.get('/tax-types').then((res) => setTaxes(res.data.data || []))
    api.get('/payment-methods').then((res) => setMethods(res.data.data || []))
    api.get('/categories').then((res) => setCategories(res.data.data || []))
    api.get('/custom-fields').then((res) => setCustomFields(res.data.data || []))
    api.get('/api-keys').then((res) => setApiKeys(res.data.data || []))
    api.get('/api-keys/scopes').then((res)=>setAssistantModules(res.data.data || [])).catch(()=>setAssistantModules([]))
    api.get('/webhooks').then((res) => setWebhooks(res.data.data || []))
    api.get('/colab/settings').then((res) => {
      const d = res.data.data
      if (d) {
        setColabForm({
          enabled: Boolean(d.enabled),
          baseUrl: d.baseUrl || '',
          apiKey: '',
          hasApiKey: Boolean(d.hasApiKey),
          keyPrefix: d.keyPrefix || null,
          keyName: d.keyName || null,
          scopes: d.scopes || [],
          projectSlug: d.projectSlug || null,
          lastStatus: d.lastStatus || null,
          lastError: d.lastError || null,
          lastTestedAt: d.lastTestedAt || null,
        })
      }
    }).catch(() => {})
    api.get('/credentials').then((res) => {
      const list = res.data?.data || []
      setIntegrationStatusSummary((prev) => ({
        ...prev,
        paystackConfigured: list.some((k: any) => k.name === 'paystack'),
      }))
    }).catch(() => {})
    api.get('/colab/integrations').then((res) => {
      const d = res.data || {}
      setIntegrationStatusSummary((prev) => ({
        ...prev,
        colabMailConfigured: Boolean(d.smtp_host || d.smtpConfigured),
        colabGeminiConfigured: Boolean(d.has_gemini_key || d.geminiConfigured),
      }))
    }).catch(() => {})
    api.get('/colab/storage').then((res) => {
      const d = res.data || {}
      setIntegrationStatusSummary((prev) => ({
        ...prev,
        r2Configured: Boolean(d.configured || (d.account && d.bucket)),
      }))
    }).catch(() => {})
  }, [currentCompany?.id])

  useEffect(() => {
    if (tab !== 'templates' || !currentCompany) return
    const bodyKey =
      previewDocType === 'invoice'
        ? 'invoice_mail_body'
        : previewDocType === 'estimate'
        ? 'estimate_mail_body'
        : 'payment_mail_body'
    const btnLabel =
      previewDocType === 'invoice'
        ? 'View Invoice'
        : previewDocType === 'estimate'
        ? 'View Estimate'
        : 'View Payment'
    const sampleBody = (
      prefs[bodyKey] ||
      `You have received a new ${previewDocType} from <b>{COMPANY_NAME}</b>.<br>Please download using the button below.`
    ).replace(/\{COMPANY_NAME\}/g, currentCompany.name || 'Hookitup Solutions')

    const controller = new AbortController()
    setEmailPreviewHtml('')
    setPreviewFailed(false)
    const timer = setTimeout(() => {
      api
        .post('/mail/template-preview', {
          body: sampleBody,
          button_text: btnLabel,
          overrides: {
            email_template_preset: prefs.email_template_preset || 'crater_classic',
            email_primary_color: prefs.email_primary_color || '#5851D8',
            email_background_color: prefs.email_background_color || '#f8fafc',
            email_button_radius: prefs.email_button_radius || '3px',
            email_show_logo: prefs.email_show_logo || 'YES',
            email_footer_text: prefs.email_footer_text || 'Hookitup Solutions',
            email_footer_url: prefs.email_footer_url,
          },
        }, { signal: controller.signal })
        .then(({ data }) => {
          if (controller.signal.aborted) return
          if (typeof data?.html === 'string' && data.html.trim()) setEmailPreviewHtml(data.html)
          else setPreviewFailed(true)
        })
        .catch(() => {
          if (!controller.signal.aborted) setPreviewFailed(true)
        })
    }, 180)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    tab,
    currentCompany?.id,
    currentCompany?.name,
    previewDocType,
    previewAttempt,
    prefs.email_template_preset,
    prefs.email_primary_color,
    prefs.email_background_color,
    prefs.email_button_radius,
    prefs.email_show_logo,
    prefs.email_footer_text,
    prefs.email_footer_url,
    prefs.invoice_mail_body,
    prefs.estimate_mail_body,
    prefs.payment_mail_body,
  ])

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    await api.put('/me', acc)
    await refreshBootstrap()
    toast.success('Account updated')
  }

  const saveCompanyInfo = async (e: React.FormEvent) => {
    e.preventDefault()
    await api.put('/company', { name: compForm.name, address: compForm.address })
    await refreshBootstrap()
    toast.success('Company info updated')
  }

  const uploadLogo = async (file?: File | null) => {
    if (!file) return
    const fd = new FormData()
    fd.append('company_logo', file)
    const res = await api.post('/company/upload-logo', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
    setCompForm((f: any) => ({ ...f, logo_url: res.data.logo_url }))
    toast.success('Company logo updated')
  }

  const savePrefs = async (e: React.FormEvent) => {
    e.preventDefault()
    await api.post('/company/settings', { settings: prefs })
    await refreshBootstrap()
    toast.success('Preferences saved')
  }

  const saveSmtp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentCompany) return
    await api.put(`/mail/companies/${currentCompany.id}/smtp`, smtp)
    toast.success('Company SMTP saved')
    api.get(`/mail/companies/${currentCompany.id}/smtp`).then((res) => setSmtp(res.data))
  }

  const sendTestSmtp = async () => {
    if (!currentCompany || !testEmail) return
    try {
      await api.post(`/mail/companies/${currentCompany.id}/smtp/test`, {
        to: testEmail,
        subject: `workx SMTP Test (${currentCompany.name})`,
        message: 'Your per-company SMTP configuration is working!',
      })
      toast.success('Test email sent!')
    } catch (err: any) {
      toast.error('SMTP test failed', err?.response?.data?.message || err.message)
    }
  }

  const createApiKey = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!scopes.length) { toast.error('Select at least one permission'); return }
    const res = await api.post('/api-keys', { name: newKeyName, scopes, profile:keyProfile })
    setCreatedKeyPlain(res.data.plain_key)
    setNewKeyName('')
    setScopes([])
    api.get('/api-keys').then((r) => setApiKeys(r.data.data || []))
    toast.success('API Key generated')
  }

  const createWebhook = async (e: React.FormEvent) => {
    e.preventDefault()
    await api.post('/webhooks', { ...newHook, events: ['*'] })
    setNewHook({ name: '', url: '', secret:'' })
    api.get('/webhooks').then((r) => setWebhooks(r.data.data || []))
    toast.success('Webhook added')
  }

  const testColab = async () => {
    setColabTesting(true)
    setColabTestResult(null)
    try {
      const res = await api.post('/colab/settings/test', {
        baseUrl: colabForm.baseUrl,
        apiKey: colabForm.apiKey || undefined,
      })
      setColabTestResult({ ok: true, ...res.data })
      toast.success('Hookitup Colab connection verified!')
    } catch (err: any) {
      const msg = err?.response?.data?.message || err.message
      setColabTestResult({ ok: false, message: msg })
      toast.error('Colab connection failed', msg)
    } finally {
      setColabTesting(false)
    }
  }

  const saveColab = async (e: React.FormEvent) => {
    e.preventDefault()
    setColabSaving(true)
    try {
      const res = await api.put('/colab/settings', {
        enabled: colabForm.enabled,
        baseUrl: colabForm.baseUrl,
        apiKey: colabForm.apiKey || undefined,
      })
      const d = res.data.data
      setColabForm((prev) => ({
        ...prev,
        enabled: Boolean(d.enabled),
        baseUrl: d.baseUrl || prev.baseUrl,
        apiKey: '',
        hasApiKey: Boolean(d.hasApiKey),
        keyPrefix: d.keyPrefix || null,
        keyName: d.keyName || null,
        scopes: d.scopes || [],
        projectSlug: d.projectSlug || null,
        lastStatus: d.lastStatus || null,
        lastError: d.lastError || null,
        lastTestedAt: d.lastTestedAt || null,
      }))
      await refreshBootstrap()
      toast.success(d.connected ? 'Hookitup Colab connected!' : 'Colab settings saved')
    } catch (err: any) {
      toast.error('Save failed', err?.response?.data?.message || err.message)
    } finally {
      setColabSaving(false)
    }
  }

  const disconnectColab = async () => {
    if (!confirm('Disconnect Hookitup Colab and switch to Standalone Mode for this company?')) return
    try {
      const res = await api.delete('/colab/settings')
      const d = res.data.data
      setColabForm({
        enabled: false,
        baseUrl: d?.baseUrl || '',
        apiKey: '',
        hasApiKey: false,
        keyPrefix: null,
        keyName: null,
        scopes: [],
        projectSlug: null,
        lastStatus: 'disconnected',
        lastError: null,
        lastTestedAt: null,
      })
      setColabTestResult(null)
      await refreshBootstrap()
      toast.success('Switched to Standalone Mode')
    } catch (err: any) {
      toast.error('Disconnect failed', err?.response?.data?.message || err.message)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle="Configure appearance, billing preferences, and unified external integrations" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-3 p-2.5 sm:p-3 lg:sticky lg:top-24">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible no-scrollbar">
            {TABS.filter(t=>owner|| (manager?!['companies','backups'].includes(t.id):['appearance','account'].includes(t.id))).map((t) => {
              const Icon = t.icon
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id)
                    if (t.id === 'integrations') setActiveIntegration(null)
                  }}
                  className={`lg:w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-left whitespace-nowrap lg:whitespace-normal shrink-0 transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
                    active
                      ? 'bg-brand-soft text-brand-soft shadow-[inset_0_0_0_1px_var(--brand-ring)]'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand' : 'text-slate-400 dark:text-slate-500'}`} />
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>
        </Card>

        <div className="lg:col-span-9 space-y-6 min-w-0">
          {manager && (tab === 'banking' || tab === 'access') && (
            <CompanyControls key={`${currentCompany?.id}-${tab}`} panel={tab} />
          )}
          {tab === 'appearance' && (
            <Card className="p-6 space-y-6">
              <div>
                <h3 className="text-base font-bold">App Theme</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose the visual theme for the Login screen and Dashboard. Themes can only be changed here in Settings.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mt-4 max-w-2xl">
                  {APP_THEMES.map((t) => {
                    const active = appTheme === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setAppTheme(t.id, true, manager ? 'global' : 'user')}
                        className={`flex items-center gap-3.5 p-4 rounded-2xl border text-left transition cursor-pointer ${
                          active
                            ? 'border-brand bg-brand-soft shadow-sm'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {t.id === 'graffiti' ? (
                          <span
                            className="w-12 h-10 rounded-xl shrink-0 border border-fuchsia-400/50 relative overflow-hidden"
                            style={{
                              background:
                                'linear-gradient(135deg, #090b12 0%, #1d1135 45%, #a855f7 78%, #00f0ff 100%)',
                              boxShadow: '0 0 12px rgba(168, 85, 247, 0.4)',
                            }}
                          />
                        ) : (
                          <span
                            className="w-12 h-10 rounded-xl shrink-0 border border-slate-300/80 dark:border-slate-700"
                            style={{
                              background:
                                'linear-gradient(135deg, #f8fafc 0%, #e2e8f0 52%, #5b21b6 100%)',
                            }}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold">{t.name}</span>
                            {active && (
                              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand text-white">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {t.description}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                <h3 className="text-base font-bold">Color Mode</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose light, dark, or match your system preference.
                  {appTheme === 'graffiti' && (
                    <span className="ml-1 text-purple-400">
                      (Graffiti uses its dedicated dark neon styling while preserving your Default mode preference.)
                    </span>
                  )}
                </p>
                <div className="grid grid-cols-3 gap-3 mt-4 max-w-md">
                  {([
                    { id: 'light', label: 'Light', icon: Sun },
                    { id: 'dark', label: 'Dark', icon: Moon },
                    { id: 'system', label: 'System', icon: Monitor },
                  ] as Array<{ id: ColorMode; label: string; icon: any }>).map((m) => {
                    const Icon = m.icon
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMode(m.id)}
                        className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                          mode === m.id
                            ? 'border-brand bg-brand-soft text-brand-soft'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-4 h-4" /> {m.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-base font-bold">Accent Theme Palette</h3>
                <p className="text-xs text-slate-500 mt-0.5">Changes apply instantaneously and persist to your user profile.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 mt-4">
                  {THEME_PALETTES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setTheme(p.id)}
                      className={`flex items-center gap-3 p-4 rounded-2xl border text-left transition cursor-pointer ${
                        theme === p.id
                          ? 'border-brand bg-brand-soft shadow-sm'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span className="w-7 h-7 rounded-full shrink-0 border border-black/10" style={{ backgroundColor: p.swatch }} />
                      <div>
                        <div className="text-sm font-bold">{p.name}</div>
                        <div className="text-[11px] text-slate-500">{p.description}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          )}

          {tab === 'account' && (
            <Card className="p-6">
              <form onSubmit={saveAccount} className="space-y-4 max-w-lg">
                <h3 className="text-base font-bold">Account Profile</h3>
                <Input label="Name" required value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} />
                <Input label="Email" type="email" required value={acc.email} onChange={(e) => setAcc({ ...acc, email: e.target.value })} />
                <Input label="Phone" value={acc.phone} onChange={(e) => setAcc({ ...acc, phone: e.target.value })} />
                <Input label="New Password (leave blank to keep current)" type="password" value={acc.password} onChange={(e) => setAcc({ ...acc, password: e.target.value })} />
                <Button type="submit">Save Profile</Button>
              </form>
            </Card>
          )}

          {tab === 'company' && (
            <Card className="p-6 space-y-6">
              <div className="flex items-center gap-4">
                {compForm.logo_url && (
                  <img src={compForm.logo_url} alt="Company Logo" className="h-14 w-auto rounded-lg border border-slate-200 p-1 bg-white" />
                )}
                <div>
                  <div className="text-xs font-semibold mb-1">Company Logo</div>
                  <input type="file" accept="image/*" onChange={(e) => uploadLogo(e.target.files?.[0])} className="text-xs" />
                </div>
              </div>
              <form onSubmit={saveCompanyInfo} className="space-y-4">
                <Input label="Company Name" required value={compForm.name} onChange={(e) => setCompForm({ ...compForm, name: e.target.value })} />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input label="Street 1" value={compForm.address?.address_street_1 || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, address_street_1: e.target.value } })} />
                  <Input label="Street 2" value={compForm.address?.address_street_2 || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, address_street_2: e.target.value } })} />
                  <Input label="City" value={compForm.address?.city || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, city: e.target.value } })} />
                  <Input label="State" value={compForm.address?.state || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, state: e.target.value } })} />
                  <Input label="Zip" value={compForm.address?.zip || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, zip: e.target.value } })} />
                  <Input label="Phone" value={compForm.address?.phone || ''} onChange={(e) => setCompForm({ ...compForm, address: { ...compForm.address, phone: e.target.value } })} />
                </div>
                <Button type="submit">Save Company Info</Button>
              </form>
            </Card>
          )}

          {tab === 'preferences' && (
            <Card className="p-6">
              <form onSubmit={savePrefs} className="space-y-4">
                <h3 className="text-base font-bold">Preferences & Document Numbering</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Select label="Currency" value={prefs.currency || '4'} onChange={(e) => setPrefs({ ...prefs, currency: e.target.value })}>
                    {currencies.map((c) => <option key={c.id} value={String(c.id)}>{c.code} ({c.symbol})</option>)}
                  </Select>
                  <Input label="Fiscal Year" value={prefs.fiscal_year || '1-12'} onChange={(e) => setPrefs({ ...prefs, fiscal_year: e.target.value })} />
                  <Input label="Date Format" value={prefs.carbon_date_format || 'd M Y'} onChange={(e) => setPrefs({ ...prefs, carbon_date_format: e.target.value })} />
                  <Input label="Timezone" value={prefs.time_zone || 'Africa/Johannesburg'} onChange={(e) => setPrefs({ ...prefs, time_zone: e.target.value })} />
                  <Input label="Invoice Number Format" value={prefs.invoice_number_format || ''} onChange={(e) => setPrefs({ ...prefs, invoice_number_format: e.target.value })} />
                  <Input label="Estimate Number Format" value={prefs.estimate_number_format || ''} onChange={(e) => setPrefs({ ...prefs, estimate_number_format: e.target.value })} />
                  <Input label="Payment Number Format" value={prefs.payment_number_format || ''} onChange={(e) => setPrefs({ ...prefs, payment_number_format: e.target.value })} />
                  <Input label="Notification Email" value={prefs.notification_email || ''} onChange={(e) => setPrefs({ ...prefs, notification_email: e.target.value })} />
                </div>
                <Button type="submit">Save Preferences</Button>
              </form>
            </Card>
          )}

          {tab === 'templates' && (
            <form onSubmit={savePrefs} className="space-y-6">
              {/* Section A: Email Body & CSS Template */}
              <Card className="p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold">Email Template & Look/Feel</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Match Crater Classic styling or customize colors, button shape, logo, and default body copy.
                    </p>
                  </div>
                  <Button type="submit">Save Email & Link Styling</Button>
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Email Layout Preset
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {[
                      { id: 'crater_classic', name: 'Crater Classic', desc: 'Original Crater layout & CSS' },
                      { id: 'modern_card', name: 'Modern Card', desc: 'Rounded card with top bar' },
                      { id: 'branded_banner', name: 'Branded Banner', desc: 'Full colored masthead header' },
                      { id: 'minimal_clean', name: 'Minimal Clean', desc: 'Crisp editorial email' },
                    ].map((p) => {
                      const active = (prefs.email_template_preset || 'crater_classic') === p.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPrefs({ ...prefs, email_template_preset: p.id })}
                          className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                            active
                              ? 'border-brand bg-brand-soft text-brand-soft'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                          }`}
                        >
                          <div className="text-xs font-bold">{p.name}</div>
                          <div className="text-[11px] opacity-80 mt-0.5">{p.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Button & Link Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={prefs.email_primary_color || '#5851D8'}
                        onChange={(e) => setPrefs({ ...prefs, email_primary_color: e.target.value })}
                        className="h-9 w-11 rounded-lg border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={prefs.email_primary_color || '#5851D8'}
                        onChange={(e) => setPrefs({ ...prefs, email_primary_color: e.target.value })}
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Email Background Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={prefs.email_background_color || '#f8fafc'}
                        onChange={(e) => setPrefs({ ...prefs, email_background_color: e.target.value })}
                        className="h-9 w-11 rounded-lg border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={prefs.email_background_color || '#f8fafc'}
                        onChange={(e) => setPrefs({ ...prefs, email_background_color: e.target.value })}
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <Select
                    label="Button Corner Radius"
                    value={prefs.email_button_radius || '3px'}
                    onChange={(e) => setPrefs({ ...prefs, email_button_radius: e.target.value })}
                  >
                    <option value="3px">Crater Classic (3px)</option>
                    <option value="8px">Rounded (8px)</option>
                    <option value="999px">Pill (999px)</option>
                  </Select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Select
                    label="Show Company Logo in Email"
                    value={prefs.email_show_logo || 'YES'}
                    onChange={(e) => setPrefs({ ...prefs, email_show_logo: e.target.value })}
                  >
                    <option value="YES">Yes — Show Logo</option>
                    <option value="NO">No — Company Name Only</option>
                  </Select>
                  <Input
                    label="Email Footer Brand Text"
                    value={prefs.email_footer_text ?? 'Hookitup Solutions'}
                    onChange={(e) => setPrefs({ ...prefs, email_footer_text: e.target.value })}
                  />
                  <Input
                    label="Email Footer Brand URL"
                    placeholder={globalSettings.public_website_url}
                    value={prefs.email_footer_url ?? ''}
                    onChange={(e) => setPrefs({ ...prefs, email_footer_url: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2">
                  <div className="lg:col-span-5 space-y-3">
                    <div className="flex gap-1.5">
                      {(['invoice', 'estimate', 'payment'] as const).map((dt) => (
                        <button
                          key={dt}
                          type="button"
                          onClick={() => setPreviewDocType(dt)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                            previewDocType === dt
                              ? 'bg-brand text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {dt} Body
                        </button>
                      ))}
                    </div>
                    {previewDocType === 'invoice' && (
                      <Textarea
                        label="Default Invoice Email Body (HTML)"
                        rows={5}
                        value={prefs.invoice_mail_body || ''}
                        onChange={(e) => setPrefs({ ...prefs, invoice_mail_body: e.target.value })}
                      />
                    )}
                    {previewDocType === 'estimate' && (
                      <Textarea
                        label="Default Estimate Email Body (HTML)"
                        rows={5}
                        value={prefs.estimate_mail_body || ''}
                        onChange={(e) => setPrefs({ ...prefs, estimate_mail_body: e.target.value })}
                      />
                    )}
                    {previewDocType === 'payment' && (
                      <Textarea
                        label="Default Payment Email Body (HTML)"
                        rows={5}
                        value={prefs.payment_mail_body || ''}
                        onChange={(e) => setPrefs({ ...prefs, payment_mail_body: e.target.value })}
                      />
                    )}
                  </div>

                  <div className="lg:col-span-7 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Live Email Preview ({previewDocType})
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 h-80">
                      {emailPreviewHtml ? (
                        <iframe
                          title="Email Template Preview"
                          sandbox=""
                          srcDoc={emailPreviewHtml}
                          className="w-full h-full border-0 bg-white"
                        />
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-sm text-slate-700">
                          <p role="status">{previewFailed ? 'Couldn’t load the email preview.' : 'Loading email preview…'}</p>
                          {previewFailed && (
                            <Button type="button" variant="outline" onClick={() => setPreviewAttempt(attempt => attempt + 1)}>
                              Retry preview
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Card>

              {/* Section B: Tokenized Public Link ("Open Invoice") Look & Feel */}
              <Card className="p-6 space-y-5">
                <div>
                  <h3 className="text-base font-bold">Tokenized Public Link Page ("Open Invoice")</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customize what clients see when clicking tokenized links (<code className="font-mono">/customer/invoices/view/:token</code>).
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'crater_classic', name: 'Crater Classic', desc: 'Top accent bar + Information card' },
                    { id: 'modern_card', name: 'Modern Card', desc: 'Elevated rounded card + logo header' },
                    { id: 'branded_hero', name: 'Branded Hero', desc: 'Full colored masthead banner' },
                  ].map((p) => {
                    const active = (prefs.public_link_template || 'crater_classic') === p.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPrefs({ ...prefs, public_link_template: p.id })}
                        className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'border-brand bg-brand-soft text-brand-soft'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-bold">{p.name}</div>
                        <div className="text-[11px] opacity-80 mt-0.5">{p.desc}</div>
                      </button>
                    )
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={prefs.public_link_accent_color || '#5851D8'}
                        onChange={(e) => setPrefs({ ...prefs, public_link_accent_color: e.target.value })}
                        className="h-9 w-11 rounded-lg border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={prefs.public_link_accent_color || '#5851D8'}
                        onChange={(e) => setPrefs({ ...prefs, public_link_accent_color: e.target.value })}
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Page Background
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={prefs.public_link_bg_color || '#f8fafc'}
                        onChange={(e) => setPrefs({ ...prefs, public_link_bg_color: e.target.value })}
                        className="h-9 w-11 rounded-lg border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={prefs.public_link_bg_color || '#f8fafc'}
                        onChange={(e) => setPrefs({ ...prefs, public_link_bg_color: e.target.value })}
                        className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <Select
                    label="Show Company Logo"
                    value={prefs.public_link_show_logo || 'YES'}
                    onChange={(e) => setPrefs({ ...prefs, public_link_show_logo: e.target.value })}
                  >
                    <option value="YES">Yes</option>
                    <option value="NO">No</option>
                  </Select>
                  <Select
                    label="Show Notes"
                    value={prefs.public_link_show_notes || 'YES'}
                    onChange={(e) => setPrefs({ ...prefs, public_link_show_notes: e.target.value })}
                  >
                    <option value="YES">Yes</option>
                    <option value="NO">No</option>
                  </Select>
                  <Select
                    label="Show Powered-By Footer"
                    value={prefs.public_link_show_footer || 'YES'}
                    onChange={(e) => setPrefs({ ...prefs, public_link_show_footer: e.target.value })}
                  >
                    <option value="YES">Yes</option>
                    <option value="NO">No</option>
                  </Select>
                  <Input
                    label="Footer Brand Text"
                    value={prefs.public_link_footer_text ?? 'Hookitup Solutions'}
                    onChange={(e) => setPrefs({ ...prefs, public_link_footer_text: e.target.value })}
                  />
                  <Select
                    label="Auto-Expire Links"
                    value={prefs.automatically_expire_public_links || 'YES'}
                    onChange={(e) => setPrefs({ ...prefs, automatically_expire_public_links: e.target.value })}
                  >
                    <option value="YES">Yes</option>
                    <option value="NO">No</option>
                  </Select>
                  <Input
                    label="Link Expiry (Days)"
                    type="number"
                    value={prefs.link_expiry_days || '12'}
                    onChange={(e) => setPrefs({ ...prefs, link_expiry_days: e.target.value })}
                  />
                </div>

                {/* Live Miniature Preview of Open Invoice Page */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Live Tokenized Page Preview
                  </div>
                  <div
                    className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden"
                    style={{ backgroundColor: prefs.public_link_bg_color || '#f8fafc' }}
                  >
                    {(prefs.public_link_template || 'crater_classic') === 'branded_hero' ? (
                      <div
                        className="px-6 py-4 text-white flex items-center justify-between"
                        style={{ backgroundColor: prefs.public_link_accent_color || '#5851D8' }}
                      >
                        <div>
                          <div className="text-[10px] uppercase opacity-80">{currentCompany?.name}</div>
                          <div className="text-base font-bold">INV-000064</div>
                        </div>
                        <span className="px-3 py-1 rounded bg-white text-slate-900 text-xs font-semibold">
                          Download PDF
                        </span>
                      </div>
                    ) : (
                      <div
                        className="h-3"
                        style={{ backgroundColor: prefs.public_link_accent_color || '#5851D8' }}
                      />
                    )}
                    <div className="max-w-md mx-auto p-5">
                      {(prefs.public_link_template || 'crater_classic') !== 'branded_hero' && (
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-base font-bold text-gray-900">INV-000064</span>
                          <span
                            className="px-2.5 py-1 rounded border bg-white text-xs font-medium"
                            style={{
                              borderColor: prefs.public_link_accent_color || '#5851D8',
                              color: prefs.public_link_accent_color || '#5851D8',
                            }}
                          >
                            Download PDF
                          </span>
                        </div>
                      )}
                      <div
                        className={`bg-white p-4 border border-gray-200 text-xs space-y-2 text-gray-700 ${
                          (prefs.public_link_template || 'crater_classic') === 'modern_card'
                            ? 'rounded-2xl shadow-lg'
                            : 'rounded-lg shadow'
                        }`}
                      >
                        <div className="font-semibold text-sm text-gray-900 pb-2 border-b border-gray-100">
                          Invoice Information
                        </div>
                        <div className="flex justify-between"><span className="text-gray-500">From</span><span>{currentCompany?.name}</span></div>
                        <div className="flex justify-between"><span className="text-gray-500">To</span><span>Sample Client</span></div>
                        <div className="flex justify-between"><span className="text-gray-500">Paid status</span><span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">PAID</span></div>
                        <div className="flex justify-between font-bold text-gray-900 pt-1 border-t border-gray-100"><span>Total</span><span>R 13,600.00</span></div>
                      </div>
                      {(prefs.public_link_show_footer || 'YES') !== 'NO' && (
                        <div className="text-center text-[11px] text-gray-500 mt-3">
                          Powered by <span className="font-semibold" style={{ color: prefs.public_link_accent_color || '#5851D8' }}>{prefs.public_link_footer_text || 'Hookitup Solutions'}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            </form>
          )}

          {manager && tab === 'pdfTheme' && (
            <PdfThemeBuilderPanel key={currentCompany?.id} />
          )}

          {tab === 'catalogs' && (
            <div className="space-y-6">
              <Card className="p-6 space-y-3">
                <h3 className="text-sm font-bold">Tax Types</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1"><Input placeholder="Tax name (e.g. VAT)" value={newTax.name} onChange={(e) => setNewTax({ ...newTax, name: e.target.value })} /></div>
                  <div className="sm:w-28"><Input placeholder="%" type="number" step="0.01" value={newTax.percent} onChange={(e) => setNewTax({ ...newTax, percent: e.target.value })} /></div>
                  <Button type="button" onClick={async () => {
                    await api.post('/tax-types', newTax)
                    setNewTax({ name: '', percent: '' })
                    api.get('/tax-types').then((r) => setTaxes(r.data.data || []))
                  }}>Add</Button>
                </div>
                {taxes.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 text-sm py-2 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span className="tabular-nums">{t.name} ({t.percent}%)</span>
                    <button type="button" aria-label={`Delete ${t.name}`} onClick={async () => { await api.delete(`/tax-types/${t.id}`); setTaxes(taxes.filter((x) => x.id !== t.id)) }} className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
              </Card>

              <Card className="p-5 sm:p-6 space-y-3">
                <h3 className="text-sm font-bold">Payment Methods</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1"><Input placeholder="Method name (e.g. EFT)" value={newMethod} onChange={(e) => setNewMethod(e.target.value)} /></div>
                  <Button type="button" onClick={async () => {
                    await api.post('/payment-methods', { name: newMethod })
                    setNewMethod('')
                    api.get('/payment-methods').then((r) => setMethods(r.data.data || []))
                  }}>Add</Button>
                </div>
                {methods.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-2 text-sm py-2 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span>{m.name}</span>
                    <button type="button" aria-label={`Delete ${m.name}`} onClick={async () => { await api.delete(`/payment-methods/${m.id}`); setMethods(methods.filter((x) => x.id !== m.id)) }} className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
              </Card>

              <Card className="p-5 sm:p-6 space-y-3">
                <h3 className="text-sm font-bold">Expense Categories</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1"><Input placeholder="Category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} /></div>
                  <Button type="button" onClick={async () => {
                    await api.post('/categories', { name: newCat })
                    setNewCat('')
                    api.get('/categories').then((r) => setCategories(r.data.data || []))
                  }}>Add</Button>
                </div>
                {categories.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 text-sm py-2 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span>{c.name}</span>
                    <button type="button" aria-label={`Delete ${c.name}`} onClick={async () => { await api.delete(`/categories/${c.id}`); setCategories(categories.filter((x) => x.id !== c.id)) }} className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
              </Card>

              <Card className="p-5 sm:p-6 space-y-3">
                <h3 className="text-sm font-bold">Custom Fields</h3>
                <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                  <div className="flex-1 min-w-[180px]"><Input placeholder="Field Name" value={newCf.name} onChange={(e) => setNewCf({ ...newCf, name: e.target.value })} /></div>
                  <div className="sm:w-40">
                    <Select value={newCf.model_type} onChange={(e) => setNewCf({ ...newCf, model_type: e.target.value })}>
                      <option value="Customer">Customer</option>
                      <option value="Invoice">Invoice</option>
                      <option value="Estimate">Estimate</option>
                    </Select>
                  </div>
                  <Button type="button" onClick={async () => {
                    await api.post('/custom-fields', newCf)
                    setNewCf({ name: '', model_type: 'Customer', type: 'Input' })
                    api.get('/custom-fields').then((r) => setCustomFields(r.data.data || []))
                  }}>Add Field</Button>
                </div>
                {customFields.map((cf) => (
                  <div key={cf.id} className="flex items-center justify-between gap-2 text-sm py-2 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span className="min-w-0 break-words"><strong>{cf.label}</strong> ({cf.model_type}) · <code className="font-mono text-xs">{cf.slug}</code></span>
                    <button type="button" aria-label={`Delete ${cf.label}`} onClick={async () => { await api.delete(`/custom-fields/${cf.id}`); setCustomFields(customFields.filter((x) => x.id !== cf.id)) }} className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/35 text-rose-500 transition-colors cursor-pointer shrink-0"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
              </Card>
            </div>
          )}

          {manager && tab === 'integrations' && (() => {
            const activeApiKeyCount = apiKeys.filter((k) => !k.revoked_at).length
            const spaces: Array<{
              id: IntegrationSpace
              name: string
              category: string
              description: string
              icon: any
              accent: string
              connected: boolean
              statusLabel: string
            }> = [
              {
                id: 'colab',
                name: 'Hookitup Colab',
                category: 'Projects & Client Portal',
                description: 'Connect your Hookitup Colab instance and API key for client workspaces, folders, chat & portals.',
                icon: Link2,
                accent: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
                connected: Boolean(colabForm.enabled && colabForm.hasApiKey) || colabStatus.connected,
                statusLabel: Boolean(colabForm.enabled && colabForm.hasApiKey) || colabStatus.connected ? 'Connected' : 'Standalone',
              },
              {
                id: 'zoom',
                name: 'Zoom Meetings & Hub',
                category: 'Video & AI Notes',
                description: 'OAuth credentials, webhook secrets, scheduled meetings, recordings, transcripts & Hub assets.',
                icon: Video,
                accent: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
                connected: Boolean(zoomStatus.connected),
                statusLabel: zoomStatus.connected ? 'Connected' : 'Not connected',
              },
              {
                id: 'smtp',
                name: 'Company Mail & SMTP',
                category: 'Email Delivery',
                description: 'Per-company SMTP host, TLS/SSL credentials and test email delivery for invoices and notifications.',
                icon: Mail,
                accent: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
                connected: Boolean(smtp.source === 'saved' && smtp.mail_host),
                statusLabel: smtp.source === 'saved' && smtp.mail_host ? 'Configured' : 'Not configured',
              },
              {
                id: 'colabKeys',
                name: 'Colab Mail & Gemini AI',
                category: 'AI & Portal Mail',
                description: 'Configure Hookitup Colab portal SMTP credentials and Gemini API key for AI Project Builder.',
                icon: Cpu,
                accent: 'bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-400',
                connected: Boolean(integrationStatusSummary.colabGeminiConfigured || integrationStatusSummary.colabMailConfigured),
                statusLabel:
                  integrationStatusSummary.colabGeminiConfigured || integrationStatusSummary.colabMailConfigured
                    ? 'Configured'
                    : colabStatus.connected
                    ? 'Open to configure'
                    : 'Connect Colab first',
              },
              {
                id: 'storage',
                name: 'Cloudflare R2 Storage',
                category: 'Object Storage',
                description: 'Cloudflare R2 bucket credentials, access keys, and object storage migration for project files.',
                icon: Cloud,
                accent: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
                connected: Boolean(integrationStatusSummary.r2Configured),
                statusLabel: integrationStatusSummary.r2Configured ? 'Configured' : 'Local / Unconfigured',
              },
              {
                id: 'paystack',
                name: 'Paystack Payments',
                category: 'Payment Gateway',
                description: 'Paystack secret key, online invoice checkout toggle, and payment reconciliation reviews.',
                icon: CreditCard,
                accent: 'bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400',
                connected: Boolean(integrationStatusSummary.paystackConfigured || companySettings.paystack_ready === 'YES'),
                statusLabel:
                  integrationStatusSummary.paystackConfigured || companySettings.paystack_ready === 'YES'
                    ? 'Configured'
                    : 'Not configured',
              },
              {
                id: 'apiKeys',
                name: 'API Keys & Webhooks',
                category: 'Developer API',
                description: 'Workx REST API keys (X-API-Key), OpenAPI Swagger docs, and outbound webhook signing secrets.',
                icon: Key,
                accent: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
                connected: activeApiKeyCount > 0 || webhooks.length > 0,
                statusLabel: `${activeApiKeyCount} key${activeApiKeyCount === 1 ? '' : 's'} · ${webhooks.length} hook${webhooks.length === 1 ? '' : 's'}`,
              },
            ]

            const activeMeta = spaces.find((s) => s.id === activeIntegration) || null

            if (!activeIntegration) {
              return (
                <div className="space-y-5">
                  <Card className="p-5 sm:p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          <Plug className="w-4 h-4 text-brand" /> Integrations &amp; Connections
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Manage all API keys, secrets, SMTP credentials, cloud storage, and external services for {currentCompany?.name} in one place.
                        </p>
                      </div>
                      <span className="text-xs font-semibold px-3 py-1 rounded-full bg-brand-soft text-brand shrink-0">
                        {spaces.filter((s) => s.connected).length} / {spaces.length} Active
                      </span>
                    </div>
                  </Card>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {spaces.map((sp) => {
                      const Icon = sp.icon
                      return (
                        <Card
                          key={sp.id}
                          className="p-5 flex flex-col justify-between gap-4 hover:border-brand/50 transition"
                        >
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${sp.accent}`}>
                                  <Icon className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    {sp.category}
                                  </div>
                                  <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                    {sp.name}
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 border ${
                                  sp.connected
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                    : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                                }`}
                              >
                                {sp.connected && <CheckCircle2 className="w-3 h-3" />}
                                {sp.statusLabel}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                              {sp.description}
                            </p>
                          </div>

                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                            <Button size="sm" variant="outline" onClick={() => setActiveIntegration(sp.id)}>
                              Open {sp.name} <ArrowRight className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              )
            }

            return (
              <div className="space-y-5">
                {/* Active Integration Space Header + Quick Switcher */}
                <Card className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Button size="sm" variant="outline" onClick={() => setActiveIntegration(null)}>
                        <ArrowLeft className="w-4 h-4" /> All Integrations
                      </Button>
                      {activeMeta && (
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {activeMeta.name}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">{activeMeta.category}</div>
                        </div>
                      )}
                    </div>
                    {activeMeta && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                          activeMeta.connected
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                            : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {activeMeta.connected && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {activeMeta.statusLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-slate-100 dark:border-slate-800">
                    {spaces.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setActiveIntegration(sp.id)}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition ${
                          activeIntegration === sp.id
                            ? 'bg-brand text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                        }`}
                      >
                        {sp.name}
                      </button>
                    ))}
                  </div>
                </Card>

                {/* Zoom Space */}
                {activeIntegration === 'zoom' && <ZoomSettingsPanel key={`${currentCompany?.id}-zoom`} />}

                {/* Colab Mail & Gemini / Cloudflare R2 Storage / Paystack Spaces */}
                {(activeIntegration === 'colabKeys' ||
                  activeIntegration === 'storage' ||
                  activeIntegration === 'paystack') && (
                  <CompanyControls
                    key={`${currentCompany?.id}-${activeIntegration}`}
                    panel={activeIntegration}
                  />
                )}

                {/* Company Mail & SMTP Space */}
                {activeIntegration === 'smtp' && (
                  <Card className="p-6 space-y-6">
                    <div>
                      <h3 className="text-base font-bold">Per-Company SMTP ({currentCompany?.name})</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Source: <span className="font-semibold uppercase">{smtp.source}</span> · Encrypted with AES-256-GCM in PostgreSQL.
                      </p>
                    </div>
                    <form onSubmit={saveSmtp} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Input label="SMTP Host" required value={smtp.mail_host || ''} onChange={(e) => setSmtp({ ...smtp, mail_host: e.target.value })} />
                      <Input label="SMTP Port" type="number" required value={smtp.mail_port || 587} onChange={(e) => setSmtp({ ...smtp, mail_port: Number(e.target.value) })} />
                      <Input label="Username" value={smtp.mail_username || ''} onChange={(e) => setSmtp({ ...smtp, mail_username: e.target.value })} />
                      <Input label={smtp.has_password ? 'Password (saved — enter to replace)' : 'Password'} type="password" value={smtp.mail_password || ''} onChange={(e) => setSmtp({ ...smtp, mail_password: e.target.value })} />
                      {smtp.has_password && (
                        <label className="text-sm">
                          <input type="checkbox" onChange={(e) => setSmtp({ ...smtp, remove_password: e.target.checked })} /> Remove saved password on save
                        </label>
                      )}
                      {smtp.updated_at && <p className="text-sm">Last saved {new Date(smtp.updated_at).toLocaleString()}</p>}
                      <Select label="Encryption" value={smtp.mail_encryption || 'tls'} onChange={(e) => setSmtp({ ...smtp, mail_encryption: e.target.value })}>
                        <option value="ssl">SSL</option>
                        <option value="tls">TLS</option>
                        <option value="starttls">STARTTLS</option>
                      </Select>
                      <Input label="From Email" type="email" required value={smtp.from_mail || ''} onChange={(e) => setSmtp({ ...smtp, from_mail: e.target.value })} />
                      <Input label="From Name" required value={smtp.from_name || ''} onChange={(e) => setSmtp({ ...smtp, from_name: e.target.value })} />
                      <div className="sm:col-span-2">
                        <Button type="submit">Save Company SMTP</Button>
                      </div>
                    </form>

                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2 items-end">
                      <div className="flex-1 max-w-xs">
                        <Input label="Send Test Email To" type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="test@example.com" />
                      </div>
                      <Button type="button" variant="outline" onClick={sendTestSmtp}><Send className="w-4 h-4" /> Test SMTP</Button>
                    </div>
                  </Card>
                )}

                {/* API Keys & Webhooks Space */}
                {activeIntegration === 'apiKeys' && (
                  <div className="space-y-6">
                    <Card className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h3 className="text-base font-bold">External Integration API &amp; OpenAPI 3.1</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Trusted App URL: <code className="font-mono">{globalSettings.app_url}</code> · Use <code className="font-mono">X-API-Key: ctk_...</code> or Bearer token to integrate external apps. Paystack API / Bridge: <code className="font-mono">{globalSettings.app_url}/paystack-bridge</code> (Callback: <code className="font-mono">{globalSettings.paystack_callback_url}</code>).
                        </p>
                      </div>
                      <a href="/api/docs" target="_blank" rel="noreferrer">
                        <Button variant="outline"><ExternalLink className="w-4 h-4" /> Open Swagger Docs</Button>
                      </a>
                    </Card>

                    <Card className="p-6 space-y-4">
                      <h3 className="text-sm font-bold">API Keys</h3>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant={keyProfile==='assistant'?'primary':'outline'} onClick={()=>{setKeyProfile('assistant');setScopes([])}}>Assistant key</Button>
                        <Button type="button" variant={keyProfile==='legacy'?'primary':'outline'} onClick={()=>{setKeyProfile('legacy');setScopes([])}}>Legacy integration key</Button>
                      </div>
                      {keyProfile==='assistant' ? (
                        <div className="space-y-2">
                          <p className="text-xs text-slate-500">Company-scoped access for Herman and other assistants. Delete, user administration and security settings are never enabled.</p>
                          <div className="flex gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={()=>setScopes(assistantModules.filter(m=>m.actions.includes('read')).map(m=>'assistant:'+m.id+':read'))}>Select all read permissions</Button>
                            <Button type="button" size="sm" variant="outline" onClick={()=>setScopes([])}>Clear</Button>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs text-left">
                              <thead><tr className="border-b border-slate-200 dark:border-slate-700"><th className="py-2 pr-3">Module</th>{['Read','Create','Update','Delete'].map(a=><th key={a} className="px-2 py-2 text-center">{a}</th>)}</tr></thead>
                              <tbody>{assistantModules.map(m=><tr key={m.id} className="border-b border-slate-100 dark:border-slate-800">
                                <th className="py-2 pr-3 font-medium">{m.label}{m.note && <span className="block text-[11px] font-normal text-slate-500">{m.note}</span>}</th>
                                {['read','create','update','delete'].map(a=>{const scope='assistant:'+m.id+':'+a;return <td key={a} className="px-2 py-2 text-center">{m.actions.includes(a)?<label className="inline-flex flex-col items-center gap-1"><input aria-label={m.label+' '+a} type="checkbox" checked={scopes.includes(scope)} onChange={e=>setScopes(e.target.checked?[...scopes,scope]:scopes.filter(v=>v!==scope))}/>{['invoices','estimates'].includes(m.id)&&a!=='read'&&<span className="text-[10px] text-slate-500">Draft only</span>}</label>:<span className="text-slate-400">—</span>}</td>})}
                              </tr>)}</tbody>
                            </table>
                          </div>
                          {assistantModules.length===0 && <p className="text-xs text-amber-600">Permission catalog unavailable. Reload settings before creating an assistant key.</p>}
                        </div>
                      ) : <div className="grid gap-2 md:grid-cols-2 text-xs">
                        {['customers','invoices','estimates','payments','items','recurring-invoices'].flatMap(resource=>
                          ['read','write'].map(action=>resource+':'+action)).map(scope=>
                          <label key={scope}><input type="checkbox" checked={scopes.includes(scope)} onChange={e=>setScopes(e.target.checked?[...scopes,scope]:scopes.filter(s=>s!==scope))}/> {scope}</label>)}
                      </div>}
                      <form onSubmit={createApiKey} className="flex flex-col sm:flex-row gap-2 max-w-md">
                        <div className="flex-1"><Input placeholder="Key label (e.g. CRM Sync)" required value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} /></div>
                        <Button type="submit" disabled={!scopes.length}><Plus className="w-4 h-4" /> Create Key</Button>
                      </form>
                      {createdKeyPlain && (
                        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-amber-800 dark:text-amber-200">Copy this API key now (shown once):</div>
                            <code className="font-mono select-all">{createdKeyPlain}</code>
                          </div>
                          <Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(createdKeyPlain); toast.success('Copied!') }}>
                            <Copy className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      )}
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                        {apiKeys.map((k) => (
                          <div key={k.id} className="py-2.5 flex items-center justify-between">
                            <div>
                              <span className="font-semibold">{k.name}</span>
                              <span className="ml-2 font-mono text-xs text-slate-400">{k.key_prefix}...</span>
                              <span className="ml-2 text-xs text-slate-500">{k.scopes?.some((v:string)=>v.startsWith('assistant:'))?'Assistant':'Legacy'}</span>
                              <div className="text-xs text-slate-500 break-words">{k.scopes?.map((v:string)=>v.replace('assistant:','')).join(', ')}</div>
                              {k.last_used_at && <div className="text-xs text-slate-500">Last used: {new Date(k.last_used_at).toLocaleString()}</div>}
                              {k.revoked_at && <span className="ml-2 text-xs text-rose-500 font-semibold">REVOKED</span>}
                            </div>
                            {!k.revoked_at && (
                              <Button size="sm" variant="danger" onClick={async () => {
                                await api.delete(`/api-keys/${k.id}`)
                                api.get('/api-keys').then((r) => setApiKeys(r.data.data || []))
                              }}>Revoke</Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </Card>

                    <Card className="p-5 sm:p-6 space-y-4">
                      <h3 className="text-sm font-bold">Outbound Webhooks</h3>
                      <form onSubmit={createWebhook} className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap gap-2">
                        <Input placeholder="Webhook Name" required value={newHook.name} onChange={(e) => setNewHook({ ...newHook, name: e.target.value })} />
                        <Input placeholder="Signing secret" type="password" required value={newHook.secret} onChange={e=>setNewHook({...newHook,secret:e.target.value})}/>
                        <Input placeholder="https://yourapp.com/webhook" type="url" required value={newHook.url} onChange={(e) => setNewHook({ ...newHook, url: e.target.value })} />
                        <Button type="submit"><Plus className="w-4 h-4" /> Add Webhook</Button>
                      </form>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                        {webhooks.map((w) => (
                          <div key={w.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold">{w.name}</div>
                              <div className="text-xs text-slate-400 break-all">{w.url}</div>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <Button size="sm" variant="outline" onClick={async () => {
                                await api.post(`/webhooks/${w.id}/test`)
                                toast.success('Test webhook dispatched')
                              }}>Test</Button>
                              <Button size="sm" variant="danger" onClick={async () => {
                                await api.delete(`/webhooks/${w.id}`)
                                api.get('/webhooks').then((r) => setWebhooks(r.data.data || []))
                              }}>Delete</Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  </div>
                )}

                {/* Hookitup Colab Space */}
                {activeIntegration === 'colab' && (
                  <div className="space-y-6">
                    <Card className="p-6 space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="text-base font-bold">Hookitup Colab Integration ({currentCompany?.name})</h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Connect a Hookitup Colab instance to collaborate with clients on checklists, files, chat, and screenshots directly inside workx.
                          </p>
                        </div>
                        {colabForm.enabled && colabForm.hasApiKey ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 shrink-0">
                            Standalone Mode (Only-for-You)
                          </span>
                        )}
                      </div>

                      {!colabForm.enabled && !colabForm.hasApiKey && (
                        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                          <div className="font-semibold text-slate-800 dark:text-slate-100">Running in Standalone Mode</div>
                          <p>
                            Without a Colab connection, workx works standalone for internal project tracking, PDF specs, and work telemetry — without client collaboration portals, live chat, or shared cloud docs.
                          </p>
                        </div>
                      )}

                      <form onSubmit={saveColab} className="space-y-4">
                        <Input
                          label="Colab Instance or API Base URL"
                          placeholder={globalSettings.colab_public_url ? globalSettings.colab_public_url + '/api/v1' : 'https://colab.example.com/api/v1'}
                          value={colabForm.baseUrl}
                          onChange={(e) => setColabForm({ ...colabForm, baseUrl: e.target.value })}
                          required={colabForm.enabled}
                        />
                        <div className="space-y-1.5">
                          <Input
                            label={
                              colabForm.hasApiKey
                                ? `Colab API Key (saved: ${colabForm.keyPrefix || 'hc_live_'}... — enter new key to replace)`
                                : 'Colab API Key (hc_live_...)'
                            }
                            type="password"
                            placeholder={colabForm.hasApiKey ? 'Leave blank to keep existing key' : 'hc_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'}
                            value={colabForm.apiKey}
                            onChange={(e) => setColabForm({ ...colabForm, apiKey: e.target.value })}
                            required={colabForm.enabled && !colabForm.hasApiKey}
                          />
                          <p className="text-[11px] text-slate-400">
                            Stored encrypted with AES-256-GCM in PostgreSQL and never exposed to client browsers.
                          </p>
                        </div>

                        <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={colabForm.enabled}
                            onChange={(e) => setColabForm({ ...colabForm, enabled: e.target.checked })}
                          />
                          Enable Hookitup Colab Integration for {currentCompany?.name}
                        </label>

                        <div className="flex flex-wrap items-center gap-2.5 pt-2">
                          <Button type="submit" disabled={colabSaving}>
                            <CheckCircle2 className="w-4 h-4" /> {colabSaving ? 'Verifying & Saving...' : 'Save & Connect'}
                          </Button>
                          <Button type="button" variant="outline" disabled={colabTesting} onClick={testColab}>
                            <RefreshCw className={`w-4 h-4 ${colabTesting ? 'animate-spin' : ''}`} />
                            {colabTesting ? 'Testing...' : 'Test Connection'}
                          </Button>
                          {(colabForm.hasApiKey || colabForm.enabled) && (
                            <Button type="button" variant="danger" onClick={disconnectColab}>
                              <Unplug className="w-4 h-4" /> Disconnect (Use Standalone)
                            </Button>
                          )}
                        </div>
                      </form>

                      {colabForm.hasApiKey && (
                        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <div className="text-slate-400">Key Identity</div>
                            <div className="font-semibold mt-0.5">{colabForm.keyName || 'API Key'}</div>
                            <div className="font-mono text-[11px] text-slate-400">{colabForm.keyPrefix || '—'}</div>
                          </div>
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <div className="text-slate-400">Scope &amp; Access</div>
                            <div className="font-semibold mt-0.5">
                              {colabForm.projectSlug ? `Scoped: ${colabForm.projectSlug}` : 'Global (All Projects)'}
                            </div>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {(colabForm.scopes || []).map((s) => (
                                <span key={s} className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-soft font-semibold uppercase text-[10px]">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                            <div className="text-slate-400">Status</div>
                            <div className="font-semibold mt-0.5 capitalize">{colabForm.lastStatus || 'configured'}</div>
                            {colabForm.lastError && <div className="text-rose-500 mt-0.5">{colabForm.lastError}</div>}
                          </div>
                        </div>
                      )}

                      {colabTestResult && (
                        <div
                          className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                            colabTestResult.ok
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-200'
                              : 'bg-rose-50/70 border-rose-200 text-rose-900 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-200'
                          }`}
                        >
                          {colabTestResult.ok ? (
                            <>
                              <div className="font-bold flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4" /> Connection Verified ({colabTestResult.health?.service} v{colabTestResult.health?.version})
                              </div>
                              <div>
                                Authenticated as <strong>{colabTestResult.apiKey?.name}</strong> ({colabTestResult.apiKey?.keyPrefix}) ·{' '}
                                {colabTestResult.apiKey?.projectSlug ? `Project: ${colabTestResult.apiKey.projectSlug}` : 'Global Key'}
                              </div>
                              <div>Scopes: {(colabTestResult.apiKey?.scopes || []).join(', ') || 'none'}</div>
                            </>
                          ) : (
                            <div className="font-semibold flex items-center gap-1.5">
                              <AlertCircle className="w-4 h-4" /> {colabTestResult.message}
                            </div>
                          )}
                        </div>
                      )}
                    </Card>

                    <Card className="p-6 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">How to generate your Hookitup Colab API Key</h4>
                      <ol className="list-decimal list-inside space-y-1">
                        <li>Sign in to your Hookitup Colab Developer Console (<code className="font-mono">/login/developer</code>).</li>
                        <li>Open <strong>API &amp; Keys</strong> (<code className="font-mono">/admin/api</code>) from the header.</li>
                        <li>Create a <strong>Global</strong> key with <code className="font-mono">read</code>, <code className="font-mono">write</code>, <code className="font-mono">admin</code> and <code>storage</code> scopes for full workspace editing, project creation, and client invites.</li>
                        <li>Copy the <code className="font-mono">hc_live_...</code> token and paste it above alongside your Colab URL.</li>
                      </ol>
                    </Card>
                  </div>
                )}
              </div>
            )
          })()}

          {owner && tab === 'companies' && (
            <Card className="p-5 sm:p-6 space-y-4">
              <h3 className="text-base font-bold">Your Companies</h3>
              <div className="flex flex-col sm:flex-row gap-2 max-w-md">
                <div className="flex-1"><Input placeholder="New Company Name" value={newCompName} onChange={(e) => setNewCompName(e.target.value)} /></div>
                <Button onClick={async () => {
                  if (!newCompName.trim()) return
                  await api.post('/companies', { name: newCompName })
                  setNewCompName('')
                  await refreshBootstrap()
                  toast.success('Company created')
                }}>Create</Button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {companies.map((c) => (
                  <div key={c.id} className="py-3 flex justify-between items-center text-sm">
                    <div>
                      <div className="font-bold">{c.name}</div>
                      <div className="text-xs text-slate-400">Slug: {c.slug}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {owner && tab === 'backups' && <BackupSettingsPanel />}
        </div>
      </div>
    </div>
  )
}
