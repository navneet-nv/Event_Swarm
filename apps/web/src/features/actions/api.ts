import { FailedJobPageSchema, StopStateSchema } from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';

const keys = {
  stop: (orgId: string) => ['orgs', orgId, 'stop'],
  failed: (orgId: string) => ['orgs', orgId, 'failed-jobs'],
};

export function useStopState(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keys.stop(orgId),
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/actions`, { schema: StopStateSchema, signal }),
  });
}

export function useSetStopped(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (stopped: boolean) =>
      api.request(`/orgs/${orgId}/actions/${stopped ? 'stop' : 'resume'}`, {
        method: 'POST',
        schema: StopStateSchema,
      }),
    onSuccess: (state) => cache.setQueryData(keys.stop(orgId), state),
  });
}

/** The newest 50. Whoever has more than that has one cause to fix, not 50. */
export function useFailedJobs(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keys.failed(orgId),
    queryFn: async ({ signal }) =>
      (await api.request(`/orgs/${orgId}/failed-jobs`, { schema: FailedJobPageSchema, signal }))
        .data,
  });
}

export function useRetryJob(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.request(`/orgs/${orgId}/failed-jobs/${id}/retry`, {
        method: 'POST',
        schema: z.undefined(),
      }),
    onSettled: () => cache.invalidateQueries({ queryKey: keys.failed(orgId) }),
  });
}
