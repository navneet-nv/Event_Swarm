import { can } from '@elswarm/shared';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { useSchedule } from '@/features/events/api';
import { useMessageStatus } from '@/features/messages/api';
import { useOrganization } from '@/features/organizations/api';
import { FormBuilder } from './FormBuilder';
import { Registrations } from './Registrations';
import { TicketTypes } from './TicketTypes';

/** Everything about who comes: tickets, questions and the list. */
export function TicketsPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const status = useMessageStatus(orgId);
  const ids = { orgId, eventId };
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-10">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">Tickets</h1>
            <p className="text-muted-foreground">
              People register on the public page and get a ticket with a QR code.
            </p>
            {event.status !== 'published' && (
              <p role="status">Nobody can register before the event is published.</p>
            )}
            {status.data?.email === false && (
              <p role="status">
                No email service is connected to this server. People get their ticket on the screen
                at once, nobody confirms an address, and there is no waiting list.
              </p>
            )}
            {status.data?.payments === false && (
              <p role="status">
                No payment service is connected either, so only free tickets are given out.
              </p>
            )}
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'event:edit') ? (
                <>
                  <section aria-labelledby="kinds" className="space-y-4">
                    <h2 id="kinds" className="display text-xl">
                      Which tickets there are
                    </h2>
                    <TicketTypes {...ids} />
                  </section>
                  <section aria-labelledby="form" className="space-y-4">
                    <h2 id="form" className="display text-xl">
                      What you want to know
                    </h2>
                    <FormBuilder {...ids} />
                  </section>
                  <section aria-labelledby="who" className="space-y-4">
                    <h2 id="who" className="display text-xl">
                      Who comes
                    </h2>
                    <Registrations {...ids} role={role} eventName={event.name} />
                  </section>
                </>
              ) : (
                <p>Only people who plan events can see who comes.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
