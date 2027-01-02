import {
  AssignmentSchema,
  ContestSchema,
  CreatedJudgeSchema,
  JudgeListSchema,
  ResultsSchema,
  TeamListSchema,
  type ContestSettings,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';

export type Ids = { orgId: string; eventId: string };

export function useContest({ orgId, eventId }: Ids) {
  const api = useApiClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  const queryKey = ['orgs', orgId, 'contest', eventId];
  return {
    contest: useQuery({
      queryKey: [...queryKey, 'settings'],
      queryFn: ({ signal }) => api.request(`${path}/contest`, { schema: ContestSchema, signal }),
    }),
    teams: useQuery({
      queryKey: [...queryKey, 'teams'],
      queryFn: async ({ signal }) =>
        (await api.request(`${path}/teams`, { schema: TeamListSchema, signal })).data,
      ...FROM_OTHERS,
    }),
    judges: useQuery({
      queryKey: [...queryKey, 'judges'],
      queryFn: async ({ signal }) =>
        (await api.request(`${path}/judges`, { schema: JudgeListSchema, signal })).data,
      ...FROM_OTHERS,
    }),
    results: useQuery({
      queryKey: [...queryKey, 'results'],
      queryFn: ({ signal }) =>
        api.request(`${path}/contest/results`, { schema: ResultsSchema, signal }),
      ...FROM_OTHERS,
    }),
  };
}

export function useContestChanges({ orgId, eventId }: Ids) {
  const api = useApiClient();
  const cache = useQueryClient();
  const path = `/orgs/${orgId}/events/${eventId}`;
  const onSettled = () =>
    cache.invalidateQueries({ queryKey: ['orgs', orgId, 'contest', eventId] });
  return {
    save: useMutation({
      mutationFn: (body: ContestSettings) =>
        api.request(`${path}/contest`, { method: 'PATCH', body, schema: ContestSchema }),
      onSettled,
    }),
    addJudge: useMutation({
      mutationFn: (name: string) =>
        api.request(`${path}/judges`, {
          method: 'POST',
          body: { name },
          schema: CreatedJudgeSchema,
        }),
      onSettled,
      // The key must not stay in the memory of the page longer than it is on the screen
      gcTime: 0,
    }),
    removeJudge: useMutation({
      mutationFn: (id: string) =>
        api.request(`${path}/judges/${id}`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
    setConflicts: useMutation({
      mutationFn: ({ id, teamIds }: { id: string; teamIds: string[] }) =>
        api.request(`${path}/judges/${id}/conflicts`, {
          method: 'PATCH',
          body: { teamIds },
          schema: z.undefined(),
        }),
      onSettled,
    }),
    assign: useMutation({
      mutationFn: () =>
        api.request(`${path}/contest/assign`, { method: 'POST', schema: AssignmentSchema }),
      onSettled,
    }),
    decide: useMutation({
      mutationFn: (what: 'confirm' | 'unconfirm' | 'publish') =>
        api.request(`${path}/contest/${what}`, { method: 'POST', schema: ContestSchema }),
      onSettled,
    }),
  };
}
