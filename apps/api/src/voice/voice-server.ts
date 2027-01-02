import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  can,
  StartVoiceSchema,
  VOICE_SAMPLE_RATE,
  VoiceInSchema,
  type Role,
  type StartVoice,
  type VoiceEnd,
  type VoiceOut,
  type VoiceTicket,
} from '@elswarm/shared';
import mongoose from 'mongoose';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import type { Runner } from '../agents/runner.ts';
import { AppError, notFound, unavailable } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import { readLink, signLink } from '../lib/signed-link.ts';
import type { OrgContext } from '../middleware/require-org.ts';
import { createCallTask, type CallTask } from '../agents/call-task.ts';
import { getProposal } from '../modules/approvals/proposal.service.ts';
import { readCaller, readCallLink } from '../modules/calls/call-links.ts';
import * as calls from '../modules/calls/call.repo.ts';
import { briefFor } from '../modules/calls/call.service.ts';
import { findHelpline } from '../modules/helpline/helpline.repo.ts';
import { findRole } from '../modules/organizations/membership.repo.ts';
import { findMany } from '../modules/people/person.repo.ts';
import { requirePublicEvent } from '../modules/public/public.service.ts';
import type { PhoneService } from '../phone/phone.ts';
import type { Voice } from './index.ts';
import { talkToCallee, talkToCaller, type PhoneTools } from './phone-talk.ts';
import { startVoiceSession, type VoiceSession, type VoiceTimes } from './session.ts';

const TICKET_MS = 60_000;
const PATH = /^\/api\/v1\/(voice|phone\/line)\/([\w.-]+)$/;
/** One server can do this many talks at once. */
const MAX_TALKS = 50;
const MAX_VISITOR_TALKS = 35;
/** A browser that cannot keep up gets no more sound than this, in bytes. */
const MAX_WAITING = 8 * 1024 * 1024;

const TicketSchema = z.strictObject({
  organizationId: z.string(),
  eventId: z.string(),
  userId: z.string(),
  /** For a visitor: the public address of the event. They have no role that could be read again. */
  slug: z.string().nullable(),
  /** For somebody who practises a call before it is approved. */
  proposalId: z.string().nullable(),
  start: StartVoiceSchema,
});

type Ticket = z.output<typeof TicketSchema>;

type Options = {
  voice: Voice | null;
  runner: Runner;
  logger: Logger;
  secret: string;
  isAllowedOrigin: (origin: string | undefined) => boolean;
  /** Whose lines are accepted. */
  phone?: PhoneService | null;
  times?: VoiceTimes;
};

export type VoiceServer = {
  isConnected: boolean;
  /** For a browser, which cannot send its sign-in with a WebSocket. */
  createTicket(
    org: OrgContext,
    eventId: string,
    start: StartVoice,
    more?: { slug?: string; proposalId?: string },
  ): VoiceTicket;
  attach(server: Server): void;
  close(): Promise<void>;
};

const refuse = (socket: Duplex, status: string) => socket.end(`HTTP/1.1 ${status}\r\n\r\n`);

