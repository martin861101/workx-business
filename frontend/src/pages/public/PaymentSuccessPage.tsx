import { useSearchParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { WorkxLogo } from '../../components/WorkxLogo'

export function PaymentSuccessPage() {
  const [searchParams] = useSearchParams()
  const reference = searchParams.get('reference') || searchParams.get('trxref')

  return (
    <div className="min-h-dvh flex items-center justify-center bg-app-canvas p-4 sm:p-6">
      <div className="surface-card w-full max-w-md rounded-2xl border border-slate-200/85 dark:border-slate-800 overflow-hidden text-center shadow-xl shadow-slate-950/10">
        <div aria-hidden="true" className="h-[3px] w-full workx-ribbon-bar" />
        <div className="p-6 sm:p-8">
          <WorkxLogo className="h-8 w-auto mx-auto mb-6" alt="workx" />

          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/20">
            <CheckCircle2 className="h-8 w-8" />
          </div>

          <h1 className="text-xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white">
            Payment verification
          </h1>

          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            We update your invoice after Paystack confirms the amount and currency. Check the invoice for your current balance.
          </p>

          {reference && (
            <div className="mt-5 inline-flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs">
              <span className="font-medium text-slate-500 dark:text-slate-400">
                Reference:
              </span>
              <code className="font-mono font-semibold text-slate-800 dark:text-slate-200 select-all break-all">
                {reference}
              </code>
            </div>
          )}

          <p className="mt-6 text-xs text-slate-400 dark:text-slate-500">
            You may safely close this window.
          </p>
        </div>
      </div>
    </div>
  )
}
