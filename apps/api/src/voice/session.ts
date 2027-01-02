import {
  VOICE_SAMPLE_RATE,
  type StartVoice,
  type VoiceEnd,
  type VoiceIn,
  type VoiceOut,
} from '@elswarm/shared';
import type { CallTask } from '../agents/call-task.ts';
import type { Runner } from '../agents/runner.ts';
import { AppError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import type { OrgContext } from '../middleware/require-org.ts';
import type { RunDoc } from '../modules/runs/run.models.ts';
import { createResampler, durationMs } from './pcm.ts';
import { createSentences } from './sentences.ts';
import type { Hearing, SpeechToText, Speaking, TextToSpeech } from './speech.ts';
import { createVad } from './vad.ts';

/** Sound from before the moment when speech was noticed. Without it, first letters are missing. */
const BEFORE_MS = 300;
const MAX_TALK_MS = 10 * 60_000;
const MAX_SILENCE_MS = 60_000;
/** After a sentence, for the recogniser to send its final text. */
const MAX_FINAL_MS = 5000;
/** On the phone, people say "hello?" first. So we wait for that, but not for long. */
const GREETING_MS = 1500;
const MAX_GREETING_MS = 5000;
const SORRY = {
  en: 'I am sorry, something does not work on my side. The organisers will contact you. Goodbye.',
  hi: 'माफ़ कीजिए, मेरी तरफ़ कुछ काम नहीं कर रहा है। आयोजक आपसे संपर्क करेंगे। नमस्ते।',
};

export type VoiceTimes = {
  talkMs?: number;
  silenceMs?: number;
  finalMs?: number;
  endMs?: number;
  greetingMs?: number;
};

export type VoiceOptions = {
  org: OrgContext;
  eventId: string;
  start: StartVoice;
  audience: 'organizer' | 'visitor';
  /** What is said first, to somebody who sees no screen. It is always said to its end. */
  opening?: string;
  /** For a phone call that has a task. It ends when the task is done. */
  call?: CallTask;
  runner: Pick<Runner, 'answer' | 'setHeard' | 'noteFirstSound'>;
  ears: SpeechToText;
  mouth: TextToSpeech;
  send: (message: VoiceOut) => void;
  onEnd: (reason: VoiceEnd) => void;
  logger: Logger;
  times?: VoiceTimes;
};

export type VoiceSession = {
  receive(message: VoiceIn): void;
  end(reason: VoiceEnd): void;
};

/** One answer, from the question until the loudspeaker is quiet again. */
type Turn = {
  number: number;
  controller: AbortController;
  /** Everything that was sent to be heard, with its length. */
  spoken: { text: string; ms: number; isWhole: boolean }[];
  playedMs: number;
  isComplete: boolean;
  isOver: boolean;
  /** The first words on the phone are always said to their end: who calls, and that it is an AI. */
  isProtected: boolean;
  firstWordAt: number;
  run: RunDoc | null;
};

/**
 * A talk with the assistant. Ears, agent and mouth work at the same time: the first sentence is spoken
 * while the model still writes the second one. Whenever the person speaks, everything that belongs to
 * the current answer ends at once.
 */
export async function startVoiceSession(options: VoiceOptions): Promise<VoiceSession> {
  const {
    org,
    eventId,
    start,
    audience,
    opening,
    call,
    runner,
    ears,
    mouth,
    send,
    onEnd,
    logger,
    times = {},
  } = options;
  let { conversationId } = start;
  let isOver = false;
  let turn: Turn | null = null;
  let turns = 0;
  let endedAt = 0;
  let unfinished = '';
  /** Final texts that are still on their way. */
  let expected = 0;
  let interruptions = 0;
  /** False until we have begun to speak on the phone. */
  let hasBegun = opening === undefined;
  /** After this answer there is nothing more to say. */
  let isLast = false;
  let last = Promise.resolve();
  /** A question has to see what was heard of the answer before it, so they wait for each other. */
  const inOrder = (work: () => Promise<void>) => {
    last = last.then(work).catch((error: unknown) => fail(error, 'a talk broke'));
  };
  let waitForFinal: NodeJS.Timeout | undefined;
  let waitForWords: NodeJS.Timeout | undefined;
  let waitForGreeting: NodeJS.Timeout | undefined;

  const vad = createVad({
    sampleRate: VOICE_SAMPLE_RATE,
    ...(times.endMs !== undefined && { endMs: times.endMs }),
  });
  const forEars = createResampler(VOICE_SAMPLE_RATE, ears.sampleRate);
  /** The last moments of silence, oldest first. */
  let before: Buffer[] = [];

  const end = (reason: VoiceEnd) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(waitForFinal);
    clearTimeout(waitForWords);
    clearTimeout(waitForGreeting);
    clearTimeout(talkTimer);
    turn?.controller.abort();
    hearing?.close();
    speaking?.close();
    send({ type: 'end', reason });
    onEnd(reason);
  };
  const fail = (error: unknown, what: string) => {
    if (isOver) return;
    logger.error({ err: error, eventId }, what);
    send({ type: 'problem', text: 'The line broke. Please start again.' });
    end('error');
  };
  const listen = () => {
    vad.setGuard(false);
    send({ type: 'state', state: 'listening' });
    clearTimeout(waitForWords);
    waitForWords = setTimeout(() => end('silence'), times.silenceMs ?? MAX_SILENCE_MS);
  };

  let hearing: Hearing | null = null;
  let speaking: Speaking | null = null;
  const talkTimer = setTimeout(() => end('time'), times.talkMs ?? MAX_TALK_MS);

  /** What the person can have heard of an answer, by the sound that was really played. */
  const heardOf = ({ spoken, playedMs }: Turn): string => {
    const heard: string[] = [];
    let ms = 0;
    for (const sentence of spoken) {
      // Less than half of a sentence says nothing, and how long half is, is only known at its end
      if (!sentence.isWhole || playedMs < ms + sentence.ms / 2) break;
      heard.push(sentence.text);
      ms += sentence.ms;
    }
    return heard.join(' ');
  };

  const interrupt = (isForced = false) => {
    if (turn?.isProtected && !turn.isOver && !isForced) return;
    interruptions += 1;
    if (!turn || turn.isOver) return;
    turn.isOver = true;
    turn.controller.abort();
    send({ type: 'clear', turn: turn.number });
    // While it is still being written, `answer` does this when the agent has stopped
    const now = turn;
    if (now.isComplete) inOrder(() => remember(now));
  };
  /** The next question should know what was heard, and not what was only written. */
  const remember = async (now: Turn): Promise<void> => {
    if (now.run) await runner.setHeard(now.run, heardOf(now));
  };

  const finishTurn = (now: Turn) => {
    if (now.isOver || !now.isComplete) return;
    const sentMs = now.spoken.reduce((sum, { ms }) => sum + ms, 0);
    if (now.playedMs < sentMs - 100) return;
    now.isOver = true;
    if (isLast || call?.isFinished()) end('agent');
    else listen();
  };

  type Say = (sentence: string) => void;
  /** Speaks while `fill` still writes. */
  async function takeTurn(
    isProtected: boolean,
    fill: (now: Turn, enqueue: Say, signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    clearTimeout(waitForWords);
    const number = (turns += 1);
    const controller = new AbortController();
    const { signal } = controller;
    const now: Turn = {
      number,
      controller,
      spoken: [],
      playedMs: 0,
      isComplete: false,
      isOver: false,
      isProtected,
      firstWordAt: 0,
      run: null,
    };
    turn = now;
    const heardAt = Date.now();
    const asked = endedAt || heardAt;
    endedAt = 0;
    let isSounding = false;
    const noteSound = () => {
      if (now.run) void runner.noteFirstSound(now.run, Date.now() - asked);
    };
    send({ type: 'state', state: 'thinking' });

    const forBrowser = createResampler(mouth.sampleRate, VOICE_SAMPLE_RATE);
    const say = async (sentence: string): Promise<void> => {
      if (signal.aborted || !speaking) return;
      const spoken = { text: sentence, ms: 0, isWhole: false };
      now.spoken.push(spoken);
      send({ type: 'said', turn: number, text: sentence });
      for await (const piece of speaking.speak(sentence, signal)) {
        if (signal.aborted) return;
        const pcm = forBrowser(piece);
        if (pcm.length === 0) continue;
        spoken.ms += durationMs(pcm, VOICE_SAMPLE_RATE);
        if (!isSounding) {
          isSounding = true;
          vad.setGuard(true);
          send({ type: 'state', state: 'speaking' });
          const since = (moment: number) => Math.max(0, moment - asked);
          // The first words on the phone are no answer to anything
          if (now.firstWordAt > 0) {
            noteSound();
            send({
              type: 'latency',
              turn: number,
              heard: since(heardAt),
              firstWord: since(now.firstWordAt),
              firstSound: since(Date.now()),
            });
          }
        }
        send({ type: 'audio', turn: number, data: pcm.toString('base64') });
      }
      // An interruption ends the sound as well
      spoken.isWhole = !signal.aborted;
    };
    // One sentence after the other, while the model goes on writing
    let queue = Promise.resolve();
    const enqueue = (sentence: string) => {
      if (sentence) queue = queue.then(() => say(sentence));
      // Waited for below. Until then a failure must not count as forgotten.
      queue.catch(() => undefined);
    };

    try {
      await fill(now, enqueue, signal);
      await queue;
    } catch (error) {
      if (!signal.aborted) {
        const isOurs = error instanceof AppError;
        if (!isOurs) logger.error({ err: error, eventId }, 'an answer could not be spoken');
        const problem = isOurs ? error.detail : 'I could not answer that. Please try again.';
        send({ type: 'problem', text: problem });
        if (opening !== undefined) {
          // Somebody on the phone sees no text, and silence would be worse than a short excuse
          isLast = true;
          await say(SORRY[start.language === 'hi' ? 'hi' : 'en']);
        }
      }
    }
    if (signal.aborted) {
      await remember(now);
      return;
    }
    now.isComplete = true;
    finishTurn(now);
  }

  /** Asks the agent and speaks its answer. */
  const answer = (text: string) =>
    takeTurn(false, async (now, enqueue, signal) => {
      const question = {
        text,
        conversationId,
        audience,
        channel: 'voice' as const,
        ...(call && { call }),
      };
      const begun = await runner.answer(org, eventId, question, signal);
      now.run = begun.run;
      conversationId = begun.run.conversationId.toString();
      send({ type: 'run', turn: now.number, runId: begun.run._id.toString() });
      const sentences = createSentences();
      for await (const step of begun.steps) {
        if (step.type === 'delta') {
          now.firstWordAt ||= Date.now();
          for (const sentence of sentences.push(step.text)) enqueue(sentence);
        }
        if (step.type === 'tool.started') {
          // What it says before it looks something up fills the pause
          enqueue(sentences.rest());
          send({ type: 'tool', turn: now.number, label: step.label });
        }
        if (step.type === 'proposal.created') {
          send({ type: 'proposal', turn: now.number, proposalId: step.proposalId });
        }
      }
      enqueue(sentences.rest());
    });

  /** The first words on the phone: as they were approved, and not by the model. */
  const begin = () => {
    clearTimeout(waitForGreeting);
    if (hasBegun || isOver || opening === undefined) return;
    hasBegun = true;
    inOrder(() =>
      takeTurn(true, (_now, enqueue) => {
        const sentences = createSentences();
        for (const sentence of sentences.push(opening)) enqueue(sentence);
        enqueue(sentences.rest());
        return Promise.resolve();
      }),
    );
  };

  const ask = (text: string) => {
    interrupt();
    const before = interruptions;
    inOrder(async () => {
      if (isOver) return;
      if (interruptions === before) await answer(text);
      // They went on speaking before it began, so this belongs to what comes now
      else unfinished = `${text} ${unfinished}`.trim();
    });
  };

  const listener = {
    onPartial: (text: string) =>
      send({ type: 'heard', text: `${unfinished} ${text}`.trim(), isFinal: false }),
    onFinal: (text: string) => {
      expected = Math.max(0, expected - 1);
      unfinished = `${unfinished} ${text}`.trim();
      // Somebody who goes on after a short pause is still in the same sentence
      if (!vad.isSpeaking() && expected === 0) decide();
    },
    onError: (error: Error) => fail(error, 'speech recognition failed'),
  };
  /** Everything that was said is here. */
  const decide = () => {
    clearTimeout(waitForFinal);
    expected = 0;
    if (isOver) return;
    const words = unfinished;
    unfinished = '';
    if (!words) {
      listen();
      return;
    }
    send({ type: 'heard', text: words, isFinal: true });
    ask(words);
  };

  const receiveSound = (pcm: Buffer) => {
    const change = vad.push(pcm);
    if (!hasBegun) {
      // Nobody has to understand a "hello?". It only tells when it is our turn.
      if (change === 'start') {
        clearTimeout(waitForGreeting);
        waitForGreeting = setTimeout(begin, MAX_GREETING_MS);
      }
      if (change === 'end') begin();
      return;
    }
    if (change === 'start') {
      clearTimeout(waitForFinal);
      clearTimeout(waitForWords);
      interrupt();
      if (!turn?.isProtected || turn.isOver) send({ type: 'state', state: 'listening' });
      for (const piece of before) hearing?.send(forEars(piece));
      before = [];
    }
    if (vad.isSpeaking() || change === 'end') hearing?.send(forEars(pcm));
    else {
      before.push(pcm);
      const total = () =>
        before.reduce((sum, piece) => sum + durationMs(piece, VOICE_SAMPLE_RATE), 0);
      while (before.length > 1 && total() > BEFORE_MS) before.shift();
    }
    if (change === 'end') {
      endedAt = Date.now();
      expected += 1;
      hearing?.finish();
      send({ type: 'state', state: 'thinking' });
      waitForFinal = setTimeout(decide, times.finalMs ?? MAX_FINAL_MS);
    }
  };

  try {
    [hearing, speaking] = await Promise.all([
      ears.open(start.language, listener),
      mouth.open(start.language),
    ]);
  } catch (error) {
    clearTimeout(talkTimer);
    throw error;
  }
  send({ type: 'ready', conversationId });
  listen();
  if (!hasBegun) waitForGreeting = setTimeout(begin, times.greetingMs ?? GREETING_MS);

  return {
    end,
    receive(message) {
      if (isOver) return;
      switch (message.type) {
        case 'audio':
          receiveSound(Buffer.from(message.data, 'base64'));
          return;
        case 'text':
          ask(message.text);
          return;
        case 'interrupt':
          if (turn && !turn.isOver) {
            interrupt(true);
            listen();
          }
          return;
        case 'played':
          if (turn?.number === message.turn) {
            turn.playedMs = Math.max(turn.playedMs, message.ms);
            finishTurn(turn);
          }
          return;
        case 'end':
          end('user');
      }
    },
  };
}
