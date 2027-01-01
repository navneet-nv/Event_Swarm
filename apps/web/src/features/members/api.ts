import {
  CreatedInvitationSchema,
  InvitationListSchema,
  InvitationPreviewSchema,
  MemberListSchema,
  MemberSchema,
  MeSchema,
  OrganizationSchema,
  type CreateInvitation,
  type UpdateMember,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';

const NothingSchema = z.undefined();

export function useMe() {
  const api = useApiClient();
  return useQuery({
    queryKey: ['me'],
    queryFn: ({ signal }) => api.request('/me', { schema: MeSchema, signal }),
  });
}

/** Members and open invitations, as one thing: the page shows both or neither. */
export function usePeople(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'people'],
    queryFn: async ({ signal }) => {
      const [members, invitations] = await Promise.all([
        api.request(`/orgs/${orgId}/members`, { schema: MemberListSchema, signal }),
        api.request(`/orgs/${orgId}/invitations`, { schema: InvitationListSchema, signal }),
      ]);
      return { members: members.data, invitations: invitations.data };
    },
  });
}

/** The lists are read again after every change, also after a refused one: they were out of date. */
export function usePeopleChanges(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const onSettled = () => cache.invalidateQueries({ queryKey: ['orgs', orgId, 'people'] });
  const remove = (path: string) =>
    api.request(`/orgs/${orgId}${path}`, { method: 'DELETE', schema: NothingSchema });

  return {
    invite: useMutation({
      mutationFn: (body: CreateInvitation) =>
        api.request(`/orgs/${orgId}/invitations`, {
          method: 'POST',
          body,
          schema: CreatedInvitationSchema,
        }),
      onSettled,
    }),
    revoke: useMutation({ mutationFn: (id: string) => remove(`/invitations/${id}`), onSettled }),
    changeRole: useMutation({
      mutationFn: ({ userId, ...body }: UpdateMember & { userId: string }) =>
        api.request(`/orgs/${orgId}/members/${userId}`, {
          method: 'PATCH',
          body,
          schema: MemberSchema,
        }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (userId: string) => remove(`/members/${userId}`),
      onSettled,
    }),
  };
}

export function useLeave(orgId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.request(`/orgs/${orgId}/membership`, { method: 'DELETE', schema: NothingSchema }),
    onSuccess: () => {
      // Nothing of it may stay on the screen of somebody who is not a member any more
      cache.removeQueries({ queryKey: ['orgs', orgId] });
      return cache.invalidateQueries({ queryKey: ['orgs'], exact: true });
    },
  });
}

export function useInvitation(token: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['invitation', token],
    queryFn: ({ signal }) =>
      api.request('/invitations/preview', {
        method: 'POST',
        body: { token },
        schema: InvitationPreviewSchema,
        signal,
      }),
    // It was either used or not when the page opened. Asking again after joining would only fail.
    staleTime: Infinity,
  });
}

export function useAcceptInvitation(token: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.request('/invitations/accept', {
        method: 'POST',
        body: { token },
        schema: OrganizationSchema,
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['orgs'] }),
  });
}
