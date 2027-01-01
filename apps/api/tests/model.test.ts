import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ModelError,
  withFallback,
  type Model,
  type ModelPart,
  type ModelRequest,
} from '../src/agents/model.ts';
import { createOpenAiCompatible } from '../src/agents/providers/openai-compatible.ts';
import { scripted } from './helpers/fake-model.ts';

type Seen = { headers: IncomingHttpHeaders; body: Record<string, unknown>; url: string };
let server: Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

/** A provider whose answers the test writes byte by byte. */
async function provider(...answers: ((res: ServerResponse) => void)[]) {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (part: Buffer) => (text += part.toString()));
    req.on('end', () => {
      const body = JSON.parse(text) as Seen['body'];
      seen.push({ headers: req.headers, body, url: req.url ?? '' });
      answers[Math.min(seen.length, answers.length) - 1]?.(res);
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const model = createOpenAiCompatible({
    baseUrl: `http://127.0.0.1:${port}/v1/`,
    apiKey: 'secret',
    model: 'some-model',
    reasoningEffort: 'none',
    timeoutMs: 500,
  });
  return { seen, model };
}
const line = (chunk: object | string) =>
  `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`;
const delta = (content: object, finish: string | null = null) =>
  line({ choices: [{ index: 0, delta: content, finish_reason: finish }], usage: null });
const stream =
  (...pieces: string[]) =>
  (res: ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const piece of pieces) res.write(piece);
    res.end();
  };
const fail =
  (status: number, headers = {}) =>
  (res: ServerResponse) => {
    res.writeHead(status, headers).end('{"error":{"message":"secret"}}');
  };
const FINE = stream(delta({ content: 'Fine' }), delta({}, 'stop'), line('[DONE]'));

const request = (changes: Partial<ModelRequest> = {}): ModelRequest => ({
  messages: [{ role: 'user', content: 'Hi' }],
  tools: [],
  signal: new AbortController().signal,
  ...changes,
});
async function read(model: Model, changes?: Partial<ModelRequest>) {
  const parts: ModelPart[] = [];
  for await (const part of model.stream(request(changes))) parts.push(part);
  return parts;
}

