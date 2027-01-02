import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from '../../src/components/ui/sonner';
import { ActionsPage } from '../../src/features/actions/ActionsPage';
import { AssistantPage } from '../../src/features/assistant/AssistantPage';
import { CallsPage } from '../../src/features/calls/CallsPage';
import { ConnectPage } from '../../src/features/connect/ConnectPage';
import { EventsPage } from '../../src/features/events/EventsPage';
import { HelplinePage } from '../../src/features/helpline/HelplinePage';
import { HistoryPage } from '../../src/features/events/HistoryPage';
import { SchedulePage } from '../../src/features/events/SchedulePage';
import { ImportPage } from '../../src/features/imports/ImportPage';
import { StartImportPage } from '../../src/features/imports/StartImportPage';
import { InvitePage } from '../../src/features/members/InvitePage';
import { MembersPage } from '../../src/features/members/MembersPage';
import { MessagesPage } from '../../src/features/messages/MessagesPage';
import { OrganizationsPage } from '../../src/features/organizations/OrganizationsPage';
import { PeoplePage } from '../../src/features/people/PeoplePage';
import { ProposalsPage } from '../../src/features/proposals/ProposalsPage';
import { PublicEventPage } from '../../src/features/public/PublicEventPage';
import { UnsubscribePage } from '../../src/features/public/UnsubscribePage';
import { ContestPage } from '../../src/features/contest/ContestPage';
import { JudgePage } from '../../src/features/contest/JudgePage';
import { AfterwardsPage } from '../../src/features/attendee/AfterwardsPage';
import { CertificatePage } from '../../src/features/attendee/CertificatePage';
import { MoneyPage } from '../../src/features/money/MoneyPage';
import { SponsorPage } from '../../src/features/money/SponsorPage';
import { SponsorsPage } from '../../src/features/money/SponsorsPage';
import { LivePage } from '../../src/features/live/LivePage';
import { TalksPage } from '../../src/features/talks/TalksPage';
import { TicketPage } from '../../src/features/public/TicketPage';
import { TicketsPage } from '../../src/features/tickets/TicketsPage';
import { CheckInPage } from '../../src/features/door/CheckInPage';
import { DoorPage } from '../../src/features/door/DoorPage';
import { createApiClient } from '../../src/lib/api-client';
import { ApiClientContext } from '../../src/lib/api-client-context';
import { createQueryClient } from '../../src/lib/query-client';
import { API_URL } from './fixtures';

export function renderPage(address: string) {
  const api = createApiClient({ baseUrl: API_URL, getToken: () => Promise.resolve('t') });
  const router = createMemoryRouter(
    [
      { path: '/app', Component: OrganizationsPage },
      { path: '/app/orgs/:orgId', Component: EventsPage },
      { path: '/app/orgs/:orgId/members', Component: MembersPage },
      { path: '/invite/:token', Component: InvitePage },
      { path: '/e/:slug', Component: PublicEventPage },
      { path: '/app/orgs/:orgId/people/import', Component: StartImportPage },
      { path: '/app/orgs/:orgId/events/:eventId/import', Component: StartImportPage },
      { path: '/app/orgs/:orgId/imports/:importId', Component: ImportPage },
      { path: '/app/orgs/:orgId/proposals', Component: ProposalsPage },
      { path: '/app/orgs/:orgId/events/:eventId/helpline', Component: HelplinePage },
      { path: '/app/orgs/:orgId/events/:eventId/messages', Component: MessagesPage },
      { path: '/app/orgs/:orgId/events/:eventId/calls', Component: CallsPage },
      { path: '/app/orgs/:orgId/events/:eventId/tickets', Component: TicketsPage },
      { path: '/app/orgs/:orgId/events/:eventId/check-in', Component: CheckInPage },
      { path: '/app/orgs/:orgId/events/:eventId/talks', Component: TalksPage },
      { path: '/app/orgs/:orgId/events/:eventId/live', Component: LivePage },
      { path: '/app/orgs/:orgId/events/:eventId/contest', Component: ContestPage },
      { path: '/judge', Component: JudgePage },
      { path: '/app/orgs/:orgId/events/:eventId/afterwards', Component: AfterwardsPage },
      { path: '/app/orgs/:orgId/events/:eventId/money', Component: MoneyPage },
      { path: '/app/orgs/:orgId/events/:eventId/sponsors', Component: SponsorsPage },
      { path: '/sponsor', Component: SponsorPage },
      { path: '/certificate/:code?', Component: CertificatePage },
      { path: '/door', Component: DoorPage },
      { path: '/ticket/:code', Component: TicketPage },
      { path: '/unsubscribe/:token', Component: UnsubscribePage },
      { path: '/app/orgs/:orgId/events/:eventId/connect', Component: ConnectPage },
      { path: '/app/orgs/:orgId/events/:eventId/assistant', Component: AssistantPage },
      { path: '/app/orgs/:orgId/actions', Component: ActionsPage },
      { path: '/app/orgs/:orgId/people', Component: PeoplePage },
      { path: '/app/orgs/:orgId/events/:eventId/history', Component: HistoryPage },
      { path: '/app/orgs/:orgId/events/:eventId', Component: SchedulePage },
    ],
    { initialEntries: [address] },
  );
  render(
    <ApiClientContext value={api}>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
      <Toaster />
    </ApiClientContext>,
  );
  return { path: () => router.state.location.pathname };
}
