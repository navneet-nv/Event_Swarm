import {
  CampaignPageSchema,
  DeliveryPageSchema,
  MessageStatusSchema,
  ProposalSchema,
  type CreateProposal,
} from '@elswarm/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '@/lib/api-client-context';

export function useMessageStatus(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'messages', 'status'],
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/messages/status`, { schema: MessageStatusSchema, signal }),
  });
}

/** Prepares a message. It is sent when somebody approves the proposal that comes back. */
export function usePrepareMessage(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProposal) =>
      api.request(`/orgs/${orgId}/proposals`, {
        method: 'POST',
        body,
        schema: ProposalSchema,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'proposals', 'list'] }),
  });
}

/** Under the key of the events, so that it loads again when a proposal was carried out. */
export function useCampaigns(orgId: string, eventId: string) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: ['orgs', orgId, 'events', eventId, 'campaigns'],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '20', ...(pageParam && { cursor: pageParam }) });
      return api.request(`/orgs/${orgId}/events/${eventId}/campaigns?${query.toString()}`, {
        schema: CampaignPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    refetchInterval: ({ state }) =>
      state.data?.pages.some(({ data }) => data.some(({ status }) => status === 'sending'))
        ? 2000
        : false,
  });
}

/** `isLive` while it is being sent, so that the list follows. */
export function useDeliveries(orgId: string, campaignId: string, isLive: boolean) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: ['orgs', orgId, 'deliveries', campaignId],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ limit: '50', ...(pageParam && { cursor: pageParam }) });
      return api.request(`/orgs/${orgId}/campaigns/${campaignId}/deliveries?${query.toString()}`, {
        schema: DeliveryPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    refetchInterval: isLive ? 2000 : false,
  });
}
