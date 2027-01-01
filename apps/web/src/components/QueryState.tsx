import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api-client';
import { Button } from './ui/button';
import { Skeleton } from './ui/skeleton';

type Props<T> = {
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'refetch'>;
  children: (data: T) => ReactNode;
};

/** Loading, failed or there: every list and page on the site goes through these three. */
export function QueryState<T>({ query, children }: Props<T>) {
  if (query.data !== undefined) return children(query.data);
  if (!query.error) {
    return (
      <div role="status" aria-label="Loading" className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  const isMissing = query.error instanceof ApiError && query.error.status === 404;
  return (
    <div role="alert" className="space-y-3">
      <p>
        {isMissing ? 'This does not exist, or you are not a member of it.' : query.error.message}
      </p>
      {!isMissing && <Button onClick={() => void query.refetch()}>Try again</Button>}
    </div>
  );
}
