import React, { useState, useRef, useEffect } from 'react'
import { Sun, Moon, Palette, Check } from 'lucide-react'
import { THEME_PALETTES, useTheme } from '../context/ThemeContext'

export function ThemeSwitcher() {
  const { theme, resolvedMode, setTheme, toggleDark } = useTheme()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', handler)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <div className="flex items-center gap-1 sm:gap-1.5" ref={ref}>
      <button
        type="button"
        onClick={toggleDark}
        aria-label={resolvedMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        title={resolvedMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 active:scale-[0.96] transition-[background-color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer"
      >
        {resolvedMode === 'dark' ? (
          <Sun className="w-4 h-4 text-amber-400" />
        ) : (
          <Moon className="w-4 h-4" />
        )}
      </button>

      <div className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          title="Choose Accent Theme"
          className="flex items-center justify-center gap-1.5 px-2 sm:px-2.5 py-2 min-w-[36px] min-h-[36px] rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 active:scale-[0.97] transition-[background-color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer text-xs font-medium"
        >
          <Palette className="w-4 h-4 text-brand shrink-0" />
          <span className="hidden lg:inline">Theme</span>
        </button>

        {open && (
          <div
            role="menu"
            className="popover-enter origin-top-right absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md shadow-xl shadow-slate-950/15 dark:shadow-black/45 p-2 z-50"
          >
            <div className="px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-slate-400 dark:text-slate-500">
              Color Theme
            </div>
            <div className="space-y-0.5 mt-1">
              {THEME_PALETTES.map((p) => (
                <button
                  key={p.id}
                  role="menuitemradio"
                  aria-checked={theme === p.id}
                  type="button"
                  onClick={() => {
                    setTheme(p.id)
                    setOpen(false)
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs transition-colors duration-150 cursor-pointer ${
                    theme === p.id
                      ? 'bg-brand-soft text-brand-soft font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-full shrink-0 ring-1 ring-inset ring-black/15"
                    style={{ backgroundColor: p.swatch }}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="truncate">{p.name}</div>
                  </div>
                  {theme === p.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
