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
        path: '/e/:slug',
        lazy: async () => ({
          Component: (await import('@/features/public/PublicEventPage')).PublicEventPage,
        }),
      },
      {
        path: '/door',
        lazy: async () => ({
          Component: (await import('@/features/door/DoorPage')).DoorPage,
        }),
      },
      {
        path: '/judge',
        lazy: async () => ({
          Component: (await import('@/features/contest/JudgePage')).JudgePage,
        }),
      },
      {
        path: '/sponsor',
        lazy: async () => ({
          Component: (await import('@/features/money/SponsorPage')).SponsorPage,
        }),
      },
      {
        path: '/certificate/:code?',
        lazy: async () => ({
          Component: (await import('@/features/attendee/CertificatePage')).CertificatePage,
        }),
      },
      {
        path: '/ticket/:code',
        lazy: async () => ({
          Component: (await import('@/features/public/TicketPage')).TicketPage,
        }),
      },
      {
        path: '/unsubscribe/:token',
        lazy: async () => ({
          Component: (await import('@/features/public/UnsubscribePage')).UnsubscribePage,
        }),
      },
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
            lazy: async () => ({ Component: (await import('./RequireAuth')).RequireAuth }),
            children: [
              {
                lazy: async () => ({ Component: (await import('./AppLayout')).AppLayout }),
                children: [
                  {
                    path: '/invite/:token',
                    lazy: async () => ({
                      Component: (await import('@/features/members/InvitePage')).InvitePage,
                    }),
                  },
                  {
                    path: '/app',
                    lazy: async () => ({
                      Component: (await import('@/features/organizations/OrganizationsPage'))
                        .OrganizationsPage,
                    }),
                  },
                  {
                    lazy: async () => ({ Component: (await import('./Frame')).Frame }),
                    children: [
                      {
                        path: '/app/orgs/:orgId',
                        lazy: async () => ({
                          Component: (await import('@/features/events/EventsPage')).EventsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/members',
                        lazy: async () => ({
                          Component: (await import('@/features/members/MembersPage')).MembersPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/people',
                        lazy: async () => ({
                          Component: (await import('@/features/people/PeoplePage')).PeoplePage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/people/import',
                        lazy: async () => ({
                          Component: (await import('@/features/imports/StartImportPage'))
                            .StartImportPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/import',
                        lazy: async () => ({
                          Component: (await import('@/features/imports/StartImportPage'))
                            .StartImportPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/imports/:importId',
                        lazy: async () => ({
                          Component: (await import('@/features/imports/ImportPage')).ImportPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/proposals',
                        lazy: async () => ({
                          Component: (await import('@/features/proposals/ProposalsPage'))
                            .ProposalsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/helpline',
                        lazy: async () => ({
                          Component: (await import('@/features/helpline/HelplinePage'))
                            .HelplinePage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/check-in',
                        lazy: async () => ({
                          Component: (await import('@/features/door/CheckInPage')).CheckInPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/tickets',
                        lazy: async () => ({
                          Component: (await import('@/features/tickets/TicketsPage')).TicketsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/messages',
                        lazy: async () => ({
                          Component: (await import('@/features/messages/MessagesPage'))
                            .MessagesPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/calls',
                        lazy: async () => ({
                          Component: (await import('@/features/calls/CallsPage')).CallsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/talks',
                        lazy: async () => ({
                          Component: (await import('@/features/talks/TalksPage')).TalksPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/live',
                        lazy: async () => ({
                          Component: (await import('@/features/live/LivePage')).LivePage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/contest',
                        lazy: async () => ({
                          Component: (await import('@/features/contest/ContestPage')).ContestPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/money',
                        lazy: async () => ({
                          Component: (await import('@/features/money/MoneyPage')).MoneyPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/sponsors',
                        lazy: async () => ({
                          Component: (await import('@/features/money/SponsorsPage')).SponsorsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/afterwards',
                        lazy: async () => ({
                          Component: (await import('@/features/attendee/AfterwardsPage'))
                            .AfterwardsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/connect',
                        lazy: async () => ({
                          Component: (await import('@/features/connect/ConnectPage')).ConnectPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/assistant',
                        lazy: async () => ({
                          Component: (await import('@/features/assistant/AssistantPage'))
                            .AssistantPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/actions',
                        lazy: async () => ({
                          Component: (await import('@/features/actions/ActionsPage')).ActionsPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId/history',
                        lazy: async () => ({
                          Component: (await import('@/features/events/HistoryPage')).HistoryPage,
                        }),
                      },
                      {
                        path: '/app/orgs/:orgId/events/:eventId',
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
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
