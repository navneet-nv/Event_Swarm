import { MAX_CALL_MINUTES, VOICE_SAMPLE_RATE } from '@elswarm/shared';
import type { WebSocket } from 'ws';
import { createCallTask } from '../agents/call-task.ts';
import type { Runner } from '../agents/runner.ts';
import type { Logger } from '../lib/logger.ts';
import type { CallDoc } from '../modules/calls/call.models.ts';
import * as calls from '../modules/calls/call.repo.ts';
import { briefFor } from '../modules/calls/call.service.ts';
import { suppress } from '../modules/messages/suppression.ts';
import { getStopState } from '../modules/stop-switch/stop-switch.service.ts';
import { PHONE_RATE, type PhoneLine, type PhoneService } from '../phone/phone.ts';
import type { Voice } from './index.ts';
import { createLowPass, createResampler, durationMs } from './pcm.ts';
import { startVoiceSession, type VoiceSession, type VoiceTimes } from './session.ts';

/** On the phone nobody sees that somebody is listening, so silence ends a call much earlier. */
const SILENCE_MS = 20_000;
const OPEN_MS = 10_000;
const LOOK_MS = 3000;
/** What a phone can carry ends here, in hertz. */
const CUTOFF = 3400;

type Options = {
  socket: WebSocket;
  call: CallDoc;
  phone: PhoneService;
  voice: Voice;
  runner: Runner;
  logger: Logger;
  times?: VoiceTimes | undefined;
};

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

/** One phone call that somebody has just answered, from the first word until the line is closed. */
export async function talkOnPhone(options: Options): Promise<VoiceSession | null> {
  const { socket, call, phone, voice, runner, logger, times } = options;
  const scope = { organizationId: call.organizationId.toString(), callId: call._id.toString() };
  const eventId = call.eventId.toString();
  let session: VoiceSession | null = null;

  const isOpen = Promise.withResolvers<boolean>();
  const line = phone.openLine(socket, {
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
    getStopState(scope.organizationId).then(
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
    const ended = { status: 'done', endedAt: new Date() } as const;
    calls.move(scope, ['talking'], ended).catch((error: unknown) => {
      logger.error({ err: error, callId: scope.callId }, 'the end of a call was not saved');
    });
  });

  try {
    const list = await calls.findList({
      organizationId: scope.organizationId,
      listId: call.listId.toString(),
    });
    if (!list) throw new Error('A call without its list');
    const person = { personId: call.personId.toString(), name: call.name };
    const brief = await briefFor(scope.organizationId, eventId, list, person);
    const task = createCallTask(brief, async (result, note) => {
      await calls.setResult(scope, result, note);
      if (result === 'no_more_calls') {
        await suppress(scope.organizationId, call.phone, 'no_more_calls');
      }
    });
    if (!(await isOpen.promise)) {
      if (!isClosed) socket.close(1000);
      return null;
    }
    clearTimeout(timer);
    session = await startVoiceSession({
      // Nobody of the organisation is on the phone. What was said belongs to the call.
      org: { id: scope.organizationId, role: 'viewer', userId: scope.callId },
      eventId,
      start: { conversationId: scope.callId, language: list.language },
      audience: 'visitor',
      call: task,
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
      times: { silenceMs: SILENCE_MS, talkMs: MAX_CALL_MINUTES * 60_000, ...times },
    });
    // It may have been closed while ears and mouth were opened
    if (isClosed) session.end('user');
    return session;
  } catch (error) {
    logger.error({ err: error, callId: scope.callId }, 'a call could not be talked in');
    await calls.move(scope, ['talking'], {
      status: 'failed',
      problem: 'Something did not work on our side.',
      endedAt: new Date(),
    });
    socket.close(1000);
    return null;
  }
}
