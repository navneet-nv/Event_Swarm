import { can, type Permission, type Role } from '@elswarm/shared';
import {
  AwardIcon,
  BotIcon,
  CalendarDaysIcon,
  CheckCheckIcon,
  HistoryIcon,
  HouseIcon,
  LifeBuoyIcon,
  ListTodoIcon,
  MailIcon,
  MenuIcon,
  MessagesSquareIcon,
  PhoneIcon,
  RadioIcon,
  ScanLineIcon,
  TicketIcon,
  TrophyIcon,
  UploadIcon,
  UserCogIcon,
  UsersIcon,
  type LucideIcon,
  HandshakeIcon,
  WalletIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { useProposals } from '@/features/proposals/api';

type Item = { text: string; to: string; icon: LucideIcon; allow: Permission };
type Group = { title: string; items: Item[] };

const ORGANIZATION: Item[] = [
  { text: 'Events', to: '', icon: HouseIcon, allow: 'event:view' },
  { text: 'Approvals', to: '/proposals', icon: CheckCheckIcon, allow: 'agents:ask' },
  { text: 'People', to: '/people', icon: UsersIcon, allow: 'event:edit' },
  { text: 'Members', to: '/members', icon: UserCogIcon, allow: 'members:manage' },
  { text: 'Actions', to: '/actions', icon: ListTodoIcon, allow: 'agents:ask' },
];
const EVENT: Group[] = [
  {
    title: 'Plan',
    items: [
      { text: 'Schedule', to: '', icon: CalendarDaysIcon, allow: 'event:view' },
      { text: 'Assistant', to: '/assistant', icon: BotIcon, allow: 'agents:ask' },
      { text: 'Live', to: '/live', icon: RadioIcon, allow: 'people:check-in' },
      { text: 'Import', to: '/import', icon: UploadIcon, allow: 'event:edit' },
      { text: 'History', to: '/history', icon: HistoryIcon, allow: 'event:edit' },
    ],
  },
  {
    title: 'Reach people',
    items: [
      { text: 'Messages', to: '/messages', icon: MailIcon, allow: 'event:edit' },
      { text: 'Calls', to: '/calls', icon: PhoneIcon, allow: 'event:edit' },
    ],
  },
  {
    title: 'Money',
    items: [
      { text: 'Budget', to: '/money', icon: WalletIcon, allow: 'money:view' },
      { text: 'Sponsors', to: '/sponsors', icon: HandshakeIcon, allow: 'money:view' },
    ],
  },
  {
    title: 'Visitors',
    items: [
      { text: 'Tickets', to: '/tickets', icon: TicketIcon, allow: 'event:edit' },
      { text: 'Check-in', to: '/check-in', icon: ScanLineIcon, allow: 'people:check-in' },
      { text: 'Contest', to: '/contest', icon: TrophyIcon, allow: 'event:edit' },
      { text: 'Helpline', to: '/helpline', icon: LifeBuoyIcon, allow: 'event:edit' },
      { text: 'Talks', to: '/talks', icon: MessagesSquareIcon, allow: 'event:edit' },
      { text: 'Afterwards', to: '/afterwards', icon: AwardIcon, allow: 'event:edit' },
    ],
  },
];

function Items({ base, items, role }: { base: string; items: Item[]; role: Role }) {
  return (
    <ul className="space-y-0.5">
      {items
        .filter(({ allow }) => can(role, allow))
        .map(({ text, to, icon: Icon }) => (
          <li key={text}>
            <NavLink
              to={`${base}${to}`}
              end
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${isActive ? 'bg-accent font-medium text-accent-foreground' : 'hover:bg-muted'}`
              }
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {text}
            </NavLink>
          </li>
        ))}
    </ul>
  );
}

/** How many suggestions wait. They come from the assistant too, so nobody has to remember to look. */
function Waiting({ orgId }: { orgId: string }) {
  const proposals = useProposals(orgId, 'pending');
  const first = proposals.data?.pages[0];
  const count = first?.data.length ?? 0;
  if (count === 0) return null;
  return (
    <Link
      to={`/app/orgs/${orgId}/proposals`}
      className="flex items-center justify-between rounded-md border border-primary px-2.5 py-1.5 text-sm"
    >
      Waiting for a decision
      <strong>{first?.nextCursor ? `${count}+` : count}</strong>
    </Link>
  );
}

function Menu({ orgId, eventId }: { orgId: string; eventId: string | undefined }) {
  const organization = useOrganization(orgId);
  const { data } = organization;
  if (!data) return null;
  const base = `/app/orgs/${orgId}`;
  return (
    <nav aria-label="Menu" className="space-y-6">
      {can(data.role, 'agents:ask') && <Waiting orgId={orgId} />}
      {eventId && <EventMenu orgId={orgId} eventId={eventId} role={data.role} />}
      <div className="space-y-2">
        <Link to={base} className="block px-2.5 font-medium wrap-anywhere hover:underline">
          {data.name}
        </Link>
        <Items base={base} items={ORGANIZATION} role={data.role} />
      </div>
      <Link to="/app" className="block px-2.5 text-sm text-muted-foreground underline">
        All organisations
      </Link>
    </nav>
  );
}

function EventMenu({ orgId, eventId, role }: { orgId: string; eventId: string; role: Role }) {
  const schedule = useSchedule(orgId, eventId);
  const base = `/app/orgs/${orgId}/events/${eventId}`;
  return (
    <div className="space-y-4">
      <Link to={base} className="display block px-2.5 text-lg wrap-anywhere hover:underline">
        {schedule.data?.event.name ?? '…'}
      </Link>
      {EVENT.map(({ title, items }) =>
        items.some(({ allow }) => can(role, allow)) ? (
          <div key={title} className="space-y-1">
            <p className="px-2.5 text-xs text-muted-foreground">{title}</p>
            <Items base={base} items={items} role={role} />
          </div>
        ) : null,
      )}
    </div>
  );
}

/** Everything inside an organisation, with a menu beside it. On a phone the menu opens with a button. */
export function Frame() {
  const { orgId = '', eventId } = useParams();
  const { pathname } = useLocation();
  // Open on one page only: whoever has chosen something wants to see it, and not the menu
  const [openAt, setOpenAt] = useState<string | null>(null);
  const isOpen = openAt === pathname;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 md:flex-row md:gap-10">
      <div className="md:w-52 md:shrink-0">
        <Button
          variant="outline"
          aria-expanded={isOpen}
          className="md:hidden"
          onClick={() => setOpenAt(isOpen ? null : pathname)}
        >
          <MenuIcon aria-hidden="true" />
          Menu
        </Button>
        <div
          className={`${isOpen ? 'mt-3 rounded-lg border p-3' : 'hidden'} md:sticky md:top-6 md:mt-0 md:block md:max-h-[calc(100dvh-3rem)] md:overflow-y-auto md:border-0 md:p-0`}
        >
          <Menu orgId={orgId} eventId={eventId} />
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
