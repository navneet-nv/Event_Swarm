import type { CreateRoom, Room } from '@elswarm/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import type { UseMutationResult } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';

const FormSchema = z.object({
  name: z.string().trim().min(1, 'Give it a name').max(200),
  capacity: z.string().regex(/^([1-9]\d{0,5})?$/, 'Use a whole number, or leave it empty'),
});

type Props = { rooms: Room[]; add: UseMutationResult<Room, Error, CreateRoom> };

export function AddRoomForm({ rooms, add }: Props) {
  const { register, handleSubmit, reset, formState } = useForm({
    resolver: zodResolver(FormSchema),
    defaultValues: { name: '', capacity: '' },
  });
  const submit = handleSubmit(({ name, capacity }) =>
    add.mutate(
      { name, capacity: capacity ? Number(capacity) : null },
      { onSuccess: () => reset() },
    ),
  );
  return (
    <section aria-labelledby="rooms" className="space-y-4">
      <h2 id="rooms" className="display text-xl">
        Rooms
      </h2>
      {rooms.length > 0 && (
        <ul className="text-sm">
          {rooms.map(({ id, name, capacity }) => (
            <li key={id}>
              {name}
              {capacity && <span className="text-muted-foreground"> · {capacity} seats</span>}
            </li>
          ))}
        </ul>
      )}
      <form noValidate onSubmit={submit} className="space-y-3">
        <TextField label="Room name" error={formState.errors.name?.message} {...register('name')} />
        <TextField
          label="Seats"
          inputMode="numeric"
          error={formState.errors.capacity?.message}
          {...register('capacity')}
        />
        <Button type="submit" variant="outline" disabled={add.isPending}>
          Add room
        </Button>
        {add.error && (
          <p role="alert" className="text-destructive">
            {add.error.message}
          </p>
        )}
      </form>
    </section>
  );
}
