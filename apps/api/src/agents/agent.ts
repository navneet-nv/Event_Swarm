import { can } from '@elswarm/shared';
import { z } from 'zod';
import { AppError, conflict } from '../lib/errors.ts';
import { correctionOf } from './amounts.ts';
import { createCitations } from './citations.ts';
import type { AgentContext } from './context.ts';
import { ModelError, type Message, type Model, type ToolCall, type ToolSpec } from './model.ts';
import type { Tool, ToolResult } from './tools.ts';

/** What an agent does, one thing after the other. */
export type AgentStep =
  | { type: 'delta'; text: string }
  | { type: 'tool.started'; tool: string; label: string }
  | { type: 'tool.finished'; tool: string; problem: string | null }
  | { type: 'proposal.created'; proposalId: string }
  | { type: 'usage'; input: number; output: number }
  | { type: 'sources'; titles: string[] }
  | { type: 'answer'; text: string };

const MAX_MODEL_CALLS = 8;
const MAX_PROPOSALS = 3;
const MAX_RESULT = 6000;

const specOf = ({ name, description, input }: Tool): ToolSpec => {
  const { $schema: _, ...parameters } = z.toJSONSchema(input, { io: 'input' });
  return { name, description, parameters };
};

type Options = {
  model: Model;
  tools: readonly Tool[];
  context: AgentContext;
  system: string;
  /** What was said before in this conversation. */
  history: Message[];
  text: string;
  signal: AbortSignal;
  /** Throws when nothing may go on, for example because of the stop switch. Asked before each step. */
  check: () => Promise<void>;
};

/** What goes back to the model when a tool refuses. It can correct itself with that. */
export function problemOf(error: unknown): string {
  if (error instanceof AppError) return error.detail;
  if (error instanceof z.ZodError) {
    return error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('. ');
  }
  throw error;
}

/**
 * One question, from the first word to the answer. The same for typing and for speaking. Everything it
 * may do is in `tools`, and only as far as the role of the person allows.
 */
export async function* runAgent(options: Options): AsyncGenerator<AgentStep> {
  const { model, context, system, history, text, signal, check } = options;
  const tools = options.tools.filter(({ allow }) => can(context.org.role, allow));
  const specs = tools.map(specOf);
  const messages: Message[] = [
    { role: 'system', content: system },
    ...history,
    { role: 'user', content: text },
  ];
  const said: string[] = [];
  const citations = createCitations();
  let proposals = 0;

  const use = async ({ name, arguments: input }: ToolCall): Promise<ToolResult> => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw conflict('no-such-tool', `There is no tool ${name}.`);
    if (tool.kind === 'propose' && proposals >= MAX_PROPOSALS) {
      throw conflict('enough', 'That is enough for one question. Say what you have prepared.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(input || '{}');
    } catch {
      throw conflict('not-json', 'These arguments are not valid JSON.');
    }
    return tool.run(context, parsed);
  };

  for (let calls = 0; calls < MAX_MODEL_CALLS; calls += 1) {
    await check();
    // Last: somebody may have cancelled during the check
    signal.throwIfAborted();
    let content = '';
    let shown = '';
    const toolCalls: ToolCall[] = [];
    // In the last round there are no tools, so that it ends with words
    const offered = calls < MAX_MODEL_CALLS - 1 ? specs : [];
    for await (const part of model.stream({ messages, tools: offered, signal })) {
      if (part.type === 'usage') yield part;
      if (part.type === 'tool_call') toolCalls.push(part.call);
      if (part.type === 'text') {
        // The model sees its marks again, people do not
        content += part.text;
        const clean = citations.push(part.text);
        shown += clean;
        if (clean) yield { type: 'delta', text: clean };
      }
    }
    const rest = citations.rest();
    shown += rest;
    if (rest.trim()) yield { type: 'delta', text: rest };
    if (shown.trim()) said.push(shown.trim());
    if (toolCalls.length === 0) {
      if (said.length === 0) throw new ModelError(`${model.name} gave an empty answer`);
      // A number that no article has is an invention of the model
      const titles = citations.cited().flatMap((number) => context.sources[number - 1] ?? []);
      if (titles.length > 0) yield { type: 'sources', titles: [...new Set(titles)] };
      if (!context.isPublic && !context.call) {
        const figures = context.figures ?? { paise: new Set<number>(), lines: [] };
        const before = [text, ...history.map(({ content: line }) => line)];
        const correction = correctionOf(said.join('\n'), figures, before);
        if (correction) {
          yield { type: 'delta', text: `\n${correction}` };
          said.push(correction);
        }
      }
      yield { type: 'answer', text: said.join('\n') };
      return;
    }
    messages.push({ role: 'assistant', content, toolCalls });
    for (const call of toolCalls) {
      await check();
      // Last: somebody may have cancelled during the check
      signal.throwIfAborted();
      const label = tools.find(({ name }) => name === call.name)?.label ?? 'Tries something';
      yield { type: 'tool.started', tool: call.name, label };
      let answer: unknown;
      let problem: string | null = null;
      try {
        const { result, proposalId } = await use(call);
        answer = result;
        if (proposalId) {
          proposals += 1;
          yield { type: 'proposal.created', proposalId };
        }
      } catch (error) {
        problem = problemOf(error);
        answer = { error: problem };
      }
      yield { type: 'tool.finished', tool: call.name, problem };
      const result = JSON.stringify(answer).slice(0, MAX_RESULT);
      messages.push({ role: 'tool', callId: call.id, content: result });
    }
  }
  throw new ModelError(`${model.name} did not come to an end`);
}
