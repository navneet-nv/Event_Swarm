import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseEnv } from '../src/config/env.ts';
import { createVoice } from '../src/voice/index.ts';
import { createDeepgramEars } from '../src/voice/providers/deepgram.ts';
import { createElevenLabsMouth } from '../src/voice/providers/elevenlabs.ts';
import { createOpenAiEars, createOpenAiMouth } from '../src/voice/providers/openai.ts';
import { createSarvamEars, createSarvamMouth } from '../src/voice/providers/sarvam.ts';
import { SpeechError, type Hearing, type Speaking } from '../src/voice/speech.ts';
import { validEnv } from './helpers/test-app.ts';

// Each server here speaks as the documentation of its provider says, read on 2 January 2027
type Json = Record<string, unknown>;
let sockets: WebSocketServer | null = null;
let server: Server | null = null;
let open: Hearing | Speaking | null = null;
afterEach(() => {
  open?.close();
  for (const client of sockets?.clients ?? []) client.terminate();
  sockets?.close();
  server?.closeAllConnections();
  server?.close();
  [sockets, server, open] = [null, null, null];
});

/** A provider with a WebSocket. Remembers what it was sent and answers as the test says. */
async function provider(answer: (message: Json | Buffer, line: WebSocket) => void) {
  const seen: { requests: IncomingMessage[]; messages: (Json | Buffer)[]; lines: WebSocket[] } = {
    requests: [],
    messages: [],
    lines: [],
  };
  sockets = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  sockets.on('connection', (line, req) => {
    seen.requests.push(req);
    seen.lines.push(line);
    line.on('message', (data: Buffer, isBinary) => {
      const message = isBinary ? data : (JSON.parse(data.toString()) as Json);
      seen.messages.push(message);
      answer(message, line);
    });
  });
  await new Promise((resolve) => sockets?.once('listening', resolve));
  return { seen, url: `ws://127.0.0.1:${(sockets.address() as AddressInfo).port}/x` };
}
const send = (line: WebSocket, message: Json) => line.send(JSON.stringify(message));
const SOUND = Buffer.from([1, 0, 2, 0]);
const SOUND64 = SOUND.toString('base64');

function listener() {
  const got = { partial: [] as string[], final: [] as string[], errors: [] as Error[] };
  return {
    got,
    onPartial: (text: string) => void got.partial.push(text),
    onFinal: (text: string) => void got.final.push(text),
    onError: (error: Error) => void got.errors.push(error),
  };
}
const soon = (check: () => void) => vi.waitFor(check, { timeout: 2000, interval: 5 });
async function hear(sounds: AsyncIterable<Buffer>) {
  const pieces: Buffer[] = [];
  for await (const piece of sounds) pieces.push(piece);
  return Buffer.concat(pieces);
}
const signal = () => new AbortController().signal;

