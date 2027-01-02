import type { CallResult, VoiceLanguage } from '@elswarm/shared';
import { z } from 'zod';
import { CALL_RESULTS } from '@elswarm/shared';
import { conflict } from '../lib/errors.ts';
import type { SessionLine } from './context.ts';
import { tool, type Tool } from './tools.ts';

/** Everything that the agent knows on the phone. It has no tool to find out more. */
export type CallBrief = {
  name: string;
  organization: string;
  event: { name: string; days: string; timezone: string };
  /** What was said first, word for word. */
  opening: string;
  question: string;
  language: VoiceLanguage;
  /** Only those that this person is in. */
  sessions: Omit<SessionLine, 'id'>[];
};

/** One call, as the agent sees it: what it is for, and a place to write down how it ended. */
export type CallTask = {
  brief: CallBrief;
  finish(result: CallResult, note: string | null): Promise<void>;
  isFinished(): boolean;
};

export function createCallTask(
  brief: CallBrief,
  save: (result: CallResult, note: string | null) => Promise<void>,
): CallTask {
  let isFinished = false;
  return {
    brief,
    isFinished: () => isFinished,
    async finish(result, note) {
      if (isFinished) throw conflict('written-down', 'This is written down already. Say goodbye.');
      await save(result, note);
      isFinished = true;
    },
  };
}

const finishCall = tool({
  name: 'finish_call',
  kind: 'propose',
  label: 'Writes down the answer',
  description:
    'Writes down how the call ended, and hangs up after your next words. Use it once, as soon as you have a clear answer or somebody does not want to talk.',
  allow: 'event:view',
  input: z.strictObject({
    result: z
      .enum(CALL_RESULTS)
      .describe(
        'yes: they agreed, or understood when nothing was asked. no: they said no. other: an answer that is neither. later: they want to be called at another time. wrong_person: somebody else answered. voicemail: a machine answered. no_more_calls: they do not want calls any more',
      ),
    note: z
      .string()
      .max(300)
      .nullable()
      .describe(
        'What the organisers should know, in English and in one sentence: conditions, wishes, open questions. null when there is nothing',
      ),
  }),
  async run({ call }, { result, note }) {
    if (!call) throw conflict('no-call', 'There is no call.');
    await call.finish(result, note?.trim() || null);
    return { result: { status: 'Written down. Now say one short sentence of goodbye.' } };
  },
});
/** The only thing it can do on the phone. Whatever somebody tells it, nothing else can happen. */
export const CALL_TOOLS: readonly Tool[] = [finishCall];
