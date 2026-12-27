import React, { useEffect } from 'react'
import { X } from 'lucide-react'

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
}) {
  const sizes = {
    sm: 'px-3 py-1.5 min-h-[34px] text-xs',
    md: 'px-4 py-2 min-h-[40px] text-sm',
    lg: 'px-5 py-2.5 min-h-[44px] text-sm',
  }[size]

  const variants = {
    primary:
      'bg-brand hover:bg-brand-hover text-white shadow-xs shadow-black/10 border border-transparent',
    secondary:
      'bg-slate-100 hover:bg-slate-200/90 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700/90 dark:text-slate-100 border border-transparent',
    outline:
      'border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/90 hover:bg-slate-50 dark:hover:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.03)]',
    danger:
      'bg-rose-600 hover:bg-rose-700 text-white shadow-xs shadow-rose-950/15 border border-transparent',
    ghost:
      'hover:bg-slate-100/90 dark:hover:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-transparent',
  }[variant]

  return (
    <button
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${sizes} ${variants} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={`surface-card rounded-2xl border border-slate-200/85 dark:border-slate-800/90 ${className}`}
    >
      {children}
    </div>
  )
}

export function StatusBadge({ status }: { status?: string | null }) {
  const s = (status || 'DRAFT').toUpperCase()
  const styles: Record<string, { badge: string; dot: string }> = {
    PAID: {
      badge:
        'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    },
    COMPLETED: {
      badge:
        'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    },
    ACCEPTED: {
      badge:
        'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    },
    APPROVED: {
      badge:
        'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    },
    ACTIVE: {
      badge:
        'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
    },
    PARTIALLY_PAID: {
      badge:
        'bg-amber-50/90 text-amber-800 border-amber-200/90 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/80',
      dot: 'bg-amber-500 dark:bg-amber-400',
    },
    VIEWED: {
      badge:
        'bg-sky-50/90 text-sky-700 border-sky-200/90 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/80',
      dot: 'bg-sky-500 dark:bg-sky-400',
    },
    SENT: {
      badge:
        'bg-indigo-50/90 text-indigo-700 border-indigo-200/90 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/80',
      dot: 'bg-indigo-500 dark:bg-indigo-400',
    },
    PENDING: {
      badge:
        'bg-amber-50/90 text-amber-800 border-amber-200/90 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/80',
      dot: 'bg-amber-500 dark:bg-amber-400',
    },
    ON_HOLD: {
      badge:
        'bg-amber-50/90 text-amber-800 border-amber-200/90 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/80',
      dot: 'bg-amber-500 dark:bg-amber-400',
    },
    UNPAID: {
      badge:
        'bg-rose-50/90 text-rose-700 border-rose-200/90 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/80',
      dot: 'bg-rose-500 dark:bg-rose-400',
    },
    OVERDUE: {
      badge:
        'bg-rose-50/90 text-rose-700 border-rose-200/90 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/80',
      dot: 'bg-rose-500 dark:bg-rose-400',
    },
    REJECTED: {
      badge:
        'bg-rose-50/90 text-rose-700 border-rose-200/90 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/80',
      dot: 'bg-rose-500 dark:bg-rose-400',
    },
    EXPIRED: {
      badge:
        'bg-rose-50/90 text-rose-700 border-rose-200/90 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/80',
      dot: 'bg-rose-500 dark:bg-rose-400',
    },
    DRAFT: {
      badge:
        'bg-slate-100/90 text-slate-600 border-slate-200/90 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80',
      dot: 'bg-slate-400 dark:bg-slate-500',
    },
    ARCHIVED: {
      badge:
        'bg-slate-100/90 text-slate-600 border-slate-200/90 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80',
      dot: 'bg-slate-400 dark:bg-slate-500',
    },
  }
  const entry = styles[s] || {
    badge:
      'bg-slate-100/90 text-slate-600 border-slate-200/90 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80',
    dot: 'bg-slate-400 dark:bg-slate-500',
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border tracking-[0.04em] whitespace-nowrap leading-5 ${entry.badge}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${entry.dot}`} aria-hidden="true" />
      {s.replace(/_/g, ' ')}
    </span>
  )
}

export function Input({
  label,
  error,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }) {
  const numericClass = props.type === 'number' ? 'tabular-nums' : ''
  return (
    <div className="space-y-1.5 min-w-0">
      {label && (
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-[0.01em]">
          {label}
        </label>
      )}
      <input
        className={`w-full min-h-[40px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950/90 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 ring-brand focus:border-brand disabled:opacity-60 disabled:bg-slate-50 dark:disabled:bg-slate-900/60 disabled:cursor-not-allowed transition-[border-color,box-shadow,background-color] duration-150 ${numericClass} ${className}`}
        {...props}
      />
      {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  )
}

export function Select({
  label,
  children,
  className = '',
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  return (
    <div className="space-y-1.5 min-w-0">
      {label && (
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-[0.01em]">
          {label}
        </label>
      )}
      <select
        className={`w-full min-h-[40px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950/90 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 ring-brand focus:border-brand disabled:opacity-60 disabled:bg-slate-50 dark:disabled:bg-slate-900/60 disabled:cursor-not-allowed transition-[border-color,box-shadow,background-color] duration-150 ${className}`}
        {...props}
      >
        {children}
      </select>
    </div>
  )
}

export function Textarea({
  label,
  className = '',
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) {
  return (
    <div className="space-y-1.5 min-w-0">
      {label && (
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-[0.01em]">
          {label}
        </label>
      )}
      <textarea
        className={`w-full rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950/90 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 ring-brand focus:border-brand disabled:opacity-60 disabled:bg-slate-50 dark:disabled:bg-slate-900/60 disabled:cursor-not-allowed transition-[border-color,box-shadow,background-color] duration-150 ${className}`}
        {...props}
      />
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  maxWidth?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/55 backdrop-blur-[3px]"
    >
      <div
        className={`modal-enter w-full ${maxWidth} rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl shadow-slate-950/25 overflow-hidden max-h-[90dvh] flex flex-col`}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 dark:border-slate-800/90">
          <h3 className="text-base font-bold tracking-[-0.015em] text-slate-900 dark:text-white truncate">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 -mr-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 sm:p-6 overflow-y-auto overscroll-contain flex-1">{children}</div>
      </div>
    </div>
  )
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3.5 sm:gap-4 pb-1">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-slate-900 dark:text-white leading-tight break-words">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed max-w-3xl">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0">{actions}</div>
      )}
    </div>
  )
}
