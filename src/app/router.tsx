import { lazy } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { NotFoundPage } from '@/components/shared/NotFoundPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { SignupPage } from '@/features/auth/SignupPage';
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { PublicOnlyRoute } from '@/features/auth/PublicOnlyRoute';

/**
 * The authenticated pages are split into their own chunks. The dashboard,
 * forecast and reports pages pull in charting code, and invoice pages pull in
 * PDF generation, so loading them only when visited keeps the first paint small.
 */
const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const InvoicesPage = lazy(() =>
  import('@/features/invoices/InvoicesPage').then((module) => ({ default: module.InvoicesPage })),
);
const InvoiceFormPage = lazy(() =>
  import('@/features/invoices/InvoiceFormPage').then((module) => ({ default: module.InvoiceFormPage })),
);
const InvoiceDetailPage = lazy(() =>
  import('@/features/invoices/InvoiceDetailPage').then((module) => ({ default: module.InvoiceDetailPage })),
);
const InvoicePrintPage = lazy(() =>
  import('@/features/invoices/InvoicePrintPage').then((module) => ({ default: module.InvoicePrintPage })),
);
const PaymentsPage = lazy(() =>
  import('@/features/payments/PaymentsPage').then((module) => ({ default: module.PaymentsPage })),
);
const ForecastPage = lazy(() =>
  import('@/features/forecast/ForecastPage').then((module) => ({ default: module.ForecastPage })),
);
const CustomersPage = lazy(() =>
  import('@/features/customers/CustomersPage').then((module) => ({ default: module.CustomersPage })),
);
const CustomerDetailPage = lazy(() =>
  import('@/features/customers/CustomerDetailPage').then((module) => ({ default: module.CustomerDetailPage })),
);
const ExpensesPage = lazy(() =>
  import('@/features/expenses/ExpensesPage').then((module) => ({ default: module.ExpensesPage })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })),
);
const ReportsPage = lazy(() =>
  import('@/features/reports/ReportsPage').then((module) => ({ default: module.ReportsPage })),
);

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      { path: 'login', element: <LoginPage /> },
      { path: 'signup', element: <SignupPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  { path: 'reset-password', element: <ResetPasswordPage /> },
  {
    element: <ProtectedRoute />,
    children: [
      {
        path: '/',
        element: <AppShell />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'invoices', element: <InvoicesPage /> },
          { path: 'invoices/new', element: <InvoiceFormPage /> },
          { path: 'invoices/:id', element: <InvoiceDetailPage /> },
          { path: 'invoices/:id/edit', element: <InvoiceFormPage /> },
          { path: 'payments', element: <PaymentsPage /> },
          { path: 'reports', element: <ReportsPage /> },
          { path: 'forecast', element: <ForecastPage /> },
          { path: 'customers', element: <CustomersPage /> },
          { path: 'customers/:id', element: <CustomerDetailPage /> },
          { path: 'expenses', element: <ExpensesPage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      { path: 'invoices/:id/print', element: <InvoicePrintPage /> },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