describe('a model behind an OpenAI-compatible address', () => {
  it('is asked in the right way, and its words come as they arrive', async () => {
    // Broken in the middle of a letter and of a line, as networks do
    const text = Buffer.from(
      delta({ role: 'assistant', content: '' }) +
        delta({ content: 'नमस्ते' }) +
        delta({ content: ' Asha' }) +
        delta({}, 'stop') +
        line({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } }) +
        line('[DONE]'),
    );
    const { model, seen } = await provider((res) => {
      res.writeHead(200);
      for (let at = 0; at < text.length; at += 7) res.write(text.subarray(at, at + 7));
      res.end();
    });
    expect(await read(model, { tools: [{ name: 't', description: 'd', parameters: {} }] })).toEqual(
      [
        { type: 'text', text: 'नमस्ते' },
        { type: 'text', text: ' Asha' },
        { type: 'usage', input: 12, output: 3 },
      ],
    );
    expect(seen[0]).toMatchObject({
      url: '/v1/chat/completions',
      headers: { authorization: 'Bearer secret' },
      body: {
        model: 'some-model',
        stream: true,
        stream_options: { include_usage: true },
        reasoning_effort: 'none',
        messages: [{ role: 'user', content: 'Hi' }],
        tools: [{ type: 'function', function: { name: 't', description: 'd', parameters: {} } }],
      },
    });
  });

  it('puts the pieces of several tool calls together, and sends back what only it understands', async () => {
    const call = (index: number, rest: object) => delta({ tool_calls: [{ index, ...rest }] });
    const extra = { extra_content: { google: { thought_signature: 'abc' } } };
    const { model, seen } = await provider(
      stream(
        call(0, { id: 'a', type: 'function', function: { name: 'find', arguments: '' }, ...extra }),
        call(0, { function: { arguments: '{"text":' } }),
        call(1, { id: 'b', function: { name: 'free', arguments: '{}' } }),
        call(0, { function: { arguments: '"x"}' } }),
        delta({}, 'tool_calls'),
      ),
      FINE,
    );
    const calls = (await read(model)).flatMap((part) =>
      part.type === 'tool_call' ? part.call : [],
    );
    expect(calls).toMatchObject([
      { id: 'a', name: 'find', arguments: '{"text":"x"}' },
      { id: 'b', name: 'free', arguments: '{}' },
    ]);
    await read(model, {
      messages: [
        { role: 'assistant', content: '', toolCalls: calls },
        { role: 'tool', callId: 'a', content: '{}' },
      ],
    });
    expect(seen[1]?.body['messages']).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            ...extra,
            id: 'a',
            type: 'function',
            function: { name: 'find', arguments: '{"text":"x"}' },
          },
          { id: 'b', type: 'function', function: { name: 'free', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'a', content: '{}' },
    ]);
  });

  it('is asked again when it is busy, as soon as it wants that', async () => {
    const { model, seen } = await provider(fail(429, { 'retry-after-ms': '20' }), fail(503), FINE);
    expect(await read(model)).toEqual([{ type: 'text', text: 'Fine' }]);
    expect(seen).toHaveLength(3);
  });

  it.each([
    ['the key is wrong', [fail(401)], 1],
    ['it wants a long break', [fail(429, { 'retry-after': '60' })], 1],
    ['it says that this is no use', [fail(503, { 'x-should-retry': 'false' })], 1],
    ['it stays broken', [fail(500)], 3],
    ['it does not answer', [() => undefined], 3],
  ])('is given up when %s', async (_label, answers, times) => {
    const { model, seen } = await provider(...answers);
    const error = await read(model).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ModelError);
    // What a provider says can have our request in it
    expect(String(error)).not.toContain('secret');
    expect(seen).toHaveLength(times);
  });

  it.each([
    ['the line breaks', [delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'x', arguments: '{"a' } }] })]],
    ['it reports an error in the middle', [delta({ content: 'Hel' }), line({ error: { message: 'x' } })]],
    ['the answer is cut off', [delta({ content: 'Hel' }, 'length')]],
  ])('does not pass on half an answer when %s', async (_label, pieces) => {
    const { model } = await provider(stream(...pieces));
    await expect(read(model)).rejects.toThrow(ModelError);
  }); // prettier-ignore

  it('stops at once when nobody listens any more', async () => {
    const { model } = await provider((res) => {
      res.writeHead(200).write(delta({ content: 'Hel' }));
    });
    const controller = new AbortController();
    const reading = (async () => {
      for await (const _part of model.stream(request({ signal: controller.signal }))) {
        controller.abort();
      }
    })();
    await expect(reading).rejects.toThrow(/abort/i);
  });
});

describe('a second model', () => {
  it('answers when the first one does not', async () => {
    const note = vi.fn();
    const models = withFallback([scripted(new ModelError('down')), scripted('From B')], note);
    expect(await read(models)).toContainEqual({ type: 'text', text: 'From ' });
    expect(note).toHaveBeenCalledTimes(1);
  });

  it('does not finish a sentence that the first one began', async () => {
    const half: Model = {
      name: 'half',
      async *stream() {
        yield await Promise.resolve({ type: 'text', text: 'Hel' } as const);
        throw new ModelError('broke');
      },
    };
    const second = scripted('lo');
    await expect(read(withFallback([half, second], () => undefined))).rejects.toThrow('broke');
    expect(second.requests).toHaveLength(0);
  });

  it('is not asked when the person has left', async () => {
    const controller = new AbortController();
    const second = scripted('B');
    const reading = read(
      withFallback([scripted('think for ever'), second], () => undefined),
      {
        signal: controller.signal,
      },
    );
    controller.abort();
    await expect(reading).rejects.toThrow();
    expect(second.requests).toHaveLength(0);
  });
});
