import type { Event } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui/button';
import { useCopyEvent } from './api';

export function CopyEventForm({ orgId, event }: { orgId: string; event: Event }) {
  const copy = useCopyEvent(orgId, event.id);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [firstDay, setFirstDay] = useState('');
  const submit = (submitted: FormEvent) => {
    submitted.preventDefault();
    copy.mutate(
      { name, firstDay },
      { onSuccess: ({ id }) => void navigate(`/app/orgs/${orgId}/events/${id}`) },
    );
  };
  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer">Use it again for another event</summary>
      <form onSubmit={submit} className="mt-3 space-y-3">
        <p className="text-sm text-muted-foreground">
          The new one gets the rooms, sessions, kinds of tickets, questions and answers of the
          helpline. Nobody is in it, nothing is public, and the sessions are drafts at the same
          times of the day.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Name of the new event"
            value={name}
            maxLength={200}
            onChange={({ target }) => setName(target.value)}
          />
          <TextField
            label="Its first day"
            type="date"
            value={firstDay}
            onChange={({ target }) => setFirstDay(target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={!name.trim() || !firstDay || copy.isPending}
        >
          Make the new event
        </Button>
        {copy.error && (
          <p role="alert" className="text-destructive">
            {copy.error.message}
          </p>
        )}
      </form>
    </details>
  );
}
