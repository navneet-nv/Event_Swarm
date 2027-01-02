import {
  can,
  fromLocal,
  isTimezone,
  localTimezone,
  TEMPLATES,
  timezones,
  type Template,
} from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { QueryState } from '@/components/QueryState';
import { TextField } from '@/components/TextField';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LeaveButton } from '@/features/members/LeaveButton';
import { useOrganization } from '@/features/organizations/api';
import { useCreateEvent, useEvents } from './api';
import { formatDay } from './format';

const ZONES = timezones();
const PLANS: [Template | '', string, string][] = [
  ['', 'Nothing yet', 'You add rooms and sessions yourself'],
  ['hackathon', 'A hackathon', 'Opening, work, mentors, presentations, prizes'],
  ['conference', 'A conference', 'Two halls with keynotes, talks and workshops'],
  ['fest', 'A college fest', 'Stage and ground, competitions, shows'],
  ['workshop', 'A workshop', 'One room, two parts a day'],
];

const FormSchema = z
  .object({
    name: z.string().trim().min(1, 'Give it a name').max(200),
    timezone: z.string().refine(isTimezone, 'Choose a time zone from the list'),
    firstDay: z.iso.date('Choose the first day'),
    lastDay: z.iso.date('Choose the last day'),
    template: z.enum(['', ...TEMPLATES]),
  })
  .refine(({ firstDay, lastDay }) => lastDay >= firstDay, {
    path: ['lastDay'],
    message: 'The last day is before the first',
  });

function CreateEventForm({ orgId }: { orgId: string }) {
  const create = useCreateEvent(orgId);
  const navigate = useNavigate();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(FormSchema),
    defaultValues: {
      name: '',
      timezone: localTimezone(),
      firstDay: '',
      lastDay: '',
      template: '' as Template | '',
    },
  });
  const { errors } = formState;

  const submit = handleSubmit(({ name, timezone, firstDay, lastDay, template }) => {
    // The event opens at the first minute of its first day and closes at the last of its last day
    const startsAt = fromLocal(`${firstDay}T00:00`, timezone);
    const endsAt = fromLocal(`${lastDay}T23:59`, timezone);
    if (!startsAt || !endsAt) return;
    create.mutate(
      { name, timezone, startsAt, endsAt, ...(template && { template }) },
      { onSuccess: ({ id }) => void navigate(`/app/orgs/${orgId}/events/${id}`) },
    );
  });

  return (
    <form noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <TextField label="Name of the event" error={errors.name?.message} {...register('name')} />
      <TextField
        label="Time zone"
        list="zones"
        error={errors.timezone?.message}
        {...register('timezone')}
      />
      <datalist id="zones">
        {ZONES.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      <TextField
        label="First day"
        type="date"
        error={errors.firstDay?.message}
        {...register('firstDay')}
      />
      <TextField
        label="Last day"
        type="date"
        error={errors.lastDay?.message}
        {...register('lastDay')}
      />
      <fieldset className="sm:col-span-2">
        <legend className="mb-1.5 text-sm font-medium">What should be in it already?</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {PLANS.map(([value, title, text]) => (
            <label
              key={title}
              className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 has-checked:border-primary has-checked:bg-accent"
            >
              <input
                type="radio"
                value={value}
                className="mt-1 accent-primary"
                {...register('template')}
              />
              <span>
                <span className="block font-medium">{title}</span>
                <span className="block text-sm text-muted-foreground">{text}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Rooms and sessions come as drafts that only your team can see. Change or delete what does
          not fit.
        </p>
      </fieldset>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create event'}
        </Button>
        {create.error && (
          <p role="alert" className="mt-2 text-destructive">
            {create.error.message}
          </p>
        )}
      </div>
    </form>
  );
}

export function EventsPage() {
  const { orgId = '' } = useParams();
  const organization = useOrganization(orgId);
  const events = useEvents(orgId);
  return (
    <QueryState query={organization}>
      {({ name, role }) => (
        <div className="space-y-8">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="display text-3xl">{name}</h1>
              <LeaveButton orgId={orgId} name={name} />
            </div>
          </div>
          <QueryState query={events}>
            {(list) =>
              list.length === 0 ? (
                <p>No events yet.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {list.map((event) => (
                    <li key={event.id}>
                      <Link
                        to={`/app/orgs/${orgId}/events/${event.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-muted"
                      >
                        <span>
                          <span className="block font-medium">{event.name}</span>
                          <span className="text-sm text-muted-foreground">
                            From {formatDay(event.startsAt, event.timezone)}
                          </span>
                        </span>
                        <Badge variant="secondary">{event.status}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryState>
          {can(role, 'event:edit') && (
            <section aria-labelledby="new-event" className="space-y-4">
              <h2 id="new-event" className="display text-xl">
                New event
              </h2>
              <CreateEventForm orgId={orgId} />
            </section>
          )}
        </div>
      )}
    </QueryState>
  );
}
