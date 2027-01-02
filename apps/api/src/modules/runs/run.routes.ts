import {
  AiStatusSchema,
  RunPageSchema,
  RunQuerySchema,
  RunSchema,
  RunStreamSchema,
  StartRunSchema,
  StartVoiceSchema,
  StreamQuerySchema,
  VoiceTicketSchema,
  type Run,
} from '@elswarm/shared';
import { toEvent, type Runner } from '../../agents/runner.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { VoiceServer } from '../../voice/voice-server.ts';
import * as events from '../events/event.repo.ts';
import type { RunDoc } from './run.models.ts';
import * as runs from './run.repo.ts';

const allow = 'agents:ask';
const all = '/events/:eventId/runs';
const one = `${all}/:runId` as const;

export const toRun = (doc: RunDoc): Run => ({
  id: doc._id.toString(),
  conversationId: doc.conversationId.toString(),
  channel: doc.channel,
  text: doc.text,
  status: doc.status,
  events: doc.events.map(toEvent),
  firstMs: doc.firstMs ?? null,
  createdAt: doc.createdAt.toISOString(),
});
const scopeOf = (org: { id: string; userId: string }, eventId: string) => ({
  organizationId: org.id,
  eventId,
  by: org.userId,
});

export function addRunRoutes(route: OrgEndpoints, runner: Runner, voice: VoiceServer): void {
  route.get('/ai', { summary: 'See what is connected', allow, response: AiStatusSchema }, () =>
    Promise.resolve({ assistant: runner.isConnected, voice: voice.isConnected }),
  );
  route.get(
    all,
    {
      summary: 'List what I asked the assistant, newest first',
      allow,
      query: RunQuerySchema,
      response: RunPageSchema,
    },
    async ({ org, params, query }) => {
      if (!(await events.findEvent(org.id, params.eventId))) throw notFound();
      const { docs, nextCursor } = await readPage(
        query,
        (doc: RunDoc) => doc.createdAt,
        (page) => runs.list(scopeOf(org, params.eventId), query.conversationId, page),
      );
      return { data: docs.map(toRun), nextCursor };
    },
  );
  route.post(
    all,
    {
      summary: 'Ask the assistant. The answer comes as events',
      allow,
      body: StartRunSchema,
      response: RunSchema,
      status: 201,
    },
    async ({ org, params, body }) =>
      toRun(await runner.start(org, params.eventId, { ...body, channel: 'text' })),
  );
  route.get(one, { summary: 'Read a run', allow, response: RunSchema }, async ({ org, params }) => {
    const run = await runs.find(scopeOf(org, params.eventId), params.runId);
    if (!run) throw notFound();
    return toRun(run);
  });
  route.stream(
    `${one}/events`,
    {
      summary: 'Follow a run while it happens',
      allow,
      query: StreamQuerySchema,
      event: RunStreamSchema,
    },
    ({ org, params, query, signal }) =>
      runner.watch(scopeOf(org, params.eventId), params.runId, query.after, signal),
  );
  route.post(`${one}/cancel`, { summary: 'Stop the assistant', allow }, ({ org, params }) =>
    runner.cancel(scopeOf(org, params.eventId), params.runId),
  );
  route.post(
    '/events/:eventId/voice',
    {
      summary: 'Get an address for talking to the assistant over a WebSocket',
      allow,
      body: StartVoiceSchema,
      response: VoiceTicketSchema,
      notRepeatable: 'An address is only good for one minute',
    },
    async ({ org, params, body }) => {
      if (!(await events.findEvent(org.id, params.eventId))) throw notFound();
      return voice.createTicket(org, params.eventId, body);
    },
  );
}
