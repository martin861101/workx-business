import React, { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { api } from '../api/client'
import { ColabStatus, Company, Currency, User, ZoomStatus } from '../types'
import { useTheme } from './ThemeContext'

const DEFAULT_COLAB_STATUS: ColabStatus = {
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

const DEFAULT_ZOOM_STATUS: ZoomStatus = {
  connected: false,
  enabled: false,
  configured: false,
  pendingApprovalsCount: 0,
}

interface AuthContextValue {
  user: User | null
  companies: Company[]
  currentCompany: Company | null
  companySettings: Record<string, string>
  globalSettings: Record<string, string>
  defaultCurrency: Currency | null
  currencies: Currency[]
  colabStatus: ColabStatus
  zoomStatus: ZoomStatus
  loading: boolean
  refreshBootstrap: () => Promise<void>
  switchCompany: (companyId: number) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { syncFromUserSettings } = useTheme()
  const [user, setUser] = useState<User | null>(null)
  const [companies, setCompanies] = useState<Company[]>([])
  const [currentCompany, setCurrentCompany] = useState<Company | null>(null)
  const [companySettings, setCompanySettings] = useState<Record<string, string>>({})
  const [globalSettings, setGlobalSettings] = useState<Record<string, string>>({})
  const [defaultCurrency, setDefaultCurrency] = useState<Currency | null>(null)
  const [currencies, setCurrencies] = useState<Currency[]>([])
  const [colabStatus, setColabStatus] = useState<ColabStatus>(DEFAULT_COLAB_STATUS)
  const [zoomStatus, setZoomStatus] = useState<ZoomStatus>(DEFAULT_ZOOM_STATUS)
  const [loading, setLoading] = useState(true)

  const refreshBootstrap = useCallback(async () => {
    const token = localStorage.getItem('cashtrack_token')
    if (!token) {
      setUser(null)
      setColabStatus(DEFAULT_COLAB_STATUS)
      setZoomStatus(DEFAULT_ZOOM_STATUS)
      setLoading(false)
      return
    }
    try {
      const res = await api.get('/bootstrap')
      const d = res.data
      setUser(d.user)
      setCompanies(d.companies || [])
      setCurrentCompany(d.current_company || null)
      if (d.current_company?.id) {
        localStorage.setItem('cashtrack_company_id', String(d.current_company.id))
      }
      setCompanySettings({...d.company_settings,banking_configured:String(d.banking_configured)})
      setGlobalSettings(d.global_settings || {})
      setDefaultCurrency(d.default_currency || null)
      setCurrencies(d.currencies || [])
      setColabStatus(d.colab || DEFAULT_COLAB_STATUS)
      setZoomStatus(d.zoom || DEFAULT_ZOOM_STATUS)
      syncFromUserSettings(d.user?.settings)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshBootstrap()
  }, [refreshBootstrap])

  const switchCompany = async (companyId: number) => {
    localStorage.setItem('cashtrack_company_id', String(companyId))
    await refreshBootstrap()
  }

  const logout = async () => {
    try {
      await api.post('/auth/logout')
    } catch {}
    localStorage.removeItem('cashtrack_token')
    setUser(null)
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        companies,
        currentCompany,
        companySettings,
        globalSettings,
        defaultCurrency,
        currencies,
        colabStatus,
        zoomStatus,
        loading,
        refreshBootstrap,
        switchCompany,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
