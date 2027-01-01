import {
  ProposalPageSchema,
  ProposalSchema,
  type Proposal,
  type ProposalStatus,
} from '@elswarm/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApiClient } from '@/lib/api-client-context';

const keyOf = (orgId: string, proposalId: string) => ['orgs', orgId, 'proposals', proposalId];
const listKey = (orgId: string) => ['orgs', orgId, 'proposals', 'list'];

/** Waits for the worker after an approval, so that "done" on the screen means done. */
export function useProposal(orgId: string, proposalId: string, known?: Proposal) {
  const api = useApiClient();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: keyOf(orgId, proposalId),
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/proposals/${proposalId}`, { schema: ProposalSchema, signal }),
    ...(known && { initialData: known }),
    refetchInterval: ({ state }) => (state.data?.status === 'approved' ? 1000 : false),
  });
  const status = query.data?.status;
  useEffect(() => {
    if (status !== 'done') return;
    void cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'] });
  }, [cache, orgId, status]);
  return query;
}

export function useProposals(orgId: string, status: ProposalStatus | null) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: [...listKey(orgId), status],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({
        limit: '20',
        ...(status && { status }),
        ...(pageParam && { cursor: pageParam }),
      });
      return api.request(`/orgs/${orgId}/proposals?${query.toString()}`, {
        schema: ProposalPageSchema,
        signal,
      });
    },
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
  });
}

/** Approving sends the hash of what is on the screen, so nobody can approve something else. */
export function useDecide(orgId: string, { id, hash }: Proposal) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (yes: boolean) =>
      api.request(`/orgs/${orgId}/proposals/${id}/${yes ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: yes ? { hash } : {},
        schema: ProposalSchema,
      }),
    onSuccess: (decided) => cache.setQueryData(keyOf(orgId, id), decided),
    // After a refusal it has a new state as well, such as expired
    onError: () => cache.invalidateQueries({ queryKey: keyOf(orgId, id) }),
  });
}
