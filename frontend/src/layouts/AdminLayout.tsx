import React, { useEffect, useRef, useState } from 'react'
import { Navigate, Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  Users,
  Package,
  FileCheck,
  FolderKanban,
  FileText,
  Repeat,
  CreditCard,
  Receipt,
  BarChart3,
  UserCog,
  Settings,
  Search,
  Plus,
  Menu,
  X,
  LogOut,
  Code2,
  Video,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { ThemeSwitcher } from '../components/ThemeSwitcher'
import { CompanySwitcher } from '../components/CompanySwitcher'
import { GlobalSearchModal } from '../components/GlobalSearchModal'
import { WorkxLogo } from '../components/WorkxLogo'
import { GraffitiSidebarPillDrip } from '../components/GraffitiDecor'

const MENU_GROUP_LABELS = ['Overview', 'Billing & Projects', 'Workspace']

const MENU_GROUPS = [
  [
    { title: 'Dashboard', to: '/admin/dashboard', icon: LayoutDashboard },
    { title: 'Customers', to: '/admin/customers', icon: Users },
    { title: 'Items', to: '/admin/items', icon: Package },
  ],
  [
    { title: 'Estimates', to: '/admin/estimates', icon: FileCheck },
    { title: 'Projects', to: '/admin/colab', icon: FolderKanban },
    { title: 'Files', to: '/admin/files', icon: FileText },
    { title: 'Meets', to: '/admin/meets', icon: Video },
    { title: 'Invoices', to: '/admin/invoices', icon: FileText },
    { title: 'Recurring Invoices', to: '/admin/recurring-invoices', icon: Repeat },
    { title: 'Payments', to: '/admin/payments', icon: CreditCard },
    { title: 'Expenses', to: '/admin/expenses', icon: Receipt },
  ],
  [
    { title: 'Reports', to: '/admin/reports', icon: BarChart3 },
    { title: 'Users', to: '/admin/users', icon: UserCog },
    { title: 'Settings', to: '/admin/settings', icon: Settings },
  ],
]

export function AdminLayout() {
  const { user,currentCompany,logout, globalSettings, colabStatus, zoomStatus } = useAuth()
  const { appTheme } = useTheme()
  const isGraffiti = appTheme === 'graffiti'
  const location = useLocation()
  const isDashboard = /^\/admin\/dashboard\/?$/.test(location.pathname)
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const quickRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
      } else if (e.key === 'Escape') {
        setQuickOpen(false)
        setSidebarOpen(false)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (quickRef.current && !quickRef.current.contains(e.target as Node)) {
        setQuickOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    setSidebarOpen(false)
  }, [location.pathname])

  const project=user?.role==='project'
  const billing=user?.role==='billing'
  const manager=!project&&!billing
  function visible(path:string) {
    if (manager||['/admin/settings/account','/admin/settings'].includes(path)) return true
    if (project) return /^\/admin\/colab(\/workspace\/[a-z0-9-]+)?$/.test(path)
    return /^\/admin\/(customers|items|invoices|estimates|recurring-invoices|payments)(\/|$)/.test(path)
      && !/^\/admin\/payments\/\d+\/edit/.test(path)
  }
  if (!visible(location.pathname)) return <Navigate replace to={project?'/admin/colab':'/admin/invoices'}/>
  const isActive = (to: string) => location.pathname.startsWith(to)

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <div
      className={
        isGraffiti
          ? 'min-h-dvh flex flex-col bg-[#090a10] text-slate-100'
          : 'min-h-dvh flex flex-col bg-app-canvas text-[var(--text-primary)]'
      }
    >
      {/* Top Navbar */}
      <header
        className={
          isGraffiti
            ? 'sticky top-0 z-30 min-h-[60px] pt-safe border-b border-white/[0.08] bg-[#0b0c14]/92 backdrop-blur-md px-2.5 sm:px-4 lg:px-6 flex items-center justify-between gap-1.5 sm:gap-4'
            : 'sticky top-0 z-30 min-h-16 pt-safe border-b border-slate-200/80 dark:border-slate-800/90 bg-nav-header px-2.5 sm:px-4 lg:px-6 flex items-center justify-between gap-1.5 sm:gap-4'
        }
      >
        {!isGraffiti && (
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] workx-ribbon-bar" />
        )}
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink-0">
          <button
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(true)}
            className={
              isGraffiti
                ? 'md:hidden p-1.5 sm:p-2 rounded-xl border border-white/15 bg-[#151724]/90 text-slate-200 hover:bg-[#1e2133] active:scale-[0.97] transition-[background-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 cursor-pointer'
                : 'md:hidden p-1.5 sm:p-2 rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-[0.97] transition-[background-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer'
            }
          >
            <Menu className="w-5 h-5" />
          </button>
          <Link
            to="/admin/dashboard"
            className="flex items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 ring-brand shrink-0"
          >
            <WorkxLogo tone={isGraffiti ? 'dark' : 'auto'} className="h-7 sm:h-8 w-auto" alt="workx" />
          </Link>
          {isGraffiti && <span aria-hidden="true" className="hidden sm:block h-6 w-px bg-white/18 ml-1" />}
        </div>

        <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
          {manager && (
            <button
              type="button"
              aria-label="Quick Search"
              onClick={() => setSearchOpen(true)}
              className={
                isGraffiti
                  ? 'hidden sm:flex items-center justify-between gap-3 px-3.5 py-1.5 min-h-[36px] min-w-[155px] lg:min-w-[205px] rounded-full border border-white/15 bg-[#151724]/90 text-xs text-slate-300 hover:border-purple-400/40 hover:text-white transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 cursor-pointer'
                  : 'hidden sm:flex items-center gap-2 px-2.5 lg:px-3 py-1.5 min-h-[36px] rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-slate-50/90 dark:bg-slate-950/75 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-700 dark:hover:text-slate-200 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer'
              }
            >
              <span className="flex items-center gap-2">
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden lg:inline">Search...</span>
              </span>
              <kbd
                className={
                  isGraffiti
                    ? 'px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-md bg-white/[0.06] border border-white/12 text-slate-300'
                    : 'px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-md bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 text-slate-500 dark:text-slate-400 shadow-[0_1px_0_rgba(15,23,42,0.06)]'
                }
              >
                Ctrl K
              </kbd>
            </button>
          )}

          {!project && (
            <div className="relative" ref={quickRef}>
              <button
                type="button"
                aria-label="Quick Create"
                aria-haspopup="menu"
                aria-expanded={quickOpen}
                onClick={() => setQuickOpen((o) => !o)}
                title="Quick Create"
                className={
                  isGraffiti
                    ? 'p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-gradient-to-br from-[#9333ea] to-[#7c3aed] hover:from-[#a855f7] hover:to-[#8b5cf6] border border-purple-400/40 text-white shadow-[0_0_16px_rgba(147,51,234,0.48)] active:scale-[0.96] transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 cursor-pointer'
                    : 'p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-brand hover:bg-brand-hover text-white shadow-xs shadow-black/10 active:scale-[0.96] transition-[background-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 cursor-pointer'
                }
              >
                <Plus className="w-4 h-4" />
              </button>
              {quickOpen && (
                <div
                  role="menu"
                  className={
                    isGraffiti
                      ? 'popover-enter origin-top-right absolute right-0 mt-2 w-52 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/15 bg-[#10121e]/95 backdrop-blur-md shadow-2xl shadow-black/65 p-1.5 z-50 text-xs'
                      : 'popover-enter origin-top-right absolute right-0 mt-2 w-52 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md shadow-xl shadow-slate-950/15 dark:shadow-black/45 p-1.5 z-50 text-xs'
                  }
                >
                  <div className="px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.07em] text-slate-400 dark:text-slate-500">
                    Quick Create
                  </div>
                  <div className="space-y-0.5">
                    {[
                      { label: 'New Invoice', to: '/admin/invoices/create' },
                      { label: 'New Estimate', to: '/admin/estimates/create' },
                      { label: 'New Customer', to: '/admin/customers/create' },
                      {
                        label: 'New Project',
                        to: colabStatus.connected ? '/admin/colab/create' : '/admin/colab/local/create',
                      },
                      ...(zoomStatus.connected ? [{ label: 'New Zoom Meet', to: '/admin/meets?launch=1' }] : []),
                      { label: 'Record Payment', to: '/admin/payments/create' },
                      { label: 'New Expense', to: '/admin/expenses/create' },
                    ]
                      .filter((q) => visible(q.to))
                      .map((q) => (
                        <button
                          key={q.to}
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setQuickOpen(false)
                            navigate(q.to)
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100/90 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white font-medium transition-colors duration-150 cursor-pointer"
                        >
                          {q.label}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <CompanySwitcher />
          {!isGraffiti && <ThemeSwitcher />}

          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            title="OpenAPI / Swagger Docs"
            className={
              isGraffiti
                ? 'hidden lg:flex items-center justify-center w-9 h-9 rounded-full border border-white/15 bg-[#151724]/90 text-slate-300 hover:bg-[#1c1f30] hover:border-purple-400/40 hover:text-white transition-colors duration-150'
                : 'hidden lg:flex items-center gap-1.5 px-2.5 py-2 min-h-[36px] rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/85 dark:bg-slate-900/85 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-colors duration-150'
            }
          >
            <Code2 className={`w-4 h-4 ${isGraffiti ? 'text-purple-400' : 'text-brand'}`} />
            {!isGraffiti && <span>API</span>}
          </a>

          <div
            className={
              isGraffiti
                ? 'flex items-center gap-1.5 sm:gap-2'
                : 'flex items-center gap-1 sm:gap-2 pl-1 sm:pl-2.5 border-l border-slate-200/80 dark:border-slate-800'
            }
          >
            <Link
              to="/admin/settings/account"
              title={user?.name}
              className={
                isGraffiti
                  ? 'hidden md:flex items-center gap-2 text-xs font-medium text-slate-100 rounded-full border border-white/15 bg-[#151724]/90 pl-1.5 pr-3.5 py-1 hover:border-purple-400/45 transition-colors duration-150'
                  : 'hidden md:flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-brand transition-colors duration-150 rounded-xl px-1.5 py-1 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
              }
            >
              <span
                className={
                  isGraffiti
                    ? 'w-7 h-7 rounded-full bg-gradient-to-br from-[#7c3aed] to-[#5b21b6] text-white ring-1 ring-inset ring-white/15 flex items-center justify-center font-bold shrink-0'
                    : 'w-8 h-8 rounded-full bg-brand-soft text-brand-soft ring-1 ring-inset ring-black/5 dark:ring-white/10 flex items-center justify-center font-bold shrink-0'
                }
              >
                {(user?.name || 'U').charAt(0).toUpperCase()}
              </span>
              <span className="hidden lg:inline max-w-[130px] truncate">{user?.name}</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              aria-label="Sign Out"
              className={
                isGraffiti
                  ? 'w-9 h-9 flex items-center justify-center rounded-full border border-white/15 bg-[#151724]/90 text-slate-300 hover:text-rose-400 hover:border-rose-500/45 hover:bg-rose-950/35 active:scale-[0.96] transition-[background-color,color,border-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 cursor-pointer'
                  : 'p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 active:scale-[0.96] transition-[background-color,color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand cursor-pointer'
              }
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Mobile Sidebar Drawer */}
        {sidebarOpen && (
          <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <div
              className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
              onClick={() => setSidebarOpen(false)}
            />
            <aside
              className={
                isGraffiti
                  ? 'drawer-enter-left relative w-72 max-w-[85vw] bg-[#0b0c13] h-full overflow-y-auto overscroll-contain px-4 py-4 pb-safe border-r border-white/[0.07] shadow-2xl z-10 flex flex-col justify-between'
                  : 'drawer-enter-left relative w-72 max-w-[85vw] bg-nav-sidebar h-full overflow-y-auto overscroll-contain px-4 py-4 pb-safe border-r border-slate-200/80 dark:border-slate-800/90 shadow-2xl z-10 flex flex-col justify-between'
              }
            >
              {isGraffiti && (
                <img
                  src="/assets/img/graffiti/sidebar-bottom.webp"
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="pointer-events-none select-none absolute bottom-0 left-0 w-full max-h-[185px] object-cover object-left-bottom opacity-95"
                />
              )}
              <div className="relative z-10">
                <div
                  className={
                    isGraffiti
                      ? 'flex items-center justify-between gap-2 pb-4 mb-4 border-b border-white/[0.08]'
                      : 'flex items-center justify-between gap-2 pb-4 mb-4 border-b border-slate-200/70 dark:border-slate-800/80'
                  }
                >
                  <WorkxLogo tone={isGraffiti ? 'dark' : 'auto'} className="h-7 w-auto" alt="workx" />
                  <button
                    type="button"
                    aria-label="Close navigation menu"
                    onClick={() => setSidebarOpen(false)}
                    className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {manager && (
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarOpen(false)
                      setSearchOpen(true)
                    }}
                    className={
                      isGraffiti
                        ? 'w-full mb-4 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#151724]/90 text-xs text-slate-300 hover:border-purple-400/40 transition-colors cursor-pointer'
                        : 'w-full mb-4 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white/90 dark:bg-slate-900/80 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer'
                    }
                  >
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span>Quick Search...</span>
                  </button>
                )}

                <div className="space-y-4">
                  {MENU_GROUPS.map((group, gi) => {
                    const items = group.filter((item) => visible(item.to))
                    if (items.length === 0) return null
                    return (
                      <nav
                        key={gi}
                        aria-label={MENU_GROUP_LABELS[gi]}
                        className={`space-y-1 ${
                          gi > 0
                            ? isGraffiti
                              ? 'pt-3'
                              : 'pt-4 border-t border-slate-200/65 dark:border-slate-800/80'
                            : ''
                        }`}
                      >
                        <div
                          className={
                            isGraffiti
                              ? 'px-3 pb-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#7c829c]'
                              : 'px-3 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400 dark:text-slate-500'
                          }
                        >
                          {MENU_GROUP_LABELS[gi]}
                        </div>
                        {items.map((item) => {
                          const Icon = item.icon
                          const active = isActive(item.to)
                          return (
                            <Link
                              key={item.to}
                              to={item.to}
                              className={
                                isGraffiti
                                  ? `relative flex items-center gap-3 px-3.5 py-2.5 min-h-[42px] rounded-xl text-sm transition-[background-color,color,box-shadow] duration-150 ${
                                      active
                                        ? 'graffiti-sidebar-active text-white font-semibold'
                                        : 'text-slate-200/90 hover:bg-white/[0.06] hover:text-white font-medium'
                                    }`
                                  : `flex items-center gap-3 px-3.5 py-2.5 min-h-[42px] rounded-xl text-sm transition-[background-color,color,box-shadow] duration-150 ${
                                      active
                                        ? 'bg-brand-soft text-brand-soft font-semibold shadow-[inset_0_0_0_1px_var(--brand-ring)]'
                                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/75 hover:text-slate-900 dark:hover:text-white font-medium'
                                    }`
                              }
                            >
                              <Icon
                                className={`w-[18px] h-[18px] shrink-0 ${
                                  isGraffiti
                                    ? active
                                      ? 'text-white'
                                      : 'text-slate-300/90'
                                    : active
                                    ? 'text-brand'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              />
                              <span className="truncate">{item.title}</span>
                              {!isGraffiti && active && (
                                <span className="ml-auto w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
                              )}
                              {isGraffiti && active && (
                                <GraffitiSidebarPillDrip className="pointer-events-none select-none absolute -bottom-6 right-0 w-16 h-8 z-10" />
                              )}
                            </Link>
                          )
                        })}
                      </nav>
                    )
                  })}
                </div>
              </div>

              <div
                className={
                  isGraffiti
                    ? 'relative z-10 pt-4 mt-6 border-t border-white/[0.08] space-y-3'
                    : 'pt-4 mt-6 border-t border-slate-200/70 dark:border-slate-800/80 space-y-3'
                }
              >
                <Link
                  to="/admin/settings/account"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-slate-200/50 dark:hover:bg-slate-800/75 transition-colors"
                >
                  <span className="w-8 h-8 rounded-full bg-brand-soft text-brand-soft flex items-center justify-center text-xs font-bold shrink-0">
                    {(user?.name || 'U').charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {user?.name}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">Account Settings</div>
                  </div>
                </Link>
                <div className="flex items-center justify-between px-2 text-[11px] text-slate-400">
                  <span className="truncate">{globalSettings.copyright_text || 'workx · © Hookitup Solutions'}</span>
                  <a
                    href="/api/docs"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-brand font-semibold shrink-0 ml-2"
                  >
                    <Code2 className="w-3.5 h-3.5" /> API
                  </a>
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* Desktop Sidebar */}
        <aside
          className={
            isGraffiti
              ? 'hidden md:flex md:flex-col md:w-64 md:sticky md:top-[60px] md:h-[calc(100dvh-60px)] shrink-0 border-r border-white/[0.06] bg-[#0b0c13] px-3.5 py-3.5 justify-between overflow-y-auto overflow-x-hidden overscroll-contain relative'
              : 'hidden md:flex md:flex-col md:w-64 shrink-0 border-r border-slate-200/80 dark:border-slate-800/90 bg-nav-sidebar px-3.5 py-5 justify-between overflow-y-auto overscroll-contain'
          }
        >
          {isGraffiti && (
            <img
              src="/assets/img/graffiti/sidebar-bottom.webp"
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none select-none absolute bottom-0 left-0 w-full max-h-[168px] object-cover object-left-bottom opacity-95"
            />
          )}
          <div className={`${isGraffiti ? 'space-y-3' : 'space-y-4'} relative z-10`}>
            {MENU_GROUPS.map((group, gi) => {
              const items = group.filter((item) => visible(item.to))
              if (items.length === 0) return null
              return (
                <nav
                  key={gi}
                  aria-label={MENU_GROUP_LABELS[gi]}
                  className={`${isGraffiti ? 'space-y-0.5' : 'space-y-1'} ${
                    gi > 0
                      ? isGraffiti
                        ? 'pt-2'
                        : 'pt-4 border-t border-slate-200/65 dark:border-slate-800/80'
                      : ''
                  }`}
                >
                  <div
                    className={
                      isGraffiti
                        ? 'px-3.5 pb-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#7c829c]'
                        : 'px-3.5 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400/90 dark:text-slate-500'
                    }
                  >
                    {MENU_GROUP_LABELS[gi]}
                  </div>
                  {items.map((item) => {
                    const Icon = item.icon
                    const active = isActive(item.to)
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        className={
                          isGraffiti
                            ? `group relative flex items-center gap-3 px-3.5 py-2 rounded-xl text-[13.5px] transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/50 ${
                                active
                                  ? 'graffiti-sidebar-active text-white font-semibold'
                                  : 'text-slate-200/90 hover:bg-white/[0.06] hover:text-white font-medium'
                              }`
                            : `group flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 ring-brand ${
                                active
                                  ? 'bg-brand-soft text-brand-soft font-semibold shadow-[inset_0_0_0_1px_var(--brand-ring)]'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white font-medium'
                              }`
                        }
                      >
                        <Icon
                          className={`w-[18px] h-[18px] shrink-0 transition-colors duration-150 ${
                            isGraffiti
                              ? active
                                ? 'text-white'
                                : 'text-slate-300/90 group-hover:text-white'
                              : active
                              ? 'text-brand'
                              : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                          }`}
                        />
                        <span className="truncate">{item.title}</span>
                        {!isGraffiti && active && (
                          <span className="ml-auto w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
                        )}
                        {isGraffiti && active && (
                          <GraffitiSidebarPillDrip className="pointer-events-none select-none absolute -bottom-6 right-0 w-16 h-8 z-10" />
                        )}
                      </Link>
                    )
                  })}
                </nav>
              )
            })}
          </div>

          {!isGraffiti ? (
            <div className="pt-4 mt-6 border-t border-slate-200/65 dark:border-slate-800/80 px-2.5 text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
              {globalSettings.copyright_text || 'workx · © Hookitup Solutions'}
            </div>
          ) : (
            <div className="h-28 shrink-0" aria-hidden="true" />
          )}
        </aside>

        {/* Main Content */}
        <main
          className={`flex-1 min-w-0 px-3.5 py-5 sm:p-6 lg:p-8 overflow-y-auto ${
            isGraffiti ? (isDashboard ? 'graffiti-dash-canvas' : 'bg-[#090b12]') : ''
          }`}
        >
          <div className="max-w-[1440px] mx-auto">
            <Outlet key={currentCompany?.id} />
          </div>
        </main>
      </div>

      <GlobalSearchModal open={manager&&searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  )
}
