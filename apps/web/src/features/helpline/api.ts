import {
  ArticleListSchema,
  ArticleSchema,
  HelplinePhoneSchema,
  HelplineSchema,
  OpenQuestionPageSchema,
  type Article,
  type CreateArticle,
  type SaveHelpline,
} from '@elswarm/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useApiClient } from '@/lib/api-client-context';
import { FROM_OTHERS } from '@/lib/from-others';

const pathOf = (orgId: string, eventId: string) => `/orgs/${orgId}/events/${eventId}`;
const keyOf = (orgId: string, eventId: string, what: string) => ['orgs', orgId, what, eventId];

export function useHelpline(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keyOf(orgId, eventId, 'helpline'),
    queryFn: ({ signal }) =>
      api.request(`${pathOf(orgId, eventId)}/helpline`, { schema: HelplineSchema, signal }),
  });
}

export function useSaveHelpline(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveHelpline) =>
      api.request(`${pathOf(orgId, eventId)}/helpline`, {
        method: 'PATCH',
        body,
        schema: HelplineSchema,
      }),
    onSuccess: (saved) => cache.setQueryData(keyOf(orgId, eventId, 'helpline'), saved),
  });
}

export function useArticles(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keyOf(orgId, eventId, 'articles'),
    queryFn: async ({ signal }) =>
      (
        await api.request(`${pathOf(orgId, eventId)}/articles`, {
          schema: ArticleListSchema,
          signal,
        })
      ).data,
  });
}

/** The newest 50. Answering them makes room for the next. */
export function useOpenQuestions(orgId: string, eventId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keyOf(orgId, eventId, 'open-questions'),
    queryFn: async ({ signal }) =>
      (
        await api.request(`${pathOf(orgId, eventId)}/open-questions`, {
          schema: OpenQuestionPageSchema,
          signal,
        })
      ).data,
    ...FROM_OTHERS,
  });
}

export function useArticleChanges(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const base = pathOf(orgId, eventId);
  const onSettled = () =>
    Promise.all(
      ['articles', 'open-questions'].map((what) =>
        cache.invalidateQueries({ queryKey: keyOf(orgId, eventId, what) }),
      ),
    );
  return {
    /** With the ID of a question, this is its answer. */
    save: useMutation({
      mutationFn: ({
        article,
        questionId,
        ...body
      }: CreateArticle & { article?: Article; questionId?: string }) => {
        if (article) {
          return api.request(`${base}/articles/${article.id}`, {
            method: 'PATCH',
            body: { ...body, version: article.version },
            schema: ArticleSchema,
          });
        }
        const path = questionId ? `open-questions/${questionId}/answer` : 'articles';
        return api.request(`${base}/${path}`, { method: 'POST', body, schema: ArticleSchema });
      },
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (what: { articleId: string } | { questionId: string }) =>
        api.request(
          'articleId' in what
            ? `${base}/articles/${what.articleId}`
            : `${base}/open-questions/${what.questionId}`,
          { method: 'DELETE', schema: z.undefined() },
        ),
      onSettled,
    }),
  };
}

/** Where a phone service has to ask, for organisers with a number of their own. */
export function useHelplinePhone(orgId: string, eventId: string, enabled: boolean) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'helpline-phone', eventId],
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/events/${eventId}/helpline/phone`, {
        schema: HelplinePhoneSchema,
        signal,
      }),
    enabled,
    // It has a signature with a time in it, so a new one would look different for no reason
    staleTime: Infinity,
  });
}
