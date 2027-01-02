import {
  RegistrationFormSchema,
  RegistrationPageSchema,
  RegistrationSchema,
  TicketTypeListSchema,
  TicketTypeSchema,
  type AddRegistration,
  type Question,
  type Registration,
  type RegistrationStatus,
  type UpdateTicketType,
} from '@elswarm/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ApiClient } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';

const pathOf = (orgId: string, eventId: string) => `/orgs/${orgId}/events/${eventId}`;
const keyOf = (orgId: string, eventId: string) => ['orgs', orgId, 'tickets', eventId];

export function useTicketTypes(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: [...keyOf(orgId, eventId), 'types'],
    queryFn: async ({ signal }) =>
      (
        await api.request(`${pathOf(orgId, eventId)}/ticket-types`, {
          schema: TicketTypeListSchema,
          signal,
        })
      ).data,
    ...FROM_OTHERS,
  });
}

type NewType = { name: string; description: string; limit: number | null; pricePaise: number };
export function useTicketTypeChanges(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `${pathOf(orgId, eventId)}/ticket-types`;
  const onSettled = () => cache.invalidateQueries({ queryKey: keyOf(orgId, eventId) });
  return {
    add: useMutation({
      mutationFn: (body: NewType) =>
        api.request(path, { method: 'POST', body, schema: TicketTypeSchema }),
      onSettled,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdateTicketType & { id: string }) =>
        api.request(`${path}/${id}`, { method: 'PATCH', body, schema: TicketTypeSchema }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        api.request(`${path}/${id}`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
  };
}

export function useForm(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: [...keyOf(orgId, eventId), 'form'],
    queryFn: ({ signal }) =>
      api.request(`${pathOf(orgId, eventId)}/registration-form`, {
        schema: RegistrationFormSchema,
        signal,
      }),
  });
}
export function useSaveForm(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (questions: Question[]) =>
      api.request(`${pathOf(orgId, eventId)}/registration-form`, {
        method: 'PATCH',
        body: { questions },
        schema: RegistrationFormSchema,
      }),
    onSuccess: (saved) => cache.setQueryData([...keyOf(orgId, eventId), 'form'], saved),
  });
}

type Filter = { q?: string; status?: RegistrationStatus | null };
const readPage = (
  api: ApiClient,
  path: string,
  { q, status }: Filter,
  cursor: string | null,
  limit: number,
  signal?: AbortSignal,
) => {
  const query = new URLSearchParams({
    limit: String(limit),
    ...(q && { q }),
    ...(status && { status }),
    ...(cursor && { cursor }),
  });
  return api.request(`${path}/registrations?${query.toString()}`, {
    schema: RegistrationPageSchema,
    ...(signal && { signal }),
  });
};
async function readAll(api: ApiClient, path: string, filter: Filter, signal?: AbortSignal) {
  const rows: Registration[] = [];
  let cursor: string | null = null;
  do {
    const page: z.output<typeof RegistrationPageSchema> = await readPage(api, path, filter, cursor, 200, signal); // prettier-ignore
    rows.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return rows;
}

export function useRegistrations(orgId: string, eventId: string, filter: Filter) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: [...keyOf(orgId, eventId), 'registrations', filter],
    queryFn: ({ pageParam, signal }) =>
      readPage(api, pathOf(orgId, eventId), filter, pageParam, 50, signal),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    ...FROM_OTHERS,
  });
}
/** The people with a ticket, for a message to all of them. */
export function useTicketHolders(orgId: string, eventId: string, enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: [...keyOf(orgId, eventId), 'holders'],
    queryFn: async ({ signal }) => {
      const all = await readAll(api, pathOf(orgId, eventId), { status: 'confirmed' }, signal);
      return [...new Set(all.flatMap(({ personId }) => personId ?? []))];
    },
    enabled,
  });
}

export function useRegistrationChanges(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const onSettled = () => cache.invalidateQueries({ queryKey: keyOf(orgId, eventId) });
  const act = (what: 'cancel' | 'send') => (id: string) =>
    api.request(`/orgs/${orgId}/registrations/${id}/${what}`, {
      method: 'POST',
      schema: z.undefined(),
    });
  return {
    add: useMutation({
      mutationFn: (body: AddRegistration) =>
        api.request(`${pathOf(orgId, eventId)}/registrations`, {
          method: 'POST',
          body,
          schema: RegistrationSchema,
          idempotencyKey: crypto.randomUUID(),
        }),
      onSettled,
    }),
    cancel: useMutation({ mutationFn: act('cancel'), onSettled }),
    send: useMutation({ mutationFn: act('send'), onSettled }),
    readAll: useMutation({
      mutationFn: () => readAll(api, pathOf(orgId, eventId), {}),
    }),
  };
}
