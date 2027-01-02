import { MAX_CALL_MINUTES, VOICE_SAMPLE_RATE } from '@elswarm/shared';
import type { WebSocket } from 'ws';
import { createCallTask } from '../agents/call-task.ts';
import type { Runner } from '../agents/runner.ts';
import type { Logger } from '../lib/logger.ts';
import type { Caller } from '../modules/calls/call-links.ts';
import type { CallDoc } from '../modules/calls/call.models.ts';
import * as calls from '../modules/calls/call.repo.ts';
import { briefFor } from '../modules/calls/call.service.ts';
import { findHelpline } from '../modules/helpline/helpline.repo.ts';
import { suppress } from '../modules/messages/suppression.ts';
import { getStopState } from '../modules/stop-switch/stop-switch.service.ts';
import { PHONE_RATE, type PhoneLine, type PhoneService } from '../phone/phone.ts';
import { openTwilioLine } from '../phone/twilio.ts';
import type { Voice } from './index.ts';
import { createLowPass, createResampler, durationMs } from './pcm.ts';
import {
  startVoiceSession,
  type VoiceOptions,
  type VoiceSession,
  type VoiceTimes,
} from './session.ts';

/** On the phone nobody sees that somebody is listening, so silence ends a call much earlier. */
const SILENCE_MS = 20_000;
const OPEN_MS = 10_000;
const LOOK_MS = 3000;
/** What a phone can carry ends here, in hertz. */
const CUTOFF = 3400;

/** The sound of an answer on its way to the phone, and how much of it was really played. */
export function createSpeaker(line: PhoneLine) {
  const lowPass = createLowPass(VOICE_SAMPLE_RATE, CUTOFF);
  const toPhone = createResampler(VOICE_SAMPLE_RATE, PHONE_RATE);
  const sentMs = new Map<number, number>();
  const cleared = new Set<number>();
  return {
    play(turn: number, pcm: Buffer) {
      const ms = (sentMs.get(turn) ?? 0) + durationMs(pcm, VOICE_SAMPLE_RATE);
      sentMs.set(turn, ms);
      line.play(toPhone(lowPass(pcm)));
      // Comes back when the phone has played everything before it
      line.mark(`${turn}:${ms}`);
    },
    clear(turn: number) {
      cleared.add(turn);
      line.clear();
    },
    /** Marks also come back for what was thrown away, and nobody has heard that. */
    readMark(name: string) {
      const [turn = NaN, ms = NaN] = name.split(':').map(Number);
      return Number.isNaN(ms) || cleared.has(turn) ? null : { turn, ms };
    },
  };
}

export type PhoneTools = {
  socket: WebSocket;
  voice: Voice;
  runner: Runner;
  logger: Logger;
  times?: VoiceTimes | undefined;
};
type Talk = Pick<VoiceOptions, 'org' | 'eventId' | 'start' | 'audience' | 'call'> & {
  opening: string;
};
type Options = PhoneTools & {
  organizationId: string;
  openLine: PhoneService['openLine'];
  maxMinutes: number;
  /** Who is there, and what it is about. null when nobody can be talked to. */
  prepare: () => Promise<Talk | null>;
  /** The line is closed, whoever closed it. */
  onClosed: () => void;
  onFailure: () => Promise<void>;
};

