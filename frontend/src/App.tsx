import React from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import { AdminLayout } from './layouts/AdminLayout'
import { WorkxLogo } from './components/WorkxLogo'
import { LoginPage } from './pages/auth/LoginPage'
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage'
import { DashboardPage } from './pages/dashboard/DashboardPage'
import { CustomersPage } from './pages/customers/CustomersPage'
import { CustomerFormPage } from './pages/customers/CustomerFormPage'
import { CustomerViewPage } from './pages/customers/CustomerViewPage'
import { ItemsPage } from './pages/items/ItemsPage'
import { InvoicesPage } from './pages/invoices/InvoicesPage'
import { InvoiceFormPage } from './pages/invoices/InvoiceFormPage'
import { InvoiceViewPage } from './pages/invoices/InvoiceViewPage'
import { EstimatesPage } from './pages/estimates/EstimatesPage'
import { EstimateFormPage } from './pages/estimates/EstimateFormPage'
import { EstimateViewPage } from './pages/estimates/EstimateViewPage'
import { RecurringInvoicesPage } from './pages/recurring/RecurringInvoicesPage'
import { RecurringInvoiceFormPage } from './pages/recurring/RecurringInvoiceFormPage'
import { PaymentsPage } from './pages/payments/PaymentsPage'
import { PaymentFormPage } from './pages/payments/PaymentFormPage'
import { PaymentViewPage } from './pages/payments/PaymentViewPage'
import { ExpensesPage } from './pages/expenses/ExpensesPage'
import { ExpenseFormPage } from './pages/expenses/ExpenseFormPage'
import { ProjectsPage } from './pages/projects/ProjectsPage'
import { ProjectFormPage } from './pages/projects/ProjectFormPage'
import { ProjectTelemetryPage } from './pages/projects/ProjectTelemetryPage'
import { ColabPage } from './pages/colab/ColabPage'
import { ColabWorkspacePage } from './pages/colab/ColabWorkspacePage'
import { ColabManagePage } from './pages/colab/ColabManagePage'
import { ColabAiBuilderPage } from './pages/colab/ColabAiBuilderPage'
import { FilesPage } from './pages/FilesPage'
import { MeetsPage } from './pages/meets/MeetsPage'
import { ReportsPage } from './pages/reports/ReportsPage'
import { SettingsPage } from './pages/settings/SettingsPage'
import { UsersPage } from './pages/users/UsersPage'
import { InvoicePublicPage } from './pages/public/InvoicePublicPage'
import { PaymentSuccessPage } from './pages/public/PaymentSuccessPage'
import {
  CustomerPortalDashboard,
  CustomerPortalDocs,
  CustomerPortalLayout,
  CustomerPortalLogin,
} from './pages/portal/CustomerPortalPages'

function ProtectedAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-app-canvas px-4">
        <div className="surface-card rounded-2xl border border-slate-200/85 dark:border-slate-800 px-6 py-4 flex items-center gap-3 text-sm font-medium text-slate-500 dark:text-slate-400">
          <WorkxLogo variant="mark" className="w-5 h-5 shrink-0" alt="workx" />
          <span className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-700 border-t-[var(--brand-primary)] animate-spin shrink-0" />
          <span>Loading workx...</span>
        </div>
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  return <>{children}</>
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public Auth */}
        <Route path="/" element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />

        {/* Public Email-Token Document Views */}
        <Route path="/customer/invoices/view/:hash" element={<InvoicePublicPage docType="invoice" />} />
        <Route path="/customer/estimates/view/:hash" element={<InvoicePublicPage docType="estimate" />} />
        <Route path="/customer/payments/view/:hash" element={<InvoicePublicPage docType="payment" />} />
        <Route path="/payments/success" element={<PaymentSuccessPage />} />

        {/* Customer Portal */}
        <Route path="/:company/customer/login" element={<CustomerPortalLogin />} />
        <Route path="/:company/customer" element={<CustomerPortalLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<CustomerPortalDashboard />} />
          <Route path="invoices" element={<CustomerPortalDocs type="invoices" />} />
          <Route path="estimates" element={<CustomerPortalDocs type="estimates" />} />
          <Route path="payments" element={<CustomerPortalDocs type="payments" />} />
        </Route>

        {/* Admin App */}
        <Route
          path="/admin"
          element={
            <ProtectedAdmin>
              <AdminLayout />
            </ProtectedAdmin>
          }
        >
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />

          <Route path="customers" element={<CustomersPage />} />
          <Route path="customers/create" element={<CustomerFormPage />} />
          <Route path="customers/:id/edit" element={<CustomerFormPage />} />
          <Route path="customers/:id/view" element={<CustomerViewPage />} />

          <Route path="items" element={<ItemsPage />} />

          <Route path="invoices" element={<InvoicesPage />} />
          <Route path="invoices/create" element={<InvoiceFormPage />} />
          <Route path="invoices/:id/edit" element={<InvoiceFormPage />} />
          <Route path="invoices/:id/view" element={<InvoiceViewPage />} />

          <Route path="estimates" element={<EstimatesPage />} />
          <Route path="estimates/create" element={<EstimateFormPage />} />
          <Route path="estimates/:id/edit" element={<EstimateFormPage />} />
          <Route path="estimates/:id/view" element={<EstimateViewPage />} />

          <Route path="recurring-invoices" element={<RecurringInvoicesPage />} />
          <Route path="recurring-invoices/create" element={<RecurringInvoiceFormPage />} />
          <Route path="recurring-invoices/:id/edit" element={<RecurringInvoiceFormPage />} />

          <Route path="payments" element={<PaymentsPage />} />
          <Route path="payments/create" element={<PaymentFormPage />} />
          <Route path="payments/:id/edit" element={<PaymentFormPage />} />
          <Route path="payments/:id/view" element={<PaymentViewPage />} />

          <Route path="expenses" element={<ExpensesPage />} />
          <Route path="expenses/create" element={<ExpenseFormPage />} />
          <Route path="expenses/:id/edit" element={<ExpenseFormPage />} />

          <Route path="colab" element={<ColabPage />} />
          <Route path="colab/ai" element={<ColabAiBuilderPage />} />
          <Route path="colab/create" element={<ColabManagePage isNew />} />
          <Route path="colab/workspace/:slug" element={<ColabWorkspacePage />} />
          <Route path="colab/manage/:slug" element={<ColabManagePage />} />
          <Route path="colab/local/create" element={<ProjectFormPage />} />
          <Route path="colab/local/:id/edit" element={<ProjectFormPage />} />
          <Route path="colab/local/:id/activity" element={<ProjectTelemetryPage />} />

          <Route path="files" element={<FilesPage />} />
          <Route path="meets" element={<MeetsPage />} />
          <Route path="meets/:id" element={<MeetsPage />} />

          <Route path="projects" element={<Navigate to="/admin/colab" replace />} />
          <Route path="projects/create" element={<ProjectFormPage />} />
          <Route path="projects/:id/edit" element={<ProjectFormPage />} />
          <Route path="projects/:id/activity" element={<ProjectTelemetryPage />} />

          <Route path="reports" element={<ReportsPage />} />
          <Route path="users" element={<UsersPage />} />

          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/account" element={<SettingsPage initialTab="account" />} />
          <Route path="settings/integrations" element={<SettingsPage initialTab="integrations" />} />
          <Route path="settings/colab" element={<SettingsPage initialTab="integrations" initialIntegration="colab" />} />
          <Route path="settings/colab-keys" element={<SettingsPage initialTab="integrations" initialIntegration="colabKeys" />} />
          <Route path="settings/zoom" element={<SettingsPage initialTab="integrations" initialIntegration="zoom" />} />
        </Route>

        <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
