import { useMutation } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useApiClient } from '@/lib/api-client-context';
import { PublicRoot } from './PublicRoot';

function Unsubscribe({ token }: { token: string }) {
  const api = useApiClient();
  const leave = useMutation({
    mutationFn: () =>
      api.request(`/unsubscribe/${encodeURIComponent(token)}`, {
        method: 'POST',
        schema: z.undefined(),
      }),
  });
  if (leave.isSuccess) {
    return (
      <p role="status" className="text-lg">
        Done. You will not get any more emails from this organisation.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <p>You will not get news about changes at the event any more either.</p>
      {leave.error && (
        <p role="alert" className="text-destructive">
          {leave.error.message}
        </p>
      )}
      <Button disabled={leave.isPending} onClick={() => leave.mutate()}>
        Stop the emails
      </Button>
    </div>
  );
}

/** Needs a click, because some mail programs open every link in an email to check it. */
export function UnsubscribePage() {
  const { token = '' } = useParams();
  return (
    <PublicRoot>
      <main className="mx-auto max-w-xl space-y-6 px-4 py-16">
        <title>No more emails</title>
        <h1 className="display text-3xl">No more emails from this organisation?</h1>
        <Unsubscribe token={token} />
      </main>
    </PublicRoot>
  );
}
