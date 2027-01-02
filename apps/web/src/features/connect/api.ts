import { AccessKeyListSchema, CreatedAccessKeySchema } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';

const pathOf = (orgId: string, eventId: string) => `/orgs/${orgId}/events/${eventId}/access-keys`;
const keyOf = (orgId: string, eventId: string) => ['orgs', orgId, 'access-keys', eventId];

export function useAccessKeys(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keyOf(orgId, eventId),
    queryFn: async ({ signal }) =>
      (await api.request(pathOf(orgId, eventId), { schema: AccessKeyListSchema, signal })).data,
  });
}

export function useAccessKeyChanges(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const onSettled = () => cache.invalidateQueries({ queryKey: keyOf(orgId, eventId) });
  return {
    create: useMutation({
      mutationFn: (name: string) =>
        api.request(pathOf(orgId, eventId), {
          method: 'POST',
          body: { name },
          schema: CreatedAccessKeySchema,
        }),
      onSettled,
      // The key must not stay in the memory of the page longer than it is on the screen
      gcTime: 0,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        api.request(`${pathOf(orgId, eventId)}/${id}`, {
          method: 'DELETE',
          schema: z.undefined(),
        }),
      onSettled,
    }),
  };
}
