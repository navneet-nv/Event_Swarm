import {
  PersonPageSchema,
  PersonSchema,
  type CreatePerson,
  type UpdatePerson,
} from '@elswarm/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';

const PAGE = 50;
const query = (values: Record<string, string | number | null>) =>
  new URLSearchParams(
    Object.entries(values).flatMap(([key, value]) => (value ? [[key, String(value)]] : [])),
  ).toString();

/** The people page: 50 at a time, because an organisation can have thousands. */
export function usePeopleList(orgId: string, q: string) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: ['orgs', orgId, 'persons', 'list', q],
    queryFn: ({ pageParam, signal }) =>
      api.request(`/orgs/${orgId}/people?${query({ q, limit: PAGE, cursor: pageParam })}`, {
        schema: PersonPageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    placeholderData: keepPreviousData,
  });
}

/** The first few who match, for choosing one. */
export function usePeopleSearch(orgId: string, q: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'persons', 'search', q],
    queryFn: async ({ signal }) =>
      (
        await api.request(`/orgs/${orgId}/people?${query({ q, limit: 6 })}`, {
          schema: PersonPageSchema,
          signal,
        })
      ).data,
    enabled: q !== '',
    placeholderData: keepPreviousData,
  });
}

export function usePersonChanges(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const onSettled = () =>
    Promise.all([
      cache.invalidateQueries({ queryKey: ['orgs', orgId, 'persons'] }),
      // Sessions show names
      cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'] }),
    ]);
  return {
    add: useMutation({
      mutationFn: (body: CreatePerson) =>
        api.request(`/orgs/${orgId}/people`, {
          method: 'POST',
          body,
          schema: PersonSchema,
          idempotencyKey: crypto.randomUUID(),
        }),
      onSettled,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdatePerson & { id: string }) =>
        api.request(`/orgs/${orgId}/people/${id}`, {
          method: 'PATCH',
          body,
          schema: PersonSchema,
        }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        api.request(`/orgs/${orgId}/people/${id}`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
  };
}
