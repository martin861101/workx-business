import React, { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { Button, Input } from '../../components/ui/Primitives'
import { WorkxLogo } from '../../components/WorkxLogo'
import { ThemeSwitcher } from '../../components/ThemeSwitcher'

export function ResetPasswordPage() {
  const { token } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const [email, setEmail] = useState(searchParams.get('email') || '')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await api.post('/auth/reset/password', { email, token, password })
      toast.success('Password updated', 'You can now sign in with your new password.')
      navigate('/login')
    } catch (err: any) {
      toast.error('Reset failed', err?.response?.data?.message || 'Invalid or expired token.')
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
          <h1 className="text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white mb-5">
            Set a new password
          </h1>
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email Address"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              label="New Password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Updating...' : 'Reset Password'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
