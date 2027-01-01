import {
  fromLocal,
  toLocal,
  type CreateSession,
  type Event,
  type Room,
  type Session,
} from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { PeoplePicker, type Chosen } from '@/features/people/PeoplePicker';

const time = z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time');
const FormSchema = z.object({
  title: z.string().trim().min(1, 'Give it a title').max(300),
  day: z.iso.date('Choose a day'),
  from: time,
  to: time,
  roomId: z.string(),
  audience: z.string().trim().max(200),
  publish: z.boolean(),
});

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type Props = {
  orgId: string;
  event: Event;
  rooms: Room[];
  /** For a change. Without it the form makes a new session. */
  session?: Session;
  isSaving: boolean;
  error: Error | null;
  onSave: (values: CreateSession, done: () => void) => void;
  onCancel?: () => void;
};

export function SessionForm(props: Props) {
  const { orgId, event, rooms, session, isSaving, error, onSave, onCancel } = props;
  const roomField = useId();
  const [people, setPeople] = useState<Chosen[]>(session?.people ?? []);
  const local = (iso: string) => toLocal(iso, event.timezone);
  const { register, handleSubmit, resetField, setError, formState } = useForm({
    resolver: zodResolver(FormSchema),
    defaultValues: {
      title: session?.title ?? '',
      day: local(session?.startsAt ?? event.startsAt).slice(0, 10),
      from: session ? local(session.startsAt).slice(11) : '',
      to: session ? local(session.endsAt).slice(11) : '',
      roomId: session?.roomId ?? '',
      audience: session?.audience ?? '',
      publish: session ? session.status === 'published' : true,
    },
  });
  const { errors } = formState;

  const submit = handleSubmit(({ title, day, from, to, roomId, audience, publish }) => {
    if (from === to) return setError('to', { message: 'It ends when it starts' });
    const startsAt = fromLocal(`${day}T${from}`, event.timezone);
    // An end that is earlier on the clock is after midnight
    const endsAt = fromLocal(`${to > from ? day : nextDay(day)}T${to}`, event.timezone);
    if (!startsAt) return setError('from', { message: 'The clocks skip this time on that day' });
    if (!endsAt) return setError('to', { message: 'The clocks skip this time on that day' });
    onSave(
      {
        title,
        startsAt,
        endsAt,
        roomId: roomId || null,
        audience,
        people: people.map(({ personId, part }) => ({ personId, part })),
        status: publish ? 'published' : 'draft',
      },
      () => {
        // The day, room and times stay: the next session is usually close to this one
        resetField('title');
        setPeople([]);
      },
    );
  });

  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-2 gap-3">
      <TextField
        label="Title"
        className="col-span-2"
        error={errors.title?.message}
        {...register('title')}
      />
      <TextField label="Day" type="date" error={errors.day?.message} {...register('day')} />
      <div>
        <Label htmlFor={roomField} className="mb-1.5">
          Room
        </Label>
        <NativeSelect id={roomField} className="w-full" {...register('roomId')}>
          <option value="">No room yet</option>
          {rooms.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <TextField label="From" type="time" error={errors.from?.message} {...register('from')} />
      <TextField label="To" type="time" error={errors.to?.message} {...register('to')} />
      <div className="col-span-2">
        <PeoplePicker orgId={orgId} value={people} onChange={setPeople} />
      </div>
      <TextField
        label="For whom"
        placeholder="All teams"
        className="col-span-2"
        error={errors.audience?.message}
        {...register('audience')}
      />
      <label className="col-span-2 flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" {...register('publish')} />
        {session ? 'Published' : 'Publish at once'}
      </label>
      <div className="col-span-2 flex flex-wrap gap-2">
        <Button type="submit" disabled={isSaving}>
          {session ? 'Save session' : 'Add session'}
        </Button>
        {onCancel && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {error && (
          <p role="alert" className="w-full text-destructive">
            {error.message}
          </p>
        )}
      </div>
    </form>
  );
}
