import React, { createContext, useContext, useEffect, useState } from 'react'
import { api } from '../api/client'

export type ThemePaletteId = 'violet' | 'ocean' | 'emerald' | 'slate' | 'amber' | 'rose'
export type ColorMode = 'light' | 'dark' | 'system'
export type AppThemeId = 'default' | 'graffiti'

export const APP_THEMES: Array<{
  id: AppThemeId
  name: string
  description: string
}> = [
  {
    id: 'default',
    name: 'Default',
    description: 'Clean architectural workspace (current look)',
  },
  {
    id: 'graffiti',
    name: 'Graffiti',
    description: 'Urban neon street-art theme for Login & Dashboard',
  },
]

export const THEME_PALETTES: Array<{
  id: ThemePaletteId
  name: string
  swatch: string
  description: string
}> = [
  { id: 'violet', name: 'Royal Violet', swatch: '#5b21b6', description: 'Hookitup signature violet' },
  { id: 'ocean', name: 'Ocean Blue', swatch: '#1677ff', description: 'Crisp enterprise blue' },
  { id: 'emerald', name: 'Sample Emerald', swatch: '#059669', description: 'Forest emerald & gold' },
  { id: 'slate', name: 'Obsidian Slate', swatch: '#334155', description: 'Minimal monochrome' },
  { id: 'amber', name: 'Solar Amber', swatch: '#d97706', description: 'Warm executive amber' },
  { id: 'rose', name: 'Crimson Rose', swatch: '#e11d48', description: 'Bold modern rose' },
]

interface ThemeContextValue {
  theme: ThemePaletteId
  mode: ColorMode
  appTheme: AppThemeId
  resolvedMode: 'light' | 'dark'
  setTheme: (t: ThemePaletteId, persistRemote?: boolean) => void
  setMode: (m: ColorMode, persistRemote?: boolean) => void
  setAppTheme: (t: AppThemeId, persistRemote?: boolean, scope?: 'global' | 'user') => void
  toggleDark: () => void
  syncFromUserSettings: (settings?: Record<string, string>) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePaletteId>(() => {
    return (localStorage.getItem('cashtrack_theme') as ThemePaletteId) || 'violet'
  })
  const [mode, setModeState] = useState<ColorMode>(() => {
    return (localStorage.getItem('cashtrack_color_mode') as ColorMode) || 'light'
  })
  const [appTheme, setAppThemeState] = useState<AppThemeId>(() => {
    return localStorage.getItem('cashtrack_app_theme') === 'graffiti' ? 'graffiti' : 'default'
  })
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : false
  )

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }, [])

  useEffect(() => {
    if (localStorage.getItem('cashtrack_token')) return
    if (localStorage.getItem('cashtrack_app_theme_scope') === 'user') return
    api
      .get('/auth/theme')
      .then((res) => {
        const next: AppThemeId = res.data?.app_theme === 'graffiti' ? 'graffiti' : 'default'
        setAppThemeState(next)
        localStorage.setItem('cashtrack_app_theme', next)
      })
      .catch(() => {})
  }, [])

  const resolvedMode: 'light' | 'dark' =
    mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', theme)
    root.setAttribute('data-app-theme', appTheme)
    const effectiveDark = appTheme === 'graffiti' || resolvedMode === 'dark'
    if (effectiveDark) {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
  }, [theme, appTheme, resolvedMode])

  const persistRemoteSettings = (
    nextTheme: ThemePaletteId,
    nextMode: ColorMode,
    nextAppTheme: AppThemeId
  ) => {
    if (!localStorage.getItem('cashtrack_token')) return
    api
      .put('/me/settings', {
        settings: { ui_theme: nextTheme, ui_color_mode: nextMode, ui_app_theme: nextAppTheme },
      })
      .catch(() => {})
  }

  const setTheme = (t: ThemePaletteId, persistRemote = true) => {
    setThemeState(t)
    localStorage.setItem('cashtrack_theme', t)
    if (persistRemote) persistRemoteSettings(t, mode, appTheme)
  }

  const setMode = (m: ColorMode, persistRemote = true) => {
    setModeState(m)
    localStorage.setItem('cashtrack_color_mode', m)
    if (persistRemote) persistRemoteSettings(theme, m, appTheme)
  }

  const setAppTheme = (t: AppThemeId, persistRemote = true, scope?: 'global' | 'user') => {
    setAppThemeState(t)
    localStorage.setItem('cashtrack_app_theme', t)
    if (scope === 'user') {
      localStorage.setItem('cashtrack_app_theme_scope', 'user')
    } else if (scope === 'global') {
      localStorage.removeItem('cashtrack_app_theme_scope')
    }
    if (persistRemote) persistRemoteSettings(theme, mode, t)
  }

  const toggleDark = () => {
    const next: ColorMode = resolvedMode === 'dark' ? 'light' : 'dark'
    setMode(next, true)
  }

  const syncFromUserSettings = (settings?: Record<string, string>) => {
    if (!settings) return
    if (settings.ui_theme && THEME_PALETTES.some((p) => p.id === settings.ui_theme)) {
      setTheme(settings.ui_theme as ThemePaletteId, false)
    }
    if (settings.ui_color_mode && ['light', 'dark', 'system'].includes(settings.ui_color_mode)) {
      setMode(settings.ui_color_mode as ColorMode, false)
    }
    if (settings.ui_app_theme === 'default' || settings.ui_app_theme === 'graffiti') {
      setAppTheme(settings.ui_app_theme, false)
    }
  }

  return (
    <ThemeContext.Provider
      value={{
        theme,
        mode,
        appTheme,
        resolvedMode,
        setTheme,
        setMode,
        setAppTheme,
        toggleDark,
        syncFromUserSettings,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
