import { EventEmitter, on } from 'node:events';
import type { RunDelta, RunEvent, RunStatus } from '@elswarm/shared';
import { AppError, conflict, notFound, tooMany, unavailable } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import type { OrgContext } from '../middleware/require-org.ts';
import type { NewRunEvent, RunDoc, StoredRunEvent } from '../modules/runs/run.models.ts';
import * as runs from '../modules/runs/run.repo.ts';
import type { RunScope } from '../modules/runs/run.repo.ts';
import { requireNotStopped } from '../modules/stop-switch/stop-switch.service.ts';
import { runAgent, type AgentStep } from './agent.ts';
import { loadSchedule, type AgentContext } from './context.ts';
import { ModelError, type Message, type Model } from './model.ts';
import { organizerPrompt, PROMPT_VERSION } from './prompt.ts';
import { ORGANIZER_TOOLS } from './tools.ts';

const MAX_RUN_MS = 90_000;
/** The stop switch has to end everything within 5 seconds, also while a model thinks. */
const CHECK_MS = 3000;
const REMEMBERED_RUNS = 8;
/** How often a run of another process is looked at. */
const LOOK_MS = 1000;
/** Longer than a run can take. Then its process is dead. */
const SILENT_MS = 2 * MAX_RUN_MS;

export const toEvent = ({ at, ...event }: StoredRunEvent) => ({ ...event, at: at.toISOString() });

type Question = { text: string; conversationId: string | null; channel: 'text' | 'voice' };
type Options = { model: Model | null; logger: Logger; dailyTokens: number };

export type Runner = {
  isConnected: boolean;
  /** Begins to answer and returns at once. */
  start(org: OrgContext, eventId: string, question: Question): Promise<RunDoc>;
  /** Answers step by step for a caller that wants each word, such as a voice session. */
  answer(
    org: OrgContext,
    eventId: string,
    question: Question,
    signal: AbortSignal,
  ): Promise<{ run: RunDoc; steps: AsyncGenerator<AgentStep> }>;
  /** What happened after number `after`, and then everything that happens until the end. */
  watch(
    scope: RunScope,
    runId: string,
    after: number,
    signal: AbortSignal,
  ): AsyncGenerator<RunEvent | RunDelta>;
  cancel(scope: RunScope, runId: string): Promise<void>;
  /** After an interruption: what the person heard of the answer. */
  setHeard(run: RunDoc, text: string): Promise<void>;
  /** Ends all runs of this process, for a shutdown. */
  close(): Promise<void>;
};

/** What a person is told when a run does not work out. Details are in the log. */
function problemOf(error: unknown): string {
  if (error instanceof AppError) return error.detail;
  if (error instanceof ModelError) {
    return 'The AI is not available at the moment. You can still do everything by hand.';
  }
  return 'Something went wrong on our side.';
}

