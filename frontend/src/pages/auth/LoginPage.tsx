import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Eye,
  EyeOff,
  ArrowRight,
  Mail,
  Lock,
  Loader2,
} from 'lucide-react'
import { api } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useTheme } from '../../context/ThemeContext'
import { useToast } from '../../context/ToastContext'
import { WorkxLogo } from '../../components/WorkxLogo'
import {
  GraffitiBrandBadgeDrip,
  GraffitiBrushUnderline,
  GraffitiButtonCyanDrip,
  GraffitiCornerSplatter,
  GraffitiCrownSticker,
  GraffitiCrownSvg,
  GraffitiLoginFeatureIcon,
  GraffitiWSticker,
} from '../../components/GraffitiDecor'

export function LoginPage() {
  const navigate = useNavigate()
  const { refreshBootstrap } = useAuth()
  const { appTheme } = useTheme()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const res = await api.post('/auth/login', { email, password })
      localStorage.setItem('cashtrack_token', res.data.token)
      if (res.data.companies?.[0]?.id) {
        localStorage.setItem('cashtrack_company_id', String(res.data.companies[0].id))
      }
      await refreshBootstrap()
      toast.success('Welcome back!', `Signed in as ${res.data.user.name}`)
      navigate('/admin/dashboard')
    } catch (err: any) {
      toast.error('Login failed', err?.response?.data?.message || 'Invalid email or password')
    } finally {
      setLoading(false)
    }
  }

  if (appTheme === 'graffiti') {
    return (
      <div className="min-h-svh w-full graffiti-login-stage relative overflow-hidden flex flex-col justify-between text-white">
        {/* Subtle dark readability vignette near bottom cityscape */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#06070d]/85 via-[#06070d]/35 to-transparent"
        />

        {/* Top-Left Brand Header */}
        <header className="relative z-10 px-6 pt-6 sm:px-10 sm:pt-7 lg:px-14 lg:pt-8">
          <div className="inline-flex items-center gap-3.5 select-none">
            <div className="relative w-11 h-11 rounded-[12px] bg-[#101222]/85 border border-fuchsia-400/55 shadow-[0_0_20px_rgba(192,38,211,0.5)] flex items-center justify-center shrink-0">
              <WorkxLogo variant="mark" className="w-6 h-6" alt="workx" />
              <GraffitiBrandBadgeDrip className="pointer-events-none absolute -bottom-3.5 left-1/2 -translate-x-1/2 w-10 h-4" />
            </div>
            <div>
              <div className="relative inline-block">
                <span className="text-[27px] font-bold tracking-[-0.03em] leading-none text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.75)]">
                  workx
                </span>
                <GraffitiCrownSvg
                  color="cyan"
                  withDrips
                  className="pointer-events-none absolute -top-5 -right-7 w-9 h-8 rotate-[8deg]"
                />
              </div>
              <div className="text-[10px] font-medium tracking-[0.19em] uppercase text-white/85 mt-1 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
                BY HOOKITUP SOLUTIONS
              </div>
            </div>
          </div>
        </header>

        {/* Center-Right Glassmorphic Sign-In Card */}
        <main className="relative z-10 flex-1 flex items-center justify-center lg:justify-end px-4 sm:px-8 lg:pr-[6%] xl:pr-[7.5%] py-6">
          <div className="relative w-full max-w-[440px] sm:max-w-[470px] workx-rise">
            {/* Floating Die-Cut Crown Sticker (Top-Right) */}
            <GraffitiCrownSticker className="pointer-events-none select-none absolute -top-6 -right-3 sm:-top-7 sm:-right-4 z-20 w-16 h-14 sm:w-[78px] sm:h-[66px] rotate-[16deg]" />

            {/* Floating Die-Cut W Sticker (Bottom-Right) */}
            <GraffitiWSticker className="absolute -bottom-7 -right-4 sm:-bottom-8 sm:-right-6 z-20 w-20 h-20 sm:w-[92px] sm:h-[92px] -rotate-[12deg]" />

            {/* Smoked Neon Glass Card */}
            <div className="graffiti-glass-card rounded-[26px] relative">
              {/* Clipped Interior Corner Splatters & Ambient Rim Glows */}
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[26px] overflow-hidden">
                <div
                  className="absolute -top-14 -right-12 w-56 h-56 rounded-full opacity-55 blur-2xl"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(236,72,153,0.68) 0%, rgba(168,85,247,0.38) 50%, transparent 75%)',
                  }}
                />
                <div
                  className="absolute -bottom-16 -left-10 w-52 h-44 rounded-full opacity-45 blur-2xl"
                  style={{
                    background: 'radial-gradient(circle, rgba(0,240,255,0.42) 0%, transparent 72%)',
                  }}
                />
                <div
                  className="absolute -bottom-14 -right-10 w-56 h-48 rounded-full opacity-50 blur-2xl"
                  style={{
                    background: 'radial-gradient(circle, rgba(192,38,211,0.52) 0%, transparent 72%)',
                  }}
                />
                <GraffitiCornerSplatter variant="purple-tr" className="opacity-100 w-52 sm:w-60" />
              </div>

              {/* Card Body */}
              <div className="relative z-10 px-7 py-8 sm:px-9 sm:py-9">
                {/* Brand Lockup Inside Card */}
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-[13px] bg-white/[0.08] border border-white/25 shadow-[0_0_20px_rgba(56,189,248,0.18)] flex items-center justify-center shrink-0">
                    <WorkxLogo variant="mark" className="w-7 h-7" alt="workx" />
                  </div>
                  <div>
                    <div className="text-[26px] font-bold tracking-[-0.03em] leading-none text-white">
                      workx
                    </div>
                    <div className="text-[10.5px] font-medium tracking-[0.18em] uppercase text-white/80 mt-1">
                      BY HOOKITUP SOLUTIONS
                    </div>
                  </div>
                </div>

                <h1 className="text-[20px] sm:text-[22px] font-bold tracking-[-0.02em] text-white mt-7 mb-5">
                  Sign In to Your Workspace
                </h1>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="login-email" className="sr-only">
                      Email address
                    </label>
                    <div className="relative">
                      <Mail
                        aria-hidden="true"
                        className="w-[18px] h-[18px] text-white/80 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      />
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Email address"
                        className="w-full min-h-[48px] rounded-[12px] border border-white/22 bg-white/[0.06] pl-11 pr-4 py-3 text-sm text-white placeholder:text-white/75 hover:border-white/35 focus:outline-none focus:border-cyan-300/80 focus:ring-2 focus:ring-cyan-400/30 transition-[border-color,box-shadow,background-color] duration-150"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className="sr-only">
                      Password
                    </label>
                    <div className="relative">
                      <Lock
                        aria-hidden="true"
                        className="w-[18px] h-[18px] text-white/80 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                      />
                      <input
                        id="login-password"
                        type={showPass ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password"
                        className="w-full min-h-[48px] rounded-[12px] border border-white/22 bg-white/[0.06] pl-11 pr-11 py-3 text-sm text-white placeholder:text-white/75 hover:border-white/35 focus:outline-none focus:border-cyan-300/80 focus:ring-2 focus:ring-cyan-400/30 transition-[border-color,box-shadow,background-color] duration-150"
                      />
                      <button
                        type="button"
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPass((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-lg text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        {showPass ? <Eye className="w-[18px] h-[18px]" /> : <EyeOff className="w-[18px] h-[18px]" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end pt-0.5 pb-1">
                    <Link
                      to="/forgot-password"
                      className="text-[13px] font-medium text-white/90 underline underline-offset-4 hover:text-cyan-300 transition-colors"
                    >
                      Forgot password?
                    </Link>
                  </div>

                  <div className="relative pb-2">
                    <button
                      type="submit"
                      disabled={loading}
                      className="group relative z-10 w-full min-h-[52px] flex items-center justify-center gap-2 rounded-full graffiti-signin-btn text-white font-bold py-3 px-5 text-[15px] tracking-[0.01em] active:scale-[0.985] transition-[filter,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 cursor-pointer disabled:opacity-60 disabled:active:scale-100"
                    >
                      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                      {!loading && (
                        <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                      )}
                    </button>
                    {/* Glowing Cyan Splatter & Paint Drips off Bottom-Left of Button */}
                    <GraffitiButtonCyanDrip className="pointer-events-none select-none absolute -bottom-6 left-3 w-24 h-10 z-0" />
                  </div>
                </form>
              </div>
            </div>
          </div>
        </main>

        {/* Bottom 3-Column Feature Strip above Cityscape */}
        <footer className="relative z-10 w-full max-w-[1100px] mx-auto px-6 sm:px-10 pt-2 pb-10 sm:pb-16 lg:pb-24">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-0 items-start">
            <div className="flex items-start gap-3.5 md:pr-7 md:border-r md:border-white/20">
              <GraffitiLoginFeatureIcon variant="billing" className="w-11 h-12 shrink-0 -mt-0.5" />
              <div>
                <div className="text-[15px] font-bold text-white leading-snug drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
                  Billing &amp; Recurring
                </div>
                <div className="text-[13px] text-white/75 mt-0.5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
                  Invoices, quotes &amp; Paystack
                </div>
                <GraffitiBrushUnderline color="magenta" className="w-20 h-2.5 mt-1.5 ml-3" />
              </div>
            </div>

            <div className="flex items-start gap-3.5 md:px-7 md:border-r md:border-white/20">
              <GraffitiLoginFeatureIcon variant="colab" className="w-12 h-12 shrink-0 -mt-0.5" />
              <div>
                <div className="text-[15px] font-bold text-white leading-snug drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
                  Colab Workspaces
                </div>
                <div className="text-[13px] text-white/75 mt-0.5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
                  Shared client delivery hub
                </div>
                <GraffitiBrushUnderline color="cyan" className="w-20 h-2.5 mt-1.5 ml-3" />
              </div>
            </div>

            <div className="flex items-start gap-3.5 md:pl-7">
              <GraffitiLoginFeatureIcon variant="reports" className="w-11 h-12 shrink-0 -mt-0.5" />
              <div>
                <div className="text-[15px] font-bold text-white leading-snug drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
                  Reports &amp; PDFs
                </div>
                <div className="text-[13px] text-white/75 mt-0.5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
                  Multi-company statements
                </div>
                <GraffitiBrushUnderline color="magenta" className="w-20 h-2.5 mt-1.5 ml-3" />
              </div>
            </div>
          </div>
        </footer>
      </div>
    )
  }

  return (
    <div className="min-h-svh w-full grid grid-cols-1 lg:grid-cols-[44%_56%] bg-app-canvas relative">
      {/* Mobile / Tablet Top Brand Ribbon */}
      <div aria-hidden="true" className="h-[3px] w-full workx-ribbon-bar fixed top-0 left-0 right-0 z-20 lg:hidden" />

      {/* Left Column — Sign-In Surface */}
      <div className="flex flex-col justify-between p-6 sm:p-10 lg:px-14 xl:px-16 pt-safe pb-safe lg:border-r border-slate-200/80 dark:border-slate-800/85">
        <div className="flex items-center justify-between gap-3">
          <WorkxLogo className="h-8 sm:h-9 w-auto max-w-[185px]" />
        </div>

        <main className="my-auto py-8 sm:py-12 max-w-[400px] w-full mx-auto workx-rise">
          <div className="mb-8">
            <div className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="w-2 h-2 rounded-full workx-ribbon-bar shrink-0" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                WORKX WORKSPACE
              </span>
            </div>
            <h1 className="text-2xl sm:text-[1.85rem] font-bold tracking-[-0.03em] text-slate-900 dark:text-white mt-2.5">
              Sign in to your account
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Manage invoices, estimates, client projects, and multi-company operations.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-[0.01em]"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail
                  aria-hidden="true"
                  className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full min-h-[46px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/90 pl-10 pr-4 py-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-[0.01em]"
                >
                  Password
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock
                  aria-hidden="true"
                  className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  id="login-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[46px] rounded-xl border border-slate-200/95 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/90 pl-10 pr-11 py-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 ring-brand focus:border-brand transition-[border-color,box-shadow] duration-150"
                />
                <button
                  type="button"
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPass((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="group w-full min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-brand hover:bg-brand-hover text-white font-semibold py-3 px-4 text-sm shadow-md shadow-black/15 active:scale-[0.985] transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 ring-brand focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 cursor-pointer disabled:opacity-60 disabled:active:scale-100"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              {!loading && (
                <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              )}
            </button>
          </form>
        </main>

        <footer className="max-w-[400px] w-full mx-auto pt-4 border-t border-slate-200/60 dark:border-slate-800/70 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-3">
          <span>© {new Date().getFullYear()} Hookitup Solutions</span>
          <a href="/api/docs" target="_blank" rel="noreferrer" className="font-medium hover:text-brand transition-colors">
            API Docs
          </a>
        </footer>
      </div>

      <div className="relative hidden lg:block overflow-hidden bg-[#080819]">
        <img
          src="/assets/img/login.png"
          alt="Workx by Hookitup Solutions — Run your business in one place."
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
      </div>
    </div>
  )
}
