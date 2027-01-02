import { CallListPageSchema, CallSchema, CallTalkSchema } from '@elswarm/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';

const LOOK_MS = 2000;

/** Under the key of the events, so that it loads again when a proposal was carried out. */
export function useCallLists(orgId: string, eventId: string) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'call-lists'],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '20', ...(pageParam && { cursor: pageParam }) });
      return api.request(`/orgs/${orgId}/events/${eventId}/call-lists?${query.toString()}`, {
        schema: CallListPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    refetchInterval: ({ state }) =>
      state.data?.pages.some(({ data }) => data.some(({ status }) => status === 'calling'))
        ? LOOK_MS
        : false,
  });
}

const CallsSchema = z.strictObject({ data: z.array(CallSchema) });
/** `isLive` while people are called, so that the list follows. */
export function useCalls(orgId: string, listId: string, isLive: boolean) {
  const api = useApiClient();
  return useQuery({
    // With isLive in it, so that it loads once more when everything is over
    queryKey: ['orgs', orgId, 'calls', listId, isLive],
    queryFn: async ({ signal }) =>
      (
        await api.request(`/orgs/${orgId}/call-lists/${listId}/calls`, {
          schema: CallsSchema,
          signal,
        })
      ).data,
    refetchInterval: isLive ? LOOK_MS : false,
  });
}

export function useTalk(orgId: string, callId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'talks', callId],
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/calls/${callId}/talk`, { schema: CallTalkSchema, signal }),
  });
}
