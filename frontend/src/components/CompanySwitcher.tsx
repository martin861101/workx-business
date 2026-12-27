import React, { useState, useRef, useEffect } from 'react'
import { Building2, ChevronDown, Check } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'

export function CompanySwitcher() {
  const { companies, currentCompany, switchCompany } = useAuth()
  const { appTheme } = useTheme()
  const isGraffiti = appTheme === 'graffiti'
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

  if (!currentCompany) return null

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Switch company (${currentCompany.name})`}
        title={currentCompany.name}
        onClick={() => setOpen((o) => !o)}
        className={
          isGraffiti
            ? 'flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 min-h-[36px] rounded-full border border-white/15 bg-[#151724]/90 hover:bg-[#1c1f30] hover:border-purple-400/40 text-xs sm:text-[13px] font-medium text-slate-100 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 cursor-pointer'
            : 'flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/90 dark:bg-slate-900/90 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 active:scale-[0.98] transition-[background-color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer'
        }
      >
        <Building2 className={`w-4 h-4 shrink-0 ${isGraffiti ? 'text-purple-400' : 'text-brand'}`} />
        <span className="hidden sm:inline max-w-[115px] lg:max-w-[190px] truncate">{currentCompany.name}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={
            isGraffiti
              ? 'popover-enter origin-top-right absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-[#10121e]/95 backdrop-blur-md shadow-2xl shadow-black/65 p-2 z-50'
              : 'popover-enter origin-top-right absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md shadow-xl shadow-slate-950/15 dark:shadow-black/45 p-2 z-50'
          }
        >
          <div className="px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-slate-400 dark:text-slate-500">
            Switch Company
          </div>
          <div className="space-y-0.5 mt-1 max-h-64 overflow-y-auto overscroll-contain">
            {companies.map((c) => (
              <button
                key={c.id}
                role="option"
                aria-selected={c.id === currentCompany.id}
                type="button"
                onClick={async () => {
                  await switchCompany(c.id)
                  setOpen(false)
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors duration-150 cursor-pointer ${
                  c.id === currentCompany.id
                    ? 'bg-brand-soft text-brand-soft font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/90 dark:hover:bg-slate-800'
                }`}
              >
                <span className="truncate">{c.name}</span>
                {c.id === currentCompany.id && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
