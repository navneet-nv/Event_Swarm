import {
  formatPaise,
  type Registration,
  type RegistrationStatus,
  type Role,
} from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { SelectField } from '@/components/SelectField';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { download, toCsv } from '@/lib/csv';
import { useDebounced } from '@/lib/use-debounced';
import { RefundForm } from './RefundForm';
import { useRegistrationChanges, useRegistrations, useTicketTypes } from './api';

type Ids = { orgId: string; eventId: string };
type Changes = ReturnType<typeof useRegistrationChanges>;
const showError = { onError: (error: Error) => toast.error(error.message) };

const STATUS_TEXT: Record<RegistrationStatus, string> = {
  confirmed: 'Has a ticket',
  unconfirmed: 'Has to confirm',
  unpaid: 'Has to pay',
  waiting: 'Waiting',
  cancelled: 'Cancelled',
  expired: 'Not confirmed in time',
};
const FILTERS = [
  { value: '', text: 'Everybody' },
  ...Object.entries(STATUS_TEXT).map(([value, text]) => ({ value, text })),
];

/** One column for each question that anybody has answered. */
function toTable(list: Registration[]): string[][] {
  const questions = [
    ...new Set(list.flatMap(({ answers }) => answers.map(({ question }) => question))),
  ];
  const head = [
    'Name',
    'Email',
    'Ticket',
    'Paid in ₹',
    'Given back in ₹',
    'Status',
    'Checked in',
    'Wants news',
    'Registered',
  ];
  return [
    [...head, ...questions],
    ...list.map((one) => [
      one.name,
      one.email ?? '',
      one.ticketType,
      String(one.paidPaise / 100),
      String(one.refundedPaise / 100),
      STATUS_TEXT[one.status],
      one.checkedInAt ?? '',
      one.wantsNews ? 'yes' : 'no',
      one.createdAt,
      ...questions.map(
        (label) => one.answers.find(({ question }) => question === label)?.answer ?? '',
      ),
    ]),
  ];
}

