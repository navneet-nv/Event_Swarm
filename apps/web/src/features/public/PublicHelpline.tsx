import { VISITOR_RUN_DAYS, VisitSchema, type PublicHelpline as Helpline } from '@elswarm/shared';
import { useQuery } from '@tanstack/react-query';
import { MessageCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { Chat } from '@/features/assistant/Chat';
import { useApiClient } from '@/lib/api-client-context';
import { readVisit, saveVisit } from './visit';

const EXAMPLES = ['What is on now?', 'Where do I have to go first?', 'Is there something to eat?'];

function Talk({ slug, helpline }: { slug: string; helpline: Helpline }) {
  const api = useApiClient();
  const place = `/public/events/${slug}`;
  const visit = useQuery({
    queryKey: ['public', slug, 'visit'],
    queryFn: async () => {
      const saved = readVisit(slug);
      if (saved) return saved;
      const visit = await api.request(`${place}/visits`, { method: 'POST', schema: VisitSchema });
      saveVisit(slug, visit);
      return visit;
    },
    staleTime: Infinity,
  });
  return (
    <QueryState query={visit}>
      {() => (
        <Chat
          place={place}
          hasVoice={helpline.hasVoice}
          intro={helpline.greeting}
          examples={EXAMPLES}
        />
      )}
    </QueryState>
  );
}

/** The helpline of an event for its visitors. Nothing is loaded or saved before somebody wants it. */
export function PublicHelpline({ slug, helpline }: { slug: string; helpline: Helpline }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <section aria-labelledby="helpline" className="space-y-4 rounded-lg border p-4 md:p-6">
      <div>
        <h2 id="helpline" className="display text-2xl">
          {helpline.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          An AI that knows this event. It can make mistakes. The organisers can read the questions,
          and they are deleted after {VISITOR_RUN_DAYS} days. Do not write anything private.
        </p>
      </div>
      {isOpen ? (
        <Talk slug={slug} helpline={helpline} />
      ) : (
        <Button onClick={() => setOpen(true)}>
          <MessageCircleIcon aria-hidden="true" />
          Ask a question
        </Button>
      )}
    </section>
  );
}