export function createRunner({ model, logger, dailyTokens }: Options): Runner {
  const bus = new EventEmitter().setMaxListeners(0);
  const active = new Map<string, { controller: AbortController; done: Promise<void> }>();

  async function requireAllowed(organizationId: string): Promise<Model> {
    if (!model) {
      throw unavailable('No AI model is connected to this server. You can do everything by hand.');
    }
    await requireNotStopped(organizationId);
    if ((await runs.tokensToday(organizationId)) >= dailyTokens) {
      throw tooMany(
        'Your organisation has used its AI allowance for today. It starts again at midnight UTC.',
      );
    }
    return model;
  }

  /** What was said before, as words only. The facts may have changed since, so tools are asked again. */
  async function historyOf(scope: RunScope, run: RunDoc): Promise<Message[]> {
    const before = await runs.list(scope, run.conversationId.toString(), {
      limit: REMEMBERED_RUNS + 1,
    });
    return before
      .filter(({ _id, answer }) => !_id.equals(run._id) && answer)
      .toReversed()
      .flatMap(({ text, answer }): Message[] => [
        { role: 'user', content: text },
        { role: 'assistant', content: answer ?? '' },
      ]);
  }

  async function* perform(
    org: OrgContext,
    run: RunDoc,
    using: Model,
    caller: AbortSignal,
  ): AsyncGenerator<AgentStep> {
    const id = run._id.toString();
    const eventId = run.eventId.toString();
    const scope = { organizationId: org.id, eventId, by: org.userId };
    const controller = new AbortController();
    let settle = () => {};
    const done = new Promise<void>((resolve) => (settle = resolve));
    active.set(id, { controller, done });
    const signal = AbortSignal.any([caller, controller.signal, AbortSignal.timeout(MAX_RUN_MS)]);
    const watching = setInterval(() => {
      requireNotStopped(org.id).catch((error: unknown) => controller.abort(error));
    }, CHECK_MS);

    let n = 0;
    const save = async (event: NewRunEvent): Promise<void> => {
      const stored = { ...event, n: (n += 1), at: new Date() };
      if (!(await runs.addEvent(run, stored))) throw conflict('cancelled', 'This was cancelled.');
      bus.emit(id, toEvent(stored));
    };
    const finish = async (
      status: Exclude<RunStatus, 'running'>,
      problem: string | null,
      answer: string | null,
    ) => {
      const event = { type: 'finished', status, problem, n: (n += 1), at: new Date() } as const;
      if (await runs.finish(run, status, answer, event)) bus.emit(id, toEvent(event));
    };

    try {
      await save({ type: 'started' });
      const context: AgentContext = { org, eventId, agent: 'assistant' };
      const system = organizerPrompt(await loadSchedule(context), { channel: run.channel });
      const steps = runAgent({
        model: using,
        tools: ORGANIZER_TOOLS,
        context,
        system,
        history: await historyOf(scope, run),
        text: run.text,
        signal,
        check: () => requireNotStopped(org.id),
      });
      let answer: string | null = null;
      for await (const step of steps) {
        if (step.type === 'usage') await runs.addUsage(org.id, using.name, step);
        else if (step.type === 'delta') bus.emit(id, step);
        else await save(step);
        if (step.type === 'answer') answer = step.text;
        yield step;
      }
      await finish('done', null, answer);
    } catch (thrown) {
      // The reason that somebody gave for stopping says more than "aborted"
      const reason: unknown = signal.aborted ? signal.reason : thrown;
      const error = reason instanceof AppError ? reason : thrown;
      if (caller.aborted || (error instanceof AppError && error.code === 'cancelled')) {
        await finish('cancelled', null, null);
        return;
      }
      if (!(error instanceof AppError)) logger.error({ err: error, runId: id }, 'a run failed');
      await finish('failed', problemOf(error), null);
      throw error;
    } finally {
      clearInterval(watching);
      active.delete(id);
      settle();
    }
  }

  async function begin(org: OrgContext, eventId: string, question: Question) {
    const using = await requireAllowed(org.id);
    // A 404 now and not in the middle of an answer
    await loadSchedule({ org, eventId, agent: 'assistant' });
    const run = await runs.insert({
      organizationId: org.id,
      eventId,
      by: org.userId,
      ...question,
      promptVersion: PROMPT_VERSION,
      model: using.name,
    });
    return { run, using };
  }

  return {
    isConnected: model !== null,

    async start(org, eventId, question) {
      const { run, using } = await begin(org, eventId, question);
      const never = new AbortController().signal;
      void (async () => {
        try {
          for await (const _step of perform(org, run, using, never));
        } catch {
          // It is saved in the run and in the log already
        }
      })();
      return run;
    },

    async answer(org, eventId, question, signal) {
      const { run, using } = await begin(org, eventId, question);
      return { run, steps: perform(org, run, using, signal) };
    },

    async *watch(scope, runId, after, signal) {
      // Listening begins before reading, so that nothing falls in between
      const live = on(bus, runId, { signal }) as AsyncIterableIterator<[RunEvent | RunDelta]>;
      let last = after;
      const saved = async function* (): AsyncGenerator<RunEvent> {
        const run = await runs.find(scope, runId);
        if (!run) throw notFound();
        for (const event of run.events) {
          if (event.n <= last) continue;
          last = event.n;
          yield toEvent(event);
        }
        // A run that died left no last event
        if (run.status !== 'running') isOver = true;
      };
      let isOver = false;
      yield* saved();
      try {
        while (!isOver) {
          if (!active.has(runId)) {
            // Another process does it, or it has just ended
            await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
            signal.throwIfAborted();
            yield* saved();
            continue;
          }
          const next = await live.next();
          if (next.done) return;
          const [event] = next.value;
          if (event.type === 'delta') yield event;
          else if (event.n > last) {
            last = event.n;
            yield event;
            if (event.type === 'finished') return;
          }
        }
      } finally {
        await live.return?.();
      }
    },

    async cancel(scope, runId) {
      const run = await runs.find(scope, runId);
      if (!run) throw notFound();
      if (run.status !== 'running') return;
      const reason = conflict('cancelled', 'This was cancelled.');
      const here = active.get(runId);
      if (here) {
        here.controller.abort(reason);
        await here.done;
        return;
      }
      // Another process has it. It notices with its next event.
      const event = { type: 'finished', status: 'cancelled', problem: null } as const;
      await runs.finish(run, 'cancelled', null, {
        ...event,
        n: (run.events.at(-1)?.n ?? 0) + 1,
        at: new Date(),
      });
    },

    setHeard: (run, text) => runs.setHeard(run, text),

    async close() {
      const reason = unavailable('The server is being updated. Please ask again in a minute.');
      const all = [...active.values()];
      for (const { controller } of all) controller.abort(reason);
      await Promise.all(all.map(({ done }) => done));
    },
  };
}

/** For housekeeping: runs whose process died do not stay open for ever. */
export async function closeSilentRuns(organizationId: string): Promise<void> {
  for (const run of await runs.listSilent(organizationId, new Date(Date.now() - SILENT_MS))) {
    await runs.finish(run, 'failed', null, {
      type: 'finished',
      status: 'failed',
      problem: 'The server was restarted in the middle. Please ask again.',
      n: (run.events.at(-1)?.n ?? 0) + 1,
      at: new Date(),
    });
  }
}
