import {
  BudgetLineSchema,
  BudgetSchema,
  ExpenseListSchema,
  ExpenseSchema,
  FileLinkSchema,
  ReceiptGuessSchema,
  SponsorKeySchema,
  SponsorListSchema,
  SponsorSchema,
  type CreateBudgetLine,
  type CreateExpense,
  type CreateSponsor,
  type DecideExpense,
  type UpdateBudgetLine,
  type UpdateSponsor,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';
import { sendFile } from '@/lib/send-file';

export type Ids = { orgId: string; eventId: string };
const keyOf = ({ orgId, eventId }: Ids) => ['orgs', orgId, 'money', eventId];

export function useMoney(ids: Ids) {
  const api = useApiClient();
  const path = `/orgs/${ids.orgId}/events/${ids.eventId}`;
  return {
    budget: useQuery({
      queryKey: [...keyOf(ids), 'budget'],
      queryFn: ({ signal }) => api.request(`${path}/budget`, { schema: BudgetSchema, signal }),
      ...FROM_OTHERS,
    }),
    expenses: useQuery({
      queryKey: [...keyOf(ids), 'expenses'],
      queryFn: async ({ signal }) =>
        (await api.request(`${path}/expenses`, { schema: ExpenseListSchema, signal })).data,
      ...FROM_OTHERS,
    }),
  };
}

/** Every change reads the sums again. They are made on the server and never here. */
export function useMoneyChanges(ids: Ids) {
  const api = useApiClient();
  const cache = useQueryClient();
  const event = `/orgs/${ids.orgId}/events/${ids.eventId}`;
  const expense = (id: string) => `/orgs/${ids.orgId}/expenses/${id}`;
  const onSettled = () => cache.invalidateQueries({ queryKey: keyOf(ids) });
  const post = (path: string, body: object) =>
    api.request(path, { method: 'POST', body, schema: ExpenseSchema });
  return {
    addLine: useMutation({
      mutationFn: (body: CreateBudgetLine) =>
        api.request(`${event}/budget/lines`, { method: 'POST', body, schema: BudgetLineSchema }),
      onSettled,
    }),
    updateLine: useMutation({
      mutationFn: ({ id, ...body }: UpdateBudgetLine & { id: string }) =>
        api.request(`${event}/budget/lines/${id}`, {
          method: 'PATCH',
          body,
          schema: BudgetLineSchema,
        }),
      onSettled,
    }),
    removeLine: useMutation({
      mutationFn: (id: string) =>
        api.request(`${event}/budget/lines/${id}`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
    ask: useMutation({
      mutationFn: (body: CreateExpense) => post(`${event}/expenses`, body),
      onSettled,
    }),
    decide: useMutation({
      mutationFn: ({ id, ...body }: DecideExpense & { id: string }) =>
        post(`${expense(id)}/decide`, body),
      onSettled,
    }),
    pay: useMutation({
      mutationFn: ({ id, ...body }: { id: string; version: number; paidOn: string }) =>
        post(`${expense(id)}/pay`, body),
      onSettled,
    }),
    addReceipt: useMutation({
      mutationFn: async ({ id, version, file }: { id: string; version: number; file: File }) => {
        const receiptId = await sendFile(api, ids.orgId, file);
        return post(`${expense(id)}/receipt`, { version, receiptId });
      },
      onSettled,
    }),
    openReceipt: useMutation({
      mutationFn: async (id: string) => {
        const schema = FileLinkSchema;
        const { path } = await api.request(`${expense(id)}/receipt-link`, {
          method: 'POST',
          schema,
        });
        window.location.assign(api.address(path));
      },
    }),
    send: useMutation({ mutationFn: (file: File) => sendFile(api, ids.orgId, file) }),
    read: useMutation({
      mutationFn: (receiptId: string) =>
        api.request(`${event}/receipts/read`, {
          method: 'POST',
          body: { receiptId },
          schema: ReceiptGuessSchema,
          timeoutMs: 40_000,
        }),
    }),
  };
}
export type MoneyChanges = ReturnType<typeof useMoneyChanges>;

export function useSponsors(ids: Ids) {
  const api = useApiClient();
  const cache = useQueryClient();
  const queryKey = [...keyOf(ids), 'sponsors'];
  const list = `/orgs/${ids.orgId}/events/${ids.eventId}/sponsors`;
  const one = (id: string) => `/orgs/${ids.orgId}/sponsors/${id}`;
  const onSettled = () => cache.invalidateQueries({ queryKey: keyOf(ids) });
  return {
    sponsors: useQuery({
      queryKey,
      queryFn: async ({ signal }) =>
        (await api.request(list, { schema: SponsorListSchema, signal })).data,
    }),
    add: useMutation({
      mutationFn: (body: Pick<CreateSponsor, 'name'>) =>
        api.request(list, { method: 'POST', body, schema: SponsorSchema }),
      onSettled,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: UpdateSponsor & { id: string }) =>
        api.request(one(id), { method: 'PATCH', body, schema: SponsorSchema }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.request(one(id), { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
    openPage: useMutation({
      mutationFn: (id: string) =>
        api.request(`${one(id)}/page`, { method: 'POST', schema: SponsorKeySchema }),
      onSettled,
    }),
    closePage: useMutation({
      mutationFn: (id: string) =>
        api.request(`${one(id)}/page`, { method: 'DELETE', schema: z.undefined() }),
      onSettled,
    }),
    send: (file: File) => sendFile(api, ids.orgId, file),
  };
}
