import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  Heading,
  Link2,
  RemoveFormatting,
  Undo2,
  Redo2,
  Check,
  X,
} from 'lucide-react'

function normalizeInitialHtml(raw: string): string {
  const s = String(raw || '')
  if (!s.trim()) return ''
  if (!/<[a-z][\s\S]*>/i.test(s)) {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\r?\n/g, '<br>')
  }
  return s
}

function isVisuallyEmpty(html: string): boolean {
  const stripped = html
    .replace(/<br\s*\/?>/gi, '')
    .replace(/<p>\s*<\/p>/gi, '')
    .replace(/<div>\s*<\/div>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .trim()
  return stripped.length === 0
}

export function RichTextEditor({
  label,
  value,
  onChange,
  placeholder = 'Write notes, terms, or bulleted deliverables...',
  minHeight = '120px',
}: {
  label?: string
  value: string
  onChange: (html: string) => void
  placeholder?: string
  minHeight?: string
}) {
  const editorRef = useRef<HTMLDivElement>(null)
  const lastEmittedRef = useRef<string>('')
  const savedRangeRef = useRef<Range | null>(null)

  const [active, setActive] = useState({
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    ul: false,
    ol: false,
    heading: false,
  })
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')

  const refreshActiveStates = useCallback(() => {
    try {
      const block = String(document.queryCommandValue('formatBlock') || '').toLowerCase()
      setActive({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strikeThrough: document.queryCommandState('strikeThrough'),
        ul: document.queryCommandState('insertUnorderedList'),
        ol: document.queryCommandState('insertOrderedList'),
        heading: block === 'h3' || block === '<h3>',
      })
    } catch {}
  }, [])

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    const incoming = value || ''
    if (incoming === lastEmittedRef.current) return
    const normalized = normalizeInitialHtml(incoming)
    if (el.innerHTML !== normalized) {
      el.innerHTML = normalized
      lastEmittedRef.current = incoming
    }
  }, [value])

  const emitChange = () => {
    const el = editorRef.current
    if (!el) return
    const raw = el.innerHTML
    const clean = isVisuallyEmpty(raw) ? '' : raw
    lastEmittedRef.current = clean
    onChange(clean)
    refreshActiveStates()
  }

  const exec = (cmd: string, arg?: string) => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    try {
      document.execCommand(cmd, false, arg)
    } catch {}
    emitChange()
  }

  const toggleHeading = () => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    try {
      const block = String(document.queryCommandValue('formatBlock') || '').toLowerCase()
      const isH3 = block === 'h3' || block === '<h3>'
      document.execCommand('formatBlock', false, isH3 ? 'p' : 'h3')
    } catch {}
    emitChange()
  }

  const openLinkBar = () => {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange()
    }
    setLinkUrl('https://')
    setLinkOpen((o) => !o)
  }

  const applyLink = (e?: React.SyntheticEvent) => {
    e?.preventDefault()
    const clean = linkUrl.trim()
    if (!/^https?:\/\//i.test(clean)) return
    const el = editorRef.current
    if (el) {
      el.focus()
      const sel = window.getSelection()
      if (sel && savedRangeRef.current) {
        sel.removeAllRanges()
        sel.addRange(savedRangeRef.current)
      }
      if (sel && sel.isCollapsed) {
        document.execCommand(
          'insertHTML',
          false,
          `<a href="${clean.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${clean}</a>`
        )
      } else {
        document.execCommand('createLink', false, clean)
      }
      emitChange()
    }
    setLinkOpen(false)
    setLinkUrl('')
    savedRangeRef.current = null
  }

  const ToolBtn = ({
    onClick,
    isActive,
    title,
    children,
  }: {
    onClick: () => void
    isActive?: boolean
    title: string
    children: React.ReactNode
  }) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`p-1.5 min-w-[28px] min-h-[28px] flex items-center justify-center rounded-lg text-xs transition-colors duration-150 cursor-pointer ${
        isActive
          ? 'bg-brand text-white shadow-xs'
          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/75 dark:hover:bg-slate-700/80'
      }`}
    >
      {children}
    </button>
  )

  return (
    <div className="space-y-1.5">
      {label && (
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          {label}
        </label>
      )}
      <div className="rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white dark:bg-slate-950/90 overflow-hidden hover:border-slate-300 dark:hover:border-slate-600 focus-within:ring-2 ring-brand focus-within:border-brand transition-[border-color,box-shadow] duration-150">
        {/* Formatting Toolbar */}
        <div className="flex flex-wrap items-center gap-1 px-2.5 py-1.5 border-b border-slate-200/85 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/75">
          <ToolBtn title="Bold (Ctrl+B)" isActive={active.bold} onClick={() => exec('bold')}>
            <Bold className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Italic (Ctrl+I)" isActive={active.italic} onClick={() => exec('italic')}>
            <Italic className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Underline (Ctrl+U)" isActive={active.underline} onClick={() => exec('underline')}>
            <Underline className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Strikethrough" isActive={active.strikeThrough} onClick={() => exec('strikeThrough')}>
            <Strikethrough className="w-3.5 h-3.5" />
          </ToolBtn>

          <span className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />

          <ToolBtn title="Bullet List" isActive={active.ul} onClick={() => exec('insertUnorderedList')}>
            <List className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Numbered List" isActive={active.ol} onClick={() => exec('insertOrderedList')}>
            <ListOrdered className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Toggle Heading" isActive={active.heading} onClick={toggleHeading}>
            <Heading className="w-3.5 h-3.5" />
          </ToolBtn>

          <span className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />

          <ToolBtn title="Insert Link" isActive={linkOpen} onClick={openLinkBar}>
            <Link2 className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Clear Formatting" onClick={() => exec('removeFormat')}>
            <RemoveFormatting className="w-3.5 h-3.5" />
          </ToolBtn>

          <span className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-1" />

          <ToolBtn title="Undo" onClick={() => exec('undo')}>
            <Undo2 className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn title="Redo" onClick={() => exec('redo')}>
            <Redo2 className="w-3.5 h-3.5" />
          </ToolBtn>
        </div>

        {linkOpen && (
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  applyLink()
                }
              }}
              placeholder="https://example.com"
              className="flex-1 min-w-[160px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 ring-brand focus:border-brand"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={applyLink}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Check className="w-3 h-3" /> Apply
              </button>
              <button
                type="button"
                aria-label="Cancel link"
                onClick={() => setLinkOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Editable Surface */}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={emitChange}
          onKeyUp={refreshActiveStates}
          onMouseUp={refreshActiveStates}
          onFocus={refreshActiveStates}
          style={{ minHeight }}
          className="rte-content px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
        />
      </div>
    </div>
  )
}