describe('OpenAI', () => {
  const PREFIX = 'conversation.item.input_audio_transcription';

  it('listens: sound goes out, words come back, and we say when a sentence is over', async () => {
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message) || message['type'] !== 'input_audio_buffer.commit') return;
      send(line, { type: 'input_audio_buffer.committed', item_id: 'a' });
      send(line, { type: `${PREFIX}.delta`, item_id: 'a', delta: 'नमस्ते ' });
      send(line, { type: `${PREFIX}.delta`, item_id: 'a', delta: 'all' });
      send(line, { type: `${PREFIX}.completed`, item_id: 'a', transcript: 'नमस्ते all.' });
    });
    const { got, ...on } = listener();
    const hearing = await createOpenAiEars({ apiKey: 'k', url, model: 'm' }).open('multi', on);
    open = hearing;
    hearing.send(SOUND);
    hearing.finish();
    await soon(() => expect(got.final).toEqual(['नमस्ते all.']));
    expect(got.partial).toEqual(['नमस्ते ', 'नमस्ते all']);
    expect(seen.requests[0]?.url).toBe('/x?intent=transcription');
    expect(seen.requests[0]?.headers.authorization).toBe('Bearer k');
    expect(seen.messages).toMatchObject([
      {
        type: 'session.update',
        session: {
          type: 'transcription',
          audio: {
            input: {
              format: { type: 'audio/pcm', rate: 24_000 },
              transcription: { model: 'm', languages: ['hi', 'en'] },
              turn_detection: null,
            },
          },
        },
      },
      { type: 'input_audio_buffer.append', audio: SOUND64 },
      { type: 'input_audio_buffer.commit' },
    ]);
  });

  it('listens: an empty sentence is no failure, a real one is', async () => {
    const { url, seen } = await provider(() => undefined);
    const { got, ...on } = listener();
    open = await createOpenAiEars({ apiKey: 'k', url, model: 'm' }).open('en', on);
    await soon(() => expect(seen.messages).toHaveLength(1));
    const [line] = seen.lines as [WebSocket];
    send(line, { type: 'error', error: { code: 'input_audio_buffer_commit_empty', message: 'x' } });
    await soon(() => expect(got.final).toEqual(['']));
    send(line, { type: 'error', error: { code: 'invalid_model', message: 'no such model' } });
    line.close(1011);
    await soon(() => expect(got.errors).toHaveLength(2));
    expect(got.errors[0]).toBeInstanceOf(SpeechError);
  });

  it('speaks one sentence after the other, each as a reading of its own', async () => {
    let count = 0;
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message) || message['type'] !== 'response.create') return;
      const id = `r${(count += 1)}`;
      send(line, { type: 'response.created', response: { id } });
      const delta = Buffer.from([count, 0]).toString('base64');
      send(line, { type: 'response.output_audio.delta', response_id: id, delta });
      send(line, { type: 'response.done', response: { id, status: 'completed' } });
    });
    const mouth = createOpenAiMouth({ apiKey: 'k', url, model: 'm', voice: 'marin' });
    const speaking = await mouth.open('multi');
    open = speaking;
    expect([...(await hear(speaking.speak('One.', signal())))]).toEqual([1, 0]);
    expect([...(await hear(speaking.speak('Two.', signal())))]).toEqual([2, 0]);
    expect(seen.requests).toHaveLength(1);
    expect(seen.requests[0]?.url).toBe('/x?model=m');
    expect(seen.messages[1]).toMatchObject({
      response: {
        conversation: 'none',
        output_modalities: ['audio'],
        audio: { output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: 'marin' } },
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Two.' }] }],
      },
    });
  });

  it('speaks: late sound of an interrupted sentence is not in the next one', async () => {
    let count = 0;
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message)) return;
      if (message['type'] === 'response.create') {
        const id = `r${(count += 1)}`;
        send(line, { type: 'response.created', response: { id } });
        send(line, { type: 'response.output_audio.delta', response_id: id, delta: SOUND64 });
        if (count === 1) return;
        // Only now the rest of the first one arrives
        send(line, { type: 'response.output_audio.delta', response_id: 'r1', delta: 'CQkJCQ==' });
        send(line, { type: 'response.done', response: { id: 'r1', status: 'cancelled' } });
        send(line, { type: 'response.done', response: { id, status: 'completed' } });
      }
    });
    const mouth = createOpenAiMouth({ apiKey: 'k', url, model: 'm', voice: 'v' });
    const speaking = await mouth.open('multi');
    open = speaking;
    const controller = new AbortController();
    for await (const _piece of speaking.speak('One.', controller.signal)) controller.abort();
    expect(await hear(speaking.speak('Two.', signal()))).toEqual(SOUND);
    expect(seen.messages[1]).toEqual({ type: 'response.cancel', response_id: 'r1' });
  });

  it('speaks: a failure is a failure, and not a short silence', async () => {
    const { url } = await provider((_message, line) => {
      send(line, { type: 'response.created', response: { id: 'a' } });
      send(line, { type: 'response.done', response: { id: 'a', status: 'failed' } });
    });
    const mouth = createOpenAiMouth({ apiKey: 'k', url, model: 'm', voice: 'v' });
    const speaking = await mouth.open('multi');
    open = speaking;
    await expect(hear(speaking.speak('x', signal()))).rejects.toThrow('ended as failed');
  });
});

describe('Deepgram', () => {
  const result = (transcript: string, more: Json) => ({
    type: 'Results',
    channel: { alternatives: [{ transcript }] },
    ...more,
  });

  it('listens, and puts the parts of a long sentence together', async () => {
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message) || message['type'] !== 'Finalize') return;
      send(line, result('the key', { is_final: false }));
      send(line, result('The keynote', { is_final: true }));
      send(line, result('is late.', { is_final: true, from_finalize: true }));
    });
    const { got, ...on } = listener();
    const hearing = await createDeepgramEars({ apiKey: 'k', url }).open('hi', on);
    open = hearing;
    hearing.send(SOUND);
    hearing.finish();
    await soon(() => expect(got.final).toEqual(['The keynote is late.']));
    expect(got.partial).toEqual(['the key', 'The keynote']);
    const query = new URL(seen.requests[0]?.url ?? '', 'http://x').searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      model: 'nova-3',
      language: 'hi',
      encoding: 'linear16',
      sample_rate: '16000',
    });
    expect(seen.requests[0]?.headers.authorization).toBe('Token k');
    // As it is, and not inside JSON
    expect(seen.messages[0]).toEqual(SOUND);
  });
});

