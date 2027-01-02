import {
  EventPageSchema,
  EventSchema,
  ProposalSchema,
  PublishedDraftsSchema,
  RoomListSchema,
  RoomSchema,
  ScheduleDiffSchema,
  ScheduleVersionPageSchema,
  SessionPageSchema,
  SessionSchema,
  WaysSchema,
  type CopyEvent,
  type CreateEvent,
  type CreateRoom,
  type CreateSession,
  type FindWays,
  type UpdateEvent,
  type UpdateSession,
  type Way,
} from '@elswarm/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import type { ApiClient } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';

type PageOf<Row> = z.ZodType<{ data: Row[]; nextCursor: string | null }>;

/** All pages of a list. A schedule only makes sense when it is complete. */
async function readAll<Row>(
  api: ApiClient,
  path: string,
  schema: PageOf<Row>,
  signal: AbortSignal,
) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const query: string = new URLSearchParams({
      limit: '200',
      ...(cursor && { cursor }),
    }).toString();
    const page: { data: Row[]; nextCursor: string | null } = await api.request(`${path}?${query}`, {
      schema,
      signal,
    });
    rows.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return rows;
}

const eventPath = (orgId: string, eventId: string) => `/orgs/${orgId}/events/${eventId}`;

export function useEvents(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'events'],
    queryFn: ({ signal }) => readAll(api, `/orgs/${orgId}/events`, EventPageSchema, signal),
  });
}

export function useCreateEvent(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEvent) =>
      api.request(`/orgs/${orgId}/events`, {
        method: 'POST',
        body,
        schema: EventSchema,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'] }),
  });
}

export function useCopyEvent(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: CopyEvent) =>
      api.request(`${eventPath(orgId, eventId)}/copy`, {
        method: 'POST',
        body,
        schema: EventSchema,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'] }),
  });
}

/** The event with its rooms and sessions, as one thing: a page with only half of it is no use. */
export function useSchedule(orgId: string, eventId: string) {
  const api = useApiClient();
  const path = eventPath(orgId, eventId);
  return useQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'schedule'],
    queryFn: async ({ signal }) => {
      const [event, rooms, sessions] = await Promise.all([
        api.request(path, { schema: EventSchema, signal }),
        api.request(`${path}/rooms`, { schema: RoomListSchema, signal }),
        readAll(api, `${path}/sessions`, SessionPageSchema, signal),
      ]);
      return { event, rooms: rooms.data, sessions };
    },
  });
}

/** Changes to the schedule. It is read again after each one, also after a refused one. */
export function useScheduleChanges(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = eventPath(orgId, eventId);
  // The event too: it has the number of the schedule
  const onSettled = () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'] });
  const remove = (address: string) =>
    api.request(address, { method: 'DELETE', schema: z.undefined() });
  const post = { method: 'POST' as const };

  return {
    addRoom: useMutation({
      mutationFn: (body: CreateRoom) =>
        api.request(`${path}/rooms`, {
          ...post,
          body,
          schema: RoomSchema,
          idempotencyKey: crypto.randomUUID(),
        }),
      onSettled,
    }),
    addSession: useMutation({
      mutationFn: (body: CreateSession) =>
        api.request(`${path}/sessions`, {
          ...post,
          body,
          schema: SessionSchema,
          idempotencyKey: crypto.randomUUID(),
        }),
      onSettled,
    }),
    removeRoom: useMutation({
      mutationFn: (id: string) => remove(`${path}/rooms/${id}`),
      onSettled,
    }),
    updateSession: useMutation({
      mutationFn: ({ id, ...body }: UpdateSession & { id: string }) =>
        api.request(`${path}/sessions/${id}`, { method: 'PATCH', body, schema: SessionSchema }),
      onSettled,
    }),
    removeSession: useMutation({
      mutationFn: (id: string) => remove(`${path}/sessions/${id}`),
      onSettled,
    }),
    publishDrafts: useMutation({
      mutationFn: (scheduleVersion: number) =>
        api.request(`${path}/schedule/publish`, {
          ...post,
          body: { scheduleVersion },
          schema: PublishedDraftsSchema,
        }),
      onSettled,
    }),
    updateEvent: useMutation({
      mutationFn: (body: UpdateEvent) =>
        api.request(path, { method: 'PATCH', body, schema: EventSchema }),
      onSettled,
    }),
    restore: useMutation({
      mutationFn: ({ number, scheduleVersion }: { number: number; scheduleVersion: number }) =>
        api.request(`${path}/schedule/versions/${number}/restore`, {
          ...post,
          body: { scheduleVersion },
          schema: ScheduleDiffSchema,
        }),
      onSettled,
    }),
  };
}

export function useRemoveEvent(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.request(eventPath(orgId, eventId), { method: 'DELETE', schema: z.undefined() }),
    onSuccess: () => {
      cache.removeQueries({ queryKey: ['orgs', orgId, 'events', eventId] });
      return cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'], exact: true });
    },
  });
}

export function useVersions(orgId: string, eventId: string) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'versions'],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '30', ...(pageParam && { cursor: pageParam }) });
      return api.request(`${eventPath(orgId, eventId)}/schedule/versions?${query.toString()}`, {
        schema: ScheduleVersionPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  });
}

/** Only works it out. Nothing changes. */
export function useFindWays(orgId: string, eventId: string) {
  const api = useApiClient();
  return useMutation({
    mutationFn: (body: Omit<FindWays, 'keep'> & { keep: string[] }) =>
      api.request(`${eventPath(orgId, eventId)}/schedule/ways`, {
        method: 'POST',
        body,
        schema: WaysSchema,
      }),
  });
}
type ChosenWay = { scheduleVersion: number; way: Way; reason: string };
/** One of them becomes a proposal, for the version of the schedule for which it was worked out. */
export function useProposeWay(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ scheduleVersion, way, reason }: ChosenWay) =>
      api.request(`/orgs/${orgId}/proposals`, {
        method: 'POST',
        body: {
          eventId,
          action: {
            kind: 'schedule.apply_changes',
            scheduleVersion,
            changes: way.changes.map(({ sessionId, after }) => ({
              do: 'change',
              sessionId,
              set: after,
            })),
          },
          reason,
        },
        schema: ProposalSchema,
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'proposals'] }),
  });
}

/** What is different now from how it was at this version. */
export function useVersionDiff(orgId: string, eventId: string, number: number) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'versions', number],
    queryFn: async ({ signal }) =>
      (
        await api.request(`${eventPath(orgId, eventId)}/schedule/versions/${number}`, {
          schema: ScheduleDiffSchema,
          signal,
        })
      ).data,
  });
}
