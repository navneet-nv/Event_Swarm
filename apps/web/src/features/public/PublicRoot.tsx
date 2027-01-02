import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createApiClient } from '@/lib/api-client';
import { ApiClientContext } from '@/lib/api-client-context';
import { createQueryClient } from '@/lib/query-client';
import { readVisit } from './visit';

type Props = {
  slug?: string;
  door?: string;
  judge?: string;
  sponsor?: string;
  children: ReactNode;
};
/** For pages that nobody signs in for. The sign-in service is not even loaded there. */
export function PublicRoot({ slug, door, judge, sponsor, children }: Props) {
  const [api] = useState(() =>
    createApiClient({
      baseUrl: String(import.meta.env['VITE_API_URL']),
      ...(door && { door }),
      ...(judge && { judge }),
      ...(sponsor && { sponsor }),
      ...(slug && { getVisit: () => readVisit(slug)?.visit ?? null }),
    }),
  );
  const [queryClient] = useState(createQueryClient);
  return (
    <ApiClientContext value={api}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiClientContext>
  );
}
