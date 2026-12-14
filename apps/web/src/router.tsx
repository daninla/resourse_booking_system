import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { AppLayout } from '@/components/AppLayout';
import { AuthPage } from '@/pages/AuthPage';
import { MyBookingsPage } from '@/pages/MyBookingsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ResourcePage } from '@/pages/ResourcePage';
import { ResourcesPage } from '@/pages/ResourcesPage';
import { RouteErrorPage } from '@/pages/RouteErrorPage';

export const routes: RouteObject[] = [
  {
    // Global error boundary: a crash in any page renders RouteErrorPage instead of a blank screen.
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/login', element: <AuthPage mode="login" /> },
      { path: '/register', element: <AuthPage mode="register" /> },
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to="/resources" replace /> },
          { path: 'resources', element: <ResourcesPage /> },
          { path: 'resources/:id', element: <ResourcePage /> },
          { path: 'bookings', element: <MyBookingsPage /> },
          {
            // Code-split: users never download the admin pages.
            path: 'admin',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminLayout')).AdminLayout }),
            children: [
              { index: true, element: <Navigate to="/admin/resources" replace /> },
              { path: 'resources', lazy: async () => ({ Component: (await import('@/pages/admin/AdminResourcesPage')).AdminResourcesPage }) },
              { path: 'bookings', lazy: async () => ({ Component: (await import('@/pages/admin/AdminBookingsPage')).AdminBookingsPage }) },
              { path: 'report', lazy: async () => ({ Component: (await import('@/pages/admin/ReportPage')).ReportPage }) },
              { path: 'audit', lazy: async () => ({ Component: (await import('@/pages/admin/AuditPage')).AuditPage }) },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