/** A talk over a phone line, from the moment when it is open until it is closed. */
async function talk(options: Options): Promise<VoiceSession | null> {
  const { socket, voice, runner, logger, times, organizationId, openLine, maxMinutes } = options;
  let session: VoiceSession | null = null;
  const isOpen = Promise.withResolvers<boolean>();
  const line = openLine(socket, {
    onOpen: () => isOpen.resolve(true),
    onSound: (pcm) => session?.receive({ type: 'audio', data: fromPhone(pcm).toString('base64') }),
    onMark: (name) => {
      const played = speaker.readMark(name);
      if (played) session?.receive({ type: 'played', ...played });
    },
  });
  const fromPhone = createResampler(PHONE_RATE, VOICE_SAMPLE_RATE);
  const speaker = createSpeaker(line);

  const timer = setTimeout(() => isOpen.resolve(false), OPEN_MS);
  const watching = setInterval(() => {
    getStopState(organizationId).then(
      ({ organization, everywhere }) => {
        if (organization || everywhere) session?.end('stopped');
      },
      (error: unknown) => logger.error({ err: error }, 'the stop switch could not be read'),
    );
  }, LOOK_MS);
  let isClosed = false;
  socket.on('error', (error) => logger.warn({ err: error }, 'a call lost its line'));
  socket.on('close', () => {
    isClosed = true;
    isOpen.resolve(false);
    clearTimeout(timer);
    clearInterval(watching);
    session?.end('user');
    options.onClosed();
  });

  try {
    const prepared = await options.prepare();
    if (!prepared || !(await isOpen.promise)) {
      if (!isClosed) socket.close(1000);
      return null;
    }
    clearTimeout(timer);
    session = await startVoiceSession({
      ...prepared,
      runner,
      ears: voice.ears,
      mouth: voice.mouth,
      send(message) {
        if (message.type === 'audio')
          speaker.play(message.turn, Buffer.from(message.data, 'base64'));
        if (message.type === 'clear') speaker.clear(message.turn);
      },
      // The service hangs up when the line is closed
      onEnd: (reason) => socket.close(1000, reason),
      logger,
      times: { silenceMs: SILENCE_MS, talkMs: maxMinutes * 60_000, ...times },
    });
    // It may have been closed while ears and mouth were opened
    if (isClosed) session.end('user');
    return session;
  } catch (error) {
    logger.error({ err: error }, 'nobody could be talked to on the phone');
    await options.onFailure();
    socket.close(1000);
    return null;
  }
}

/** Somebody whom we have called has just answered. */
export async function talkToCallee(
  tools: PhoneTools & { call: CallDoc; phone: PhoneService },
): Promise<VoiceSession | null> {
  const { call, phone, logger } = tools;
  const scope = { organizationId: call.organizationId.toString(), callId: call._id.toString() };
  const eventId = call.eventId.toString();
  return talk({
    ...tools,
    organizationId: scope.organizationId,
    openLine: (socket, events) => phone.openLine(socket, events),
    maxMinutes: MAX_CALL_MINUTES,
    async prepare() {
      const listId = call.listId.toString();
      const list = await calls.findList({ organizationId: scope.organizationId, listId });
      if (!list) throw new Error('A call without its list');
      const person = { personId: call.personId.toString(), name: call.name };
      const brief = await briefFor(scope.organizationId, eventId, list, person);
      return {
        // Nobody of the organisation is on the phone. What was said belongs to the call.
        org: { id: scope.organizationId, role: 'viewer', userId: scope.callId },
        eventId,
        start: { conversationId: scope.callId, language: list.language },
        audience: 'visitor',
        opening: brief.opening,
        call: createCallTask(brief, async (result, note) => {
          await calls.setResult(scope, result, note);
          if (result === 'no_more_calls') {
            await suppress(scope.organizationId, call.phone, 'no_more_calls');
          }
        }),
      };
    },
    onClosed() {
      const ended = { status: 'done', endedAt: new Date() } as const;
      calls.move(scope, ['talking'], ended).catch((error: unknown) => {
        logger.error({ err: error, callId: scope.callId }, 'the end of a call was not saved');
      });
    },
    async onFailure() {
      await calls.move(scope, ['talking'], {
        status: 'failed',
        problem: 'Something did not work on our side.',
        endedAt: new Date(),
      });
    },
  });
}

/** In the visitor's own time. Somebody who wants to talk longer can call again. */
const MAX_VISITOR_MINUTES = 10;
/** That it is an AI is said by us, and is not a setting. */
const openingOfHelpline = (greeting: string) =>
  `${greeting} I am an AI, and I can make mistakes. आप हिंदी में भी बात कर सकते हैं।`;

/** A visitor has called the helpline. We do not know who it is, and do not keep their number. */
export async function talkToCaller(
  tools: PhoneTools & { caller: Caller },
): Promise<VoiceSession | null> {
  const { organizationId, eventId, visitId } = tools.caller;
  return talk({
    ...tools,
    organizationId,
    openLine: openTwilioLine,
    maxMinutes: MAX_VISITOR_MINUTES,
    async prepare() {
      const helpline = await findHelpline({ organizationId, eventId });
      if (!helpline?.isOn || !helpline.hasVoice) return null;
      return {
        org: { id: organizationId, role: 'viewer', userId: visitId },
        eventId,
        start: { conversationId: null, language: 'multi' },
        audience: 'visitor',
        opening: openingOfHelpline(helpline.greeting),
      };
    },
    onClosed: () => undefined,
    onFailure: () => Promise.resolve(),
  });
}
