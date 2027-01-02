import type { Event } from '@elswarm/shared';
import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { useScheduleChanges } from './api';

type Props = { event: Event; changes: ReturnType<typeof useScheduleChanges> };

/** What visitors read first on the public page. */
export function AboutForm({ event, changes }: Props) {
  const id = useId();
  const [about, setAbout] = useState(event.about);
  const save = (submit: FormEvent) => {
    submit.preventDefault();
    changes.updateEvent.mutate(
      { version: event.version, about },
      {
        onSuccess: () => toast.success('Saved'),
        onError: (error) => toast.error(error.message),
      },
    );
  };
  return (
    <form onSubmit={save} className="space-y-2">
      <Label htmlFor={id}>About this event, for visitors</Label>
      <textarea
        id={id}
        value={about}
        maxLength={5000}
        rows={4}
        onChange={(change) => setAbout(change.target.value)}
        className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <Button
        type="submit"
        variant="outline"
        disabled={about === event.about || changes.updateEvent.isPending}
      >
        Save text
      </Button>
    </form>
  );
}
