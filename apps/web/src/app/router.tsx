import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { LandingPage } from '@/features/landing/LandingPage';
import { ErrorFallback } from './ErrorFallback';
import { PageLoading } from './PageLoading';

/** Only the landing page is in the first download. Every other page loads when it is visited. */
export const routes: RouteObject[] = [
  {
    ErrorBoundary: ErrorFallback,
    HydrateFallback: PageLoading,
    children: [
      { path: '/', Component: LandingPage },
      {
        lazy: async () => ({ Component: (await import('./AccountRoot')).AccountRoot }),
        children: [
          {
            path: '/sign-in/*',
            lazy: async () => ({
              Component: (await import('@/features/auth/SignInPage')).SignInPage,
            }),
          },
          {
            path: '/sign-up/*',
            lazy: async () => ({
              Component: (await import('@/features/auth/SignUpPage')).SignUpPage,
            }),
          },
          {
            path: '/app',
            lazy: async () => ({ Component: (await import('./RequireAuth')).RequireAuth }),
            children: [
              {
                lazy: async () => ({ Component: (await import('./AppLayout')).AppLayout }),
                children: [
                  {
                    index: true,
                    lazy: async () => ({
                      Component: (await import('@/features/organizations/OrganizationsPage'))
                        .OrganizationsPage,
                    }),
                  },
                  {
                    path: 'orgs/:orgId',
                    lazy: async () => ({
                      Component: (await import('@/features/events/EventsPage')).EventsPage,
                    }),
                  },
                  {
                    path: 'orgs/:orgId/events/:eventId',
                    lazy: async () => ({
                      Component: (await import('@/features/events/SchedulePage')).SchedulePage,
                    }),
                  },
                ],
              },
            ],
          },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
