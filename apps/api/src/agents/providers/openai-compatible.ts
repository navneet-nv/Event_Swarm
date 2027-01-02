import { readServerEvents } from '@elswarm/shared';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  ModelError,
  type Message,
  type Model,
  type ModelRequest,
  type ToolCall,
} from '../model.ts';

type Options = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** "none" is fastest. Leave it out for models that do not know it. */
  reasoningEffort?: string | undefined;
  maxTokens?: number;
  /** Until the first part of an answer. Later parts have the limit of the run. */
  timeoutMs?: number;
  retries?: number;
};

const CallPartSchema = z.looseObject({
  index: z.number().int().default(0),
  id: z.string().nullish(),
  type: z.string().nullish(),
  function: z
    .looseObject({ name: z.string().nullish(), arguments: z.string().nullish() })
    .nullish(),
});
const ChunkSchema = z.looseObject({
  choices: z
    .array(
      z.looseObject({
        delta: z
          .looseObject({
            content: z.string().nullish(),
            tool_calls: z.array(CallPartSchema).nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
  usage: z.looseObject({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
  error: z.looseObject({ message: z.string().nullish() }).nullish(),
});

function toWire(message: Message): Record<string, unknown> {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.callId, content: message.content };
  }
  if (message.role === 'user' && message.image) {
    return {
      role: 'user',
      content: [
        { type: 'text', text: message.content },
        { type: 'image_url', image_url: { url: message.image } },
      ],
    };
  }
  if (message.role !== 'assistant' || !message.toolCalls?.length) {
    return { role: message.role, content: message.content };
  }
  return {
    role: 'assistant',
    content: message.content || null,
    tool_calls: message.toolCalls.map(({ id, name, arguments: text, extra }) => ({
      ...extra,
      id,
      type: 'function',
      function: { name, arguments: text },
    })),
  };
}

const textOf = ({ body }: Response): AsyncIterable<string> =>
  (body as ReadableStream).pipeThrough(new TextDecoderStream());

/** How long to wait, from the two headers that providers use. */
function retryAfter(headers: Headers): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? Number.NaN);
  if (ms >= 0) return ms;
  const seconds = Number(headers.get('retry-after') ?? Number.NaN);
  return seconds >= 0 ? seconds * 1000 : undefined;
}

/**
 * Chat Completions with streaming and tools, which OpenAI, Gemini, xAI, OpenRouter, Groq and others
 * all offer. Which one it is, is only an address and a key.
 */
export function createOpenAiCompatible(options: Options): Model {
  const { baseUrl, apiKey, model, reasoningEffort } = options;
  const { maxTokens = 1000, timeoutMs = 20_000, retries = 2 } = options;

  async function open({ messages, tools, signal, mustUse }: ModelRequest): Promise<Response> {
    const body = {
      model,
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: maxTokens,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      messages: messages.map(toWire),
      ...(tools.length > 0 && {
        tools: tools.map((tool) => ({ type: 'function', function: tool })),
      }),
      ...(mustUse && { tool_choice: { type: 'function', function: { name: mustUse } } }),
    };
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, timer.signal]),
      });
    } catch (error) {
      signal.throwIfAborted();
      throw new ModelError(`${model} could not be reached`, { cause: error });
    } finally {
      clearTimeout(timeout);
    }
    if (response.ok && response.body) return response;
    // What the provider says can repeat our request, so only the status goes further
    await response.body?.cancel();
    const { status, headers } = response;
    const wait = retryAfter(headers);
    throw new ModelError(`${model} answered with ${status}`, {
      isFinal: (status < 500 && status !== 429) || headers.get('x-should-retry') === 'false',
      ...(wait !== undefined && { retryAfterMs: wait }),
    });
  }

  async function openWithRetries(request: ModelRequest): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await open(request);
      } catch (error) {
        const wait = error instanceof ModelError ? error : null;
        // Somebody waits for an answer: a long pause is worse than asking another model
        const ms = wait?.retryAfterMs ?? 300 * 3 ** attempt;
        if (!wait || wait.isFinal || attempt >= retries || ms > 3000) throw error;
        await sleep(ms, undefined, { signal: request.signal });
      }
    }
  }

  return {
    name: model,
    async *stream(request) {
      const response = await openWithRetries(request);
      const calls = new Map<number, ToolCall>();
      let isComplete = false;
      for await (const { data } of readServerEvents(textOf(response))) {
        if (data === '[DONE]') break;
        const chunk = ChunkSchema.safeParse(JSON.parse(data));
        if (!chunk.success) throw new ModelError(`${model} sent something unexpected`);
        const { choices, usage, error } = chunk.data;
        if (error) throw new ModelError(`${model} stopped in the middle`);
        if (usage) {
          yield { type: 'usage', input: usage.prompt_tokens, output: usage.completion_tokens };
        }
        const [choice] = choices;
        if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content };
        for (const part of choice?.delta?.tool_calls ?? []) {
          const { index, id, type: _type, function: fn, ...extra } = part;
          const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
          calls.set(index, {
            id: call.id || (id ?? ''),
            name: call.name || (fn?.name ?? ''),
            arguments: call.arguments + (fn?.arguments ?? ''),
            extra: { ...call.extra, ...extra },
          });
        }
        if (choice?.finish_reason) isComplete = true;
        if (choice?.finish_reason === 'length') {
          throw new ModelError(`${model} wrote more than it may`, { isFinal: true });
        }
      }
      // A line that broke looks like the end. Half a tool call must not be used.
      if (!isComplete) throw new ModelError(`${model} stopped in the middle`);
      for (const [index, call] of calls) {
        yield { type: 'tool_call', call: { ...call, id: call.id || `call_${index}` } };
      }
    },
  };
}