type RowProps = { ids: Ids & { role: Role }; registration: Registration; changes: Changes };
function Row({ ids, registration, changes }: RowProps) {
  const { id, name, email, ticketType, status, answers, mail, code, checkedInAt } = registration;
  const isLive = status !== 'cancelled' && status !== 'expired';
  const { paidPaise, refundedPaise } = registration;
  const [isRefunding, setRefunding] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/ticket/${code}`);
      toast.success('The link is copied. Whoever has it has the ticket.');
    } catch {
      toast.error('The browser did not allow it.');
    }
  };
  return (
    <li className="space-y-2 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-52 flex-1">
          <span className="block font-medium">{name}</span>
          <span className="block text-sm wrap-anywhere text-muted-foreground">
            {[
              email,
              ticketType,
              paidPaise > 0 && `${formatPaise(paidPaise)} paid`,
              refundedPaise > 0 && `${formatPaise(refundedPaise)} given back`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <Badge variant={status === 'confirmed' ? 'default' : 'secondary'}>
          {checkedInAt ? 'Is here' : STATUS_TEXT[status]}
        </Badge>
        {paidPaise > refundedPaise && !isRefunding && (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Give money back: ${name}`}
            onClick={() => setRefunding(true)}
          >
            Give money back
          </Button>
        )}
        {isLive && (
          <span className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              aria-label={`Copy link: ${name}`}
              onClick={() => void copy()}
            >
              Copy link
            </Button>
            {email && (
              <Button
                size="sm"
                variant="outline"
                aria-label={`Send again: ${name}`}
                disabled={changes.send.isPending}
                onClick={() =>
                  changes.send.mutate(id, {
                    ...showError,
                    onSuccess: () => toast.success(`The email to ${name} is on its way.`),
                  })
                }
              >
                Send again
              </Button>
            )}
            <ConfirmButton
              size="sm"
              variant="outline"
              aria-label={`Cancel: ${name}`}
              question={`Cancel the ticket of ${name}?`}
              consequence="It is not valid at the door any more, and the place is free. They are not told."
              action="Cancel the ticket"
              onConfirm={() => changes.cancel.mutate(id, showError)}
            >
              Cancel
            </ConfirmButton>
          </span>
        )}
      </div>
      {mail === 'failed' && (
        <p className="text-sm text-destructive">
          The email could not be delivered. Is the address right?
        </p>
      )}
      {isRefunding && (
        <RefundForm {...ids} registration={registration} onClose={() => setRefunding(false)} />
      )}
      {answers.length > 0 && (
        <dl className="grid gap-x-3 text-sm sm:grid-cols-[auto_1fr]">
          {answers.map(({ question, answer }) => (
            <div key={question} className="contents">
              <dt className="text-muted-foreground">{question}</dt>
              <dd className="break-words">{answer}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

function AddGuest({ orgId, eventId, changes }: Ids & { changes: Changes }) {
  const types = useTicketTypes(orgId, eventId);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [chosen, setChosen] = useState('');
  const list = types.data ?? [];
  const ticketTypeId = chosen || (list[0]?.id ?? '');
  if (list.length === 0) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    changes.add.mutate(
      { ticketTypeId, name, email: email.trim() || null },
      {
        onSuccess: () => {
          setName('');
          setEmail('');
        },
      },
    );
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-3 rounded-lg border p-4">
      <h3 className="font-medium">Let somebody in yourself</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          label="Name of the guest"
          value={name}
          maxLength={200}
          onChange={({ target }) => setName(target.value)}
        />
        <TextField
          label="Email address (optional)"
          type="email"
          value={email}
          onChange={({ target }) => setEmail(target.value)}
        />
        <SelectField
          label="Ticket"
          value={ticketTypeId}
          options={list.map((type) => ({ value: type.id, text: type.name }))}
          onChange={({ target }) => setChosen(target.value)}
        />
      </div>
      {changes.add.error && (
        <p role="alert" className="text-destructive">
          {changes.add.error.message}
        </p>
      )}
      <Button type="submit" variant="outline" disabled={!name.trim() || changes.add.isPending}>
        Give a ticket
      </Button>
    </form>
  );
}

type Props = Ids & { role: Role; eventName: string };
/** Who comes. */
export function Registrations({ orgId, eventId, role, eventName }: Props) {
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<RegistrationStatus | ''>('');
  const q = useDebounced(typed.trim());
  const registrations = useRegistrations(orgId, eventId, { q, status: status || null });
  const changes = useRegistrationChanges(orgId, eventId);
  const save = () =>
    changes.readAll.mutate(undefined, {
      ...showError,
      onSuccess: (list) => download(`${eventName}.csv`, toCsv(toTable(list))),
    });
  return (
    <div className="space-y-4">
      <AddGuest orgId={orgId} eventId={eventId} changes={changes} />
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Search by name or address"
          type="search"
          className="min-w-52 flex-1"
          value={typed}
          onChange={({ target }) => setTyped(target.value)}
        />
        <SelectField
          label="Show"
          value={status}
          options={FILTERS}
          onChange={({ target }) => setStatus(target.value as RegistrationStatus | '')}
        />
        <Button variant="outline" disabled={changes.readAll.isPending} onClick={save}>
          Save as CSV
        </Button>
      </div>
      <QueryState query={registrations}>
        {({ pages }) => {
          const list = pages.flatMap(({ data }) => data);
          if (list.length === 0) return <p>{q || status ? 'Nobody matches.' : 'Nobody yet.'}</p>;
          return (
            <>
              <ul aria-label="Registrations" className="divide-y rounded-lg border">
                {list.map((registration) => (
                  <Row
                    key={registration.id}
                    ids={{ orgId, eventId, role }}
                    registration={registration}
                    changes={changes}
                  />
                ))}
              </ul>
              {registrations.hasNextPage && (
                <Button variant="outline" onClick={() => void registrations.fetchNextPage()}>
                  Show more
                </Button>
              )}
            </>
          );
        }}
      </QueryState>
    </div>
  );
}
