import {
  EventPageSchema,
  EventSchema,
  RoomListSchema,
  RoomSchema,
  SessionPageSchema,
  SessionSchema,
  type CreateEvent,
  type CreateRoom,
  type CreateSession,
  type UpdateSession,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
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
  const onSettled = () =>
    cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events', eventId, 'schedule'] });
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
    updateSession: useMutation({
      mutationFn: ({ id, ...body }: UpdateSession & { id: string }) =>
        api.request(`${path}/sessions/${id}`, { method: 'PATCH', body, schema: SessionSchema }),
      onSettled,
    }),
  };
}