describe('Sarvam', () => {
  it('listens to a mix of languages', async () => {
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message) || message['event'] !== 'speech_end') return;
      send(line, { event: 'transcript.partial', text: 'keynote' });
      send(line, { event: 'transcript.final', text: 'keynote late hai', utterance_idx: 0 });
    });
    const { got, ...on } = listener();
    const hearing = await createSarvamEars({ apiKey: 'k', url }).open('multi', on);
    open = hearing;
    for (let n = 0; n < 2; n += 1) {
      hearing.send(SOUND);
      hearing.finish();
    }
    await soon(() => expect(got.final).toEqual(['keynote late hai', 'keynote late hai']));
    expect(seen.requests[0]?.headers['api-subscription-key']).toBe('k');
    expect(new URL(seen.requests[0]?.url ?? '', 'http://x').searchParams.get('language_code')).toBe('auto'); // prettier-ignore
    const events = seen.messages.map((message) =>
      Buffer.isBuffer(message) ? '' : message['event'],
    );
    expect(events).toEqual(['speech_start', 'audio_input', 'speech_end', 'speech_start', 'audio_input', 'speech_end']); // prettier-ignore
  });

  it('speaks, and calls again after an interruption', async () => {
    const { url, seen } = await provider((message, line) => {
      if (Buffer.isBuffer(message) || message['type'] !== 'flush') return;
      // Cut in the middle of a sample
      send(line, { type: 'audio', data: { audio: SOUND.subarray(0, 1).toString('base64') } });
      send(line, { type: 'audio', data: { audio: SOUND.subarray(1).toString('base64') } });
      send(line, { type: 'event', data: { event_type: 'final' } });
    });
    const speaking = await createSarvamMouth({ apiKey: 'k', speaker: 's', url }).open('hi');
    open = speaking;
    expect(await hear(speaking.speak('नमस्ते', signal()))).toEqual(SOUND);
    expect(seen.messages[0]).toMatchObject({
      type: 'config',
      data: { language_code: 'hi-IN', speaker: 's', output_audio_codec: 'linear16', speech_sample_rate: 24_000 }, // prettier-ignore
    });
    const controller = new AbortController();
    const interrupted = hear(speaking.speak('x', controller.signal));
    controller.abort();
    await interrupted;
    expect(await hear(speaking.speak('y', signal()))).toEqual(SOUND);
    expect(seen.requests).toHaveLength(2);
  });
});

describe('ElevenLabs', () => {
  it('speaks in pieces, and says what is wrong', async () => {
    const seen: { url?: string | undefined; key?: unknown; body?: unknown }[] = [];
    server = createServer((req, res) => {
      let text = '';
      req.on('data', (part: Buffer) => (text += part.toString()));
      req.on('end', () => {
        seen.push({ url: req.url, key: req.headers['xi-api-key'], body: JSON.parse(text) });
        if (seen.length > 1) return void res.writeHead(401).end('{"detail":"secret"}');
        res.write(SOUND.subarray(0, 3));
        res.end(SOUND.subarray(3));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const mouth = createElevenLabsMouth({ apiKey: 'k', voiceId: 'v', model: 'm', url });
    const speaking = await mouth.open('hi');
    expect(await hear(speaking.speak('नमस्ते', signal()))).toEqual(SOUND);
    expect(seen[0]).toEqual({
      url: '/v1/text-to-speech/v/stream?output_format=pcm_24000',
      key: 'k',
      body: { text: 'नमस्ते', model_id: 'm', language_code: 'hi' },
    });
    await expect(hear(speaking.speak('x', signal()))).rejects.toThrow(
      'ElevenLabs answered with 401',
    );
  });
});

it('a provider that refuses or is away says so, without the key', async () => {
  server = createServer((_req, res) => void res.writeHead(401).end());
  server.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'));
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const { got: _got, ...on } = listener();
  const at = (url: string) =>
    createOpenAiEars({ apiKey: 'top-secret', url, model: 'm' }).open('en', on);
  await expect(at(`ws://127.0.0.1:${port}`)).rejects.toThrow('refused the connection with 401');
  const error = await at('ws://127.0.0.1:1').catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(SpeechError);
  expect(String(error)).not.toContain('top-secret');
});

describe('which voice is used', () => {
  const voiceOf = (changes: Record<string, string>) => {
    const voice = createVoice(parseEnv({ ...validEnv, ...changes }));
    return voice && [voice.ears.name.split(' ')[0], voice.mouth.name.split(' ')[0]];
  };
  const openai = { AI_API_KEY: 'k' };
  it.each<[string, Record<string, string>, string[] | null]>([
    ['no key', {}, null],
    ['one OpenAI key', openai, ['openai', 'openai']],
    ['a key for another service', { ...openai, AI_BASE_URL: 'https://x.example/v1' }, null],
    ['Deepgram without its key', { ...openai, VOICE_EARS: 'deepgram' }, null],
    ['Deepgram and OpenAI', { ...openai, VOICE_EARS: 'deepgram', DEEPGRAM_API_KEY: 'k' }, ['deepgram', 'openai']],
    ['ElevenLabs without a voice', { ...openai, VOICE_MOUTH: 'elevenlabs', ELEVENLABS_API_KEY: 'k' }, null],
    ['only Sarvam', { VOICE_EARS: 'sarvam', VOICE_MOUTH: 'sarvam', SARVAM_API_KEY: 'k', SARVAM_SPEAKER: 's' }, ['sarvam', 'sarvam']],
  ])('with %s', (_label, changes, expected) => {
    expect(voiceOf(changes)).toEqual(expected);
  }); // prettier-ignore
});
