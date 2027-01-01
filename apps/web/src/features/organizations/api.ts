import {
  OrganizationListSchema,
  OrganizationSchema,
  type CreateOrganization,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '@/lib/api-client-context';

export function useOrganizations() {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs'],
    queryFn: async ({ signal }) =>
      (await api.request('/orgs', { schema: OrganizationListSchema, signal })).data,
  });
}

export function useOrganization(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId],
    queryFn: ({ signal }) => api.request(`/orgs/${orgId}`, { schema: OrganizationSchema, signal }),
  });
}

export function useCreateOrganization() {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateOrganization) =>
      api.request('/orgs', {
        method: 'POST',
        body,
        schema: OrganizationSchema,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs'] }),
  });
}
