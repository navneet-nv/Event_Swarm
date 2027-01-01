import {
  AiStatusSchema,
  RunPageSchema,
  RunSchema,
  RunStreamSchema,
  type Run,
  type RunEvent,
} from '@elswarm/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { ApiError, type ApiClient } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';

const RETRY_MS = 1000;

export function useAiStatus(orgId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['orgs', orgId, 'ai'],
    queryFn: ({ signal }) => api.request(`/orgs/${orgId}/ai`, { schema: AiStatusSchema, signal }),
  });
}

/** Follows a run to its end. When the connection breaks, it goes on where it was. */
async function* follow(api: ApiClient, path: string, signal: AbortSignal) {
  let last = 0;
  for (;;) {
    try {
      const options = { schema: RunStreamSchema, signal };
      for await (const event of api.stream(`${path}/events?after=${last}`, options)) {
        if (event.type !== 'delta') last = event.n;
        yield event;
        if (event.type === 'finished') return;
      }
    } catch (error) {
      if (signal.aborted) return;
      // Only a missing connection is worth another try
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    if (signal.aborted) return;
  }
}

/** One conversation about one event. It survives a reload, but not the end of the browser tab. */
export function useAssistant(orgId: string, eventId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  const base = `/orgs/${orgId}/events/${eventId}/runs`;
  const storageKey = `conversation:${eventId}`;
  const [conversationId, setConversationId] = useState(() => sessionStorage.getItem(storageKey));
  const [runs, setRuns] = useState<Run[]>([]);
  /** The words of the answer that is being written. */
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isAsking, setAsking] = useState(false);
  /** Counts the conversations on this page. A talk belongs to one of them. */
  const [number, setNumber] = useState(1);
  const leaving = useRef(new AbortController());

  const addEvent = useCallback((runId: string, event: RunEvent) => {
    setRuns((list) =>
      list.map((run) => {
        if (run.id !== runId || run.events.some(({ n }) => n === event.n)) return run;
        const status = event.type === 'finished' ? event.status : run.status;
        return { ...run, status, events: [...run.events, event] };
      }),
    );
  }, []);

  const watch = useCallback(
    async (run: Run, signal: AbortSignal) => {
      setDraft('');
      for await (const event of follow(api, `${base}/${run.id}`, signal)) {
        if (event.type === 'delta') setDraft((text) => text + event.text);
        else addEvent(run.id, event);
        // What it said before it used a tool is part of the answer, which comes as a whole
        if (event.type === 'tool.started') setDraft((text) => text && `${text}\n`);
        if (event.type === 'answer') setDraft('');
      }
      await cache.invalidateQueries({ queryKey: ['orgs', orgId, 'proposals', 'list'] });
    },
    [addEvent, api, base, cache, orgId],
  );

  // What was said before a reload, and the end of a run that was still going on
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    const { signal } = controller;
    const load = async () => {
      const saved = sessionStorage.getItem(storageKey);
      if (!saved) return;
      const { data } = await api.request(`${base}?conversationId=${saved}&limit=50`, {
        schema: RunPageSchema,
        signal,
      });
      const list = data.toReversed();
      setRuns(list);
      const last = list.at(-1);
      if (last?.status === 'running') await watch(last, signal);
    };
    load().catch((problem: unknown) => {
      if (!signal.aborted && problem instanceof Error) setError(problem.message);
    });
    return () => controller.abort();
  }, [api, base, storageKey, watch]);

  const ask = async (text: string): Promise<boolean> => {
    setError(null);
    setAsking(true);
    try {
      const run = await api.request(base, {
        method: 'POST',
        body: { text, conversationId },
        schema: RunSchema,
      });
      sessionStorage.setItem(storageKey, run.conversationId);
      setConversationId(run.conversationId);
      setRuns((list) => [...list, run]);
      void watch(run, leaving.current.signal).catch((problem: unknown) => {
        if (problem instanceof Error) setError(problem.message);
      });
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Something went wrong.');
      return false;
    } finally {
      setAsking(false);
    }
  };

  /** Shows a run that began somewhere else: in a talk. */
  const show = async (runId: string) => {
    const { signal } = leaving.current;
    try {
      const run = await api.request(`${base}/${runId}`, { schema: RunSchema, signal });
      sessionStorage.setItem(storageKey, run.conversationId);
      setConversationId(run.conversationId);
      // Its events come from the beginning, so none is counted twice
      setRuns((list) => [...list, { ...run, events: [], status: 'running' }]);
      await watch(run, signal);
    } catch (problem) {
      if (!signal.aborted && problem instanceof Error) setError(problem.message);
    }
  };

  const running = runs.find(({ status }) => status === 'running');
  return {
    runs,
    draft,
    error,
    isBusy: isAsking || running !== undefined,
    number,
    conversationId,
    ask,
    show,
    stop: async () => {
      if (!running) return;
      await api.request(`${base}/${running.id}/cancel`, { method: 'POST', schema: z.undefined() });
    },
    startOver: () => {
      sessionStorage.removeItem(storageKey);
      setConversationId(null);
      setRuns([]);
      setNumber((now) => now + 1);
      setError(null);
    },
  };
}
