import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Mail } from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Button, Input } from '../../components/ui/Primitives'
import { WorkxLogo } from '../../components/WorkxLogo'
import { ThemeSwitcher } from '../../components/ThemeSwitcher'

export function ForgotPasswordPage() {
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await api.post('/auth/password/email', { email })
      setSent(true)
      toast.success('Check your inbox', 'Password reset instructions sent.')
    } catch {
      toast.error('Request failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center bg-app-canvas p-4 sm:p-6 relative">
      <div className="fixed top-4 right-4 sm:top-6 sm:right-6 z-20">
        <ThemeSwitcher />
      </div>

      <div className="surface-card max-w-md w-full rounded-2xl border border-slate-200/85 dark:border-slate-800 overflow-hidden shadow-xl shadow-slate-950/10">
        <div aria-hidden="true" className="h-[3px] w-full workx-ribbon-bar" />
        <div className="p-6 sm:p-8">
          <WorkxLogo className="h-8 w-auto mb-6" />
          <h1 className="text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white">Reset your password</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 mb-6 leading-relaxed">
            Enter your email address and we will send you a password reset link.
          </p>
          {sent ? (
            <div className="p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-800/80 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-sm mb-4 leading-relaxed">
              If an account exists for <strong>{email}</strong>, a reset link has been sent.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                label="Email Address"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Button type="submit" className="w-full" disabled={loading}>
                <Mail className="w-4 h-4" />
                {loading ? 'Sending...' : 'Send Reset Link'}
              </Button>
            </form>
          )}
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand mt-6 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  )
}
