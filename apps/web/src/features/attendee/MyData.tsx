import { MyDataSchema } from '@elswarm/shared';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Button } from '@/components/ui/button';
import { useApiClient } from '@/lib/api-client-context';
import { download } from '@/lib/csv';

/** What is kept about somebody, for themselves, and a way to end it. */
export function MyData({ code, onErased }: { code: string; onErased: () => void }) {
  const api = useApiClient();
  const path = `/public/tickets/${code}`;
  const read = useMutation({
    mutationFn: () => api.request(`${path}/data`, { schema: MyDataSchema }),
    onSuccess: (data) =>
      download('my-data.json', JSON.stringify(data, null, 2), 'application/json'),
  });
  const erase = useMutation({
    mutationFn: () => api.request(`${path}/erase`, { method: 'POST', schema: z.undefined() }),
    onSuccess: onErased,
  });
  const error = read.error ?? erase.error;
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer">My data</summary>
      <div className="mt-3 space-y-3 text-sm">
        <p>
          The organisers keep what you have typed here, which messages you got, and when you came
          in. It deletes itself one year after the event. You can have it sooner.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={read.isPending}
            onClick={() => read.mutate()}
          >
            Save a copy
          </Button>
          <ConfirmButton
            size="sm"
            variant="outline"
            question="Delete everything about you?"
            consequence="Your ticket is not valid any more, and your certificate neither. This cannot be undone, and it does not bring back money."
            action="Delete everything"
            onConfirm={() => erase.mutate()}
          >
            Delete my data
          </ConfirmButton>
        </div>
        {error && (
          <p role="alert" className="text-destructive">
            {error.message}
          </p>
        )}
      </div>
    </details>
  );
}
