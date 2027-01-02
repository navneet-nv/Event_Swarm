import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { createApiClient } from '@/lib/api-client';
import { ApiClientContext } from '@/lib/api-client-context';
import { createQueryClient } from '@/lib/query-client';

/** For pages that nobody signs in for. The sign-in service is not even loaded there. */
export function PublicRoot({ children }: { children: ReactNode }) {
  const [api] = useState(() =>
    createApiClient({
      baseUrl: String(import.meta.env['VITE_API_URL']),
      getToken: () => Promise.resolve(null),
    }),
  );
  const [queryClient] = useState(createQueryClient);
  return (
    <ApiClientContext value={api}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ApiClientContext>
  );
}
