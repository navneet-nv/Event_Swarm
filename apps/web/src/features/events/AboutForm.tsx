import type { Event } from '@elswarm/shared';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { TextArea } from '@/components/TextArea';
import { Button } from '@/components/ui/button';
import type { useScheduleChanges } from './api';

type Props = { event: Event; changes: ReturnType<typeof useScheduleChanges> };

/** What visitors read first on the public page. */
export function AboutForm({ event, changes }: Props) {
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
      <TextArea
        label="About this event, for visitors"
        value={about}
        maxLength={5000}
        onChange={(change) => setAbout(change.target.value)}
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
