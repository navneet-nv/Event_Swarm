import {
  fromLocal,
  toLocal,
  type CreateSession,
  type Event,
  type Room,
  type Session,
} from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import type { UseMutationResult } from '@tanstack/react-query';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';

const time = z.string().regex(/^\d{2}:\d{2}$/, 'Choose a time');
const FormSchema = z.object({
  title: z.string().trim().min(1, 'Give it a title').max(300),
  day: z.iso.date('Choose a day'),
  from: time,
  to: time,
  roomId: z.string(),
  publish: z.boolean(),
});

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type Props = { event: Event; rooms: Room[]; add: UseMutationResult<Session, Error, CreateSession> };

export function AddSessionForm({ event, rooms, add }: Props) {
  const roomField = useId();
  const firstDay = toLocal(event.startsAt, event.timezone).slice(0, 10);
  const { register, handleSubmit, resetField, setError, formState } = useForm({
    resolver: zodResolver(FormSchema),
    defaultValues: { title: '', day: firstDay, from: '', to: '', roomId: '', publish: true },
  });
  const { errors } = formState;

  const submit = handleSubmit(({ title, day, from, to, roomId, publish }) => {
    if (from === to) return setError('to', { message: 'It ends when it starts' });
    const startsAt = fromLocal(`${day}T${from}`, event.timezone);
    // An end that is earlier on the clock is after midnight
    const endsAt = fromLocal(`${to > from ? day : nextDay(day)}T${to}`, event.timezone);
    if (!startsAt) return setError('from', { message: 'The clocks skip this time on that day' });
    if (!endsAt) return setError('to', { message: 'The clocks skip this time on that day' });
    add.mutate(
      { title, startsAt, endsAt, roomId: roomId || null, status: publish ? 'published' : 'draft' },
      // The day, room and times stay: the next session is usually close to this one
      { onSuccess: () => resetField('title') },
    );
  });

  return (
    <section aria-labelledby="new-session" className="space-y-4">
      <h2 id="new-session" className="display text-xl">
        New session
      </h2>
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
        <label className="col-span-2 flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" {...register('publish')} />
          Publish at once
        </label>
        <div className="col-span-2">
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? 'Adding…' : 'Add session'}
          </Button>
          {add.error && (
            <p role="alert" className="mt-2 text-destructive">
              {add.error.message}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