/** Talks over WebSockets. Messages are JSON, with sound as Base64: see shared/schemas/voice.ts. */
export function createVoiceServer(options: Options): VoiceServer {
  const { voice, runner, logger, secret, isAllowedOrigin, phone = null, times } = options;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 300_000 });
  const talks = new Map<WebSocket, VoiceSession | null>();

  async function talk(
    socket: WebSocket,
    org: OrgContext,
    eventId: string,
    start: StartVoice,
    audience: 'organizer' | 'visitor',
    proposalId: string | null,
  ) {
    if (!voice) return;
    talks.set(socket, null);
    const send = (message: VoiceOut) => {
      if (socket.readyState !== socket.OPEN) return;
      if (message.type === 'audio' && socket.bufferedAmount > MAX_WAITING) return;
      socket.send(JSON.stringify(message));
    };
    let session: VoiceSession | null = null;
    let hasLeft = false;
    socket.on('close', () => {
      hasLeft = true;
      talks.delete(socket);
      session?.end('user');
    });
    socket.on('error', (error) => logger.warn({ err: error }, 'a talk lost its connection'));
    socket.on('message', (data: Buffer) => {
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        message = null;
      }
      const parsed = VoiceInSchema.safeParse(message);
      if (parsed.success) session?.receive(parsed.data);
      else socket.close(1008, 'This message is not part of the protocol');
    });
    try {
      const call = proposalId ? await practice(org, proposalId, send) : undefined;
      session = await startVoiceSession({
        // What is said in a practised call is not a question to the assistant
        org: call ? { ...org, userId: new mongoose.Types.ObjectId().toString() } : org,
        eventId,
        start,
        audience,
        ...(call && { call, opening: call.brief.opening }),
        runner,
        ears: voice.ears,
        mouth: voice.mouth,
        send,
        onEnd: (reason) => socket.close(1000, reason),
        logger,
        ...(times && { times }),
      });
      if (hasLeft) session.end('user');
      else talks.set(socket, session);
    } catch (error) {
      logger.error({ err: error }, 'a talk could not begin');
      const text =
        error instanceof AppError ? error.detail : 'Speech is not available at the moment.';
      send({ type: 'problem', text });
      send({ type: 'end', reason: 'error' });
      socket.close(1000, 'error');
    }
  }

  /** The same call as on the phone, with the first person of the list, and nothing of it is saved. */
  async function practice(
    org: OrgContext,
    proposalId: string,
    send: (message: VoiceOut) => void,
  ): Promise<CallTask> {
    const { action, eventId, preview } = await getProposal(org, proposalId);
    if (action.kind !== 'phone.start_calls' || preview.kind !== action.kind) throw notFound();
    const name = preview.people[0]?.name ?? '';
    const people = await findMany(org.id, action.personIds);
    const person = people.find((one) => one.name === name);
    if (!person) throw notFound('One of these people does not exist any more.');
    const who = { personId: person._id.toString(), name };
    const brief = await briefFor(org.id, eventId, action, who);
    return createCallTask(brief, (result, note) => {
      send({ type: 'result', result, note });
      return Promise.resolve();
    });
  }

  /** A phone service connects the sound of a call to us: of one that we made, or of a visitor. */
  async function answerPhone(req: IncomingMessage, socket: Duplex, head: Buffer, token: string) {
    if (!voice) return void refuse(socket, '403 Forbidden');
    const caller = readCaller(secret, token);
    const link = phone && !caller ? readCallLink(secret, token) : null;
    if (!caller && !link) return void refuse(socket, '403 Forbidden');
    if (talks.size >= (caller ? MAX_VISITOR_TALKS : MAX_TALKS)) {
      return void refuse(socket, '503 Service Unavailable');
    }
    const open = (begin: (tools: PhoneTools) => Promise<VoiceSession | null>) =>
      sockets.handleUpgrade(req, socket, head, (accepted) => {
        talks.set(accepted, null);
        accepted.on('close', () => talks.delete(accepted));
        void begin({ socket: accepted, voice, runner, logger, times }).then((session) => {
          if (session && talks.has(accepted)) talks.set(accepted, session);
        });
      });
    if (caller) return open((tools) => talkToCaller({ ...tools, caller }));
    if (!link || !phone) return;
    // Only once: a second line for the same call finds no call that rings
    const answered = { status: 'talking', answeredAt: new Date() } as const;
    const call = await calls.move(link, ['dialing', 'ringing'], answered);
    if (!call) return void refuse(socket, '403 Forbidden');
    open((tools) => talkToCallee({ ...tools, call, phone }));
  }

  /** Read again, because everything may have changed since the ticket. null = the door is closed. */
  async function roleOf({ organizationId, eventId, userId, slug }: Ticket): Promise<Role | null> {
    if (slug === null) {
      const role = await findRole(organizationId, userId);
      return role && can(role, 'agents:ask') ? role : null;
    }
    const event = await requirePublicEvent(slug).catch(() => null);
    const helpline = event && (await findHelpline({ organizationId, eventId }));
    return helpline?.isOn && helpline.hasVoice ? 'viewer' : null;
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const [, door, token] = PATH.exec(req.url ?? '') ?? [];
    if (!token) return void refuse(socket, '404 Not Found');
    // No browser comes through this door, so there is no origin to check
    if (door === 'phone/line') return answerPhone(req, socket, head, token);
    if (!isAllowedOrigin(req.headers.origin)) return void refuse(socket, '403 Forbidden');
    const ticket = readLink(secret, token, 'voice', TicketSchema);
    if (!ticket) return void refuse(socket, '403 Forbidden');
    const { organizationId, eventId, userId, slug, proposalId, start } = ticket;
    const role = await roleOf(ticket);
    if (!role) return void refuse(socket, '403 Forbidden');
    // Visitors leave room for the people who run the event
    if (talks.size >= (slug ? MAX_VISITOR_TALKS : MAX_TALKS)) {
      return void refuse(socket, '503 Service Unavailable');
    }
    sockets.handleUpgrade(req, socket, head, (accepted) => {
      const org = { id: organizationId, userId, role };
      void talk(accepted, org, eventId, start, slug ? 'visitor' : 'organizer', proposalId);
    });
  }

  return {
    isConnected: voice !== null && runner.isConnected,
    createTicket(org, eventId, start, { slug = null, proposalId = null } = {}) {
      if (!voice || !runner.isConnected) {
        throw unavailable('No speech service is connected to this server. You can type instead.');
      }
      const content = {
        organizationId: org.id,
        eventId,
        userId: org.userId,
        slug,
        proposalId,
        start,
      };
      const token = signLink(secret, 'voice', content, Date.now() + TICKET_MS);
      return { path: `/voice/${token}`, sampleRate: VOICE_SAMPLE_RATE };
    },
    attach(server) {
      server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy());
        upgrade(req, socket, head).catch((error: unknown) => {
          logger.error({ err: error }, 'a talk could not be opened');
          refuse(socket, '500 Internal Server Error');
        });
      });
    },
    async close() {
      const reason: VoiceEnd = 'stopped';
      const closing = [...talks].map(
        ([socket, session]) =>
          new Promise<void>((resolve) => {
            socket.once('close', () => resolve());
            if (session) session.end(reason);
            else socket.close(1001);
          }),
      );
      await Promise.all(closing);
      sockets.close();
    },
  };
}
