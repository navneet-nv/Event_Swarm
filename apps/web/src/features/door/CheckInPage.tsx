import {
  can,
  CheckInsSchema,
  CreatedDoorSchema,
  DOOR_HOURS,
  DoorListSchema,
  type CheckIns,
  type CreatedDoor,
  type Door,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QrCode } from '@/components/QrCode';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { formatTime } from '@/features/events/format';
import { useOrganization } from '@/features/organizations/api';
import { useApiClient } from '@/lib/api-client-context';

const LOOK_MS = 5000;

function useCheckIn(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  const queryKey = ['orgs', orgId, 'check-in', eventId];
  const onSettled = () => cache.invalidateQueries({ queryKey });
  return {
    numbers: useQuery({
      queryKey: [...queryKey, 'numbers'],
      queryFn: ({ signal }) => api.request(`${path}/check-ins`, { schema: CheckInsSchema, signal }),
      refetchInterval: LOOK_MS,
    }),
    doors: useQuery({
      queryKey: [...queryKey, 'doors'],
      queryFn: async ({ signal }) =>
        (await api.request(`${path}/doors`, { schema: DoorListSchema, signal })).data,
      refetchInterval: LOOK_MS,
    }),
    open: useMutation({
      mutationFn: (name: string) =>
        api.request(`${path}/doors`, { method: 'POST', body: { name }, schema: CreatedDoorSchema }),
      onSettled,
      // The key must not stay in the memory of the page longer than it is on the screen
      gcTime: 0,
    }),
    close: useMutation({
      mutationFn: (id: string) =>
        api.request(`${path}/doors/${id}`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
      onError: (error) => toast.error(error.message),
    }),
  };
}

function Numbers({ numbers, timezone }: { numbers: CheckIns; timezone: string }) {
  const { expected, here, byTicket, doubles } = numbers;
  return (
    <div className="space-y-4">
      <p role="status" className="display text-4xl">
        {here} of {expected} are here
      </p>
      {byTicket.length > 1 && (
        <ul aria-label="By ticket" className="text-sm">
          {byTicket.map((one) => (
            <li key={one.name}>
              {one.name}: {one.here} of {one.expected}
            </li>
          ))}
        </ul>
      )}
      {doubles.length > 0 && (
        <div className="space-y-2 rounded-lg border border-destructive p-4">
          <h3 className="font-medium">Let in twice with one ticket</h3>
          <ul className="text-sm">
            {doubles.map(({ name, at, door, firstAt }) => (
              <li key={`${name}${at}`}>
                {name}: at {formatTime(at, timezone)} at “{door}”
                {firstAt && `, but already in since ${formatTime(firstAt, timezone)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function NewDoor({ created }: { created: CreatedDoor }) {
  const link = `${window.location.origin}/door#${created.key}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Copied');
    } catch {
      toast.error('The browser did not allow it. Scan the code with the phone instead.');
    }
  };
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-6 rounded-lg border border-primary p-4"
    >
      <div className="w-48">
        <QrCode text={link} label={`The link for ${created.name}`} />
      </div>
      <div className="min-w-52 flex-1 space-y-3">
        <p>
          <strong>Scan this with the phone for “{created.name}”.</strong> It is shown only now. Who
          has it can let people in for {DOOR_HOURS} hours, and sees the names of the guests but no
          addresses. Nobody needs an account.
        </p>
        <Button variant="outline" onClick={() => void copy()}>
          Copy the link
        </Button>
      </div>
    </div>
  );
}

function DoorRow({ door, onClose }: { door: Door; onClose: () => void }) {
  const { name, letIn, lastSeenAt } = door;
  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <span className="min-w-52 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="block text-sm text-muted-foreground">
          {letIn} let in.{' '}
          {lastSeenAt
            ? `Last heard of at ${new Date(lastSeenAt).toLocaleTimeString()}.`
            : 'Not opened yet.'}
        </span>
      </span>
      <ConfirmButton
        size="sm"
        variant="outline"
        aria-label={`Lock out: ${name}`}
        question={`Lock out the phone at ${name}?`}
        consequence="It cannot let anybody in from its next contact on, and its list is deleted then."
        action="Lock it out"
        onConfirm={onClose}
      >
        Lock out
      </ConfirmButton>
    </li>
  );
}

/** How many are here, and the phones at the doors. */
export function CheckInPage() {
  const { orgId = '', eventId = '' } = useParams();
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const mayLook = !!organization.data && can(organization.data.role, 'people:check-in');
  return (
    <QueryState query={schedule}>
      {({ event }) => (
        <div className="space-y-8">
          <div>
            <Link
              to={`/app/orgs/${orgId}/events/${eventId}`}
              className="text-sm text-muted-foreground underline"
            >
              {event.name}
            </Link>
            <h1 className="display text-3xl">Check-in</h1>
            <p className="text-muted-foreground">
              Any phone can scan tickets. It goes on without internet and tells us everything later.
            </p>
          </div>
          {organization.data &&
            (mayLook ? (
              <CheckIn orgId={orgId} eventId={eventId} timezone={event.timezone} />
            ) : (
              <p>Only people who work at the door can see this.</p>
            ))}
        </div>
      )}
    </QueryState>
  );
}

function CheckIn({
  orgId,
  eventId,
  timezone,
}: {
  orgId: string;
  eventId: string;
  timezone: string;
}) {
  const { numbers, doors, open, close } = useCheckIn(orgId, eventId);
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    open.mutate(name, { onSuccess: () => setName('') });
  };
  return (
    <>
      <QueryState query={numbers}>
        {(data) => <Numbers numbers={data} timezone={timezone} />}
      </QueryState>
      <section aria-labelledby="doors" className="space-y-4">
        <h2 id="doors" className="display text-xl">
          Phones at the doors
        </h2>
        {open.data && <NewDoor created={open.data} />}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <TextField
            label="Where will the phone be?"
            placeholder="Main gate"
            className="min-w-52 flex-1"
            value={name}
            maxLength={60}
            error={open.error?.message}
            onChange={({ target }) => setName(target.value)}
          />
          <Button type="submit" disabled={!name.trim() || open.isPending}>
            Add a phone
          </Button>
        </form>
        <QueryState query={doors}>
          {(list) =>
            list.length > 0 && (
              <ul aria-label="Phones" className="divide-y rounded-lg border">
                {list.map((door) => (
                  <DoorRow key={door.id} door={door} onClose={() => close.mutate(door.id)} />
                ))}
              </ul>
            )
          }
        </QueryState>
      </section>
    </>
  );
}
