import { z } from 'zod';
import { fromMulaw, toMulaw } from '../voice/mulaw.ts';
import type { CallNews, DialResult, NewCall, PhoneService } from './phone.ts';

type Options = {
  accountSid: string;
  authToken: string;
  /** One of our numbers there, with + and the country code. */
  from: string;
  url?: string;
  timeoutMs?: number;
};

const CreatedSchema = z.looseObject({ sid: z.string() });
const ProblemSchema = z.looseObject({ code: z.number().optional() });

/** From twilio.com/docs/api/errors. Everything else about one number gets a general text. */
const REASONS: Record<number, string> = {
  21211: 'This is not a number that can be called.',
  21215: 'The phone service may not call this country.',
  21219: 'The phone service is on trial and may only call numbers that are verified there.',
};

function refusal(status: number, code: number | undefined): DialResult {
  if (status === 401 || status === 403) {
    return { kind: 'later', reason: 'The phone service does not accept our account.' };
  }
  if (status === 429 || status >= 500) return { kind: 'later', reason: 'The service is busy.' };
  const reason = REASONS[code ?? 0] ?? 'The phone service did not accept this number.';
  return { kind: 'refused', reason };
}

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

// The messages of a line: twilio.com/docs/voice/media-streams/websocket-messages
const FrameSchema = z.discriminatedUnion('event', [
  z.looseObject({ event: z.literal('connected') }),
  z.looseObject({ event: z.literal('start'), streamSid: z.string() }),
  z.looseObject({ event: z.literal('media'), media: z.looseObject({ payload: z.base64() }) }),
  z.looseObject({ event: z.literal('mark'), mark: z.looseObject({ name: z.string() }) }),
  z.looseObject({ event: z.literal('dtmf') }),
  z.looseObject({ event: z.literal('stop') }),
]);

const NewsSchema = z.looseObject({ CallStatus: z.string() });
const NEWS: Record<string, CallNews> = {
  busy: { status: 'no_answer', problem: 'The line was busy.' },
  'no-answer': { status: 'no_answer', problem: 'Nobody answered.' },
  canceled: { status: 'no_answer', problem: 'It was ended before anybody answered.' },
  failed: { status: 'failed', problem: 'The number could not be reached.' },
  // Only counts for a call that was never connected to us
  completed: { status: 'failed', problem: 'Somebody answered, but the line did not reach us.' },
};

/**
 * Connects the sound of a call to us. When our side closes the line there is nothing left to do, and Twilio
 * hangs up.
 */
export const connectTwiml = (lineUrl: string) =>
  `<Response><Connect><Stream url="${escapeXml(lineUrl)}"/></Connect></Response>`;
/** Says something with a voice of Twilio, for when ours cannot. */
export const sayTwiml = (text: string) => `<Response><Say>${escapeXml(text)}</Say></Response>`;

/** The sound of one call. Needs no account, so the number can belong to somebody else. */
export const openTwilioLine: PhoneService['openLine'] = (socket, { onOpen, onSound, onMark }) => {
  let streamSid = '';
  const send = (event: string, more: object = {}) => {
    if (socket.readyState !== socket.OPEN || !streamSid) return;
    socket.send(JSON.stringify({ event, streamSid, ...more }));
  };
  socket.on('message', (data: Buffer) => {
    let frame: unknown;
    try {
      frame = JSON.parse(data.toString());
    } catch {
      frame = null;
    }
    const parsed = FrameSchema.safeParse(frame);
    // They may add messages of new kinds, which are none of our business
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.event === 'start') {
      streamSid = message.streamSid;
      onOpen();
    }
    if (message.event === 'media') onSound(fromMulaw(Buffer.from(message.media.payload, 'base64')));
    if (message.event === 'mark') onMark(message.mark.name);
    if (message.event === 'stop') socket.close(1000);
  });
  return {
    play: (pcm) => send('media', { media: { payload: toMulaw(pcm).toString('base64') } }),
    mark: (name) => send('mark', { mark: { name } }),
    clear: () => send('clear'),
  };
};

/** Calls through Twilio. The sound comes over a WebSocket that Twilio opens to us. */
export function createTwilio(options: Options): PhoneService {
  const {
    accountSid,
    authToken,
    from,
    url = 'https://api.twilio.com',
    timeoutMs = 10_000,
  } = options;
  const calls = `${url}/2010-04-01/Accounts/${accountSid}/Calls`;
  const post = (address: string, fields: [name: string, value: string][]) =>
    fetch(address, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(timeoutMs),
    });

  return {
    name: 'Twilio',
    async dial({ to, lineUrl, statusUrl, ringSeconds, maxSeconds }: NewCall) {
      const response = await post(`${calls}.json`, [
        ['To', to],
        ['From', from],
        ['Twiml', connectTwiml(lineUrl)],
        ['Timeout', String(ringSeconds)],
        ['TimeLimit', String(maxSeconds)],
        ['StatusCallback', statusUrl],
        ['StatusCallbackEvent', 'completed'],
      ]);
      const body: unknown = await response.json().catch(() => null);
      const created = CreatedSchema.safeParse(body);
      if (response.ok && created.success) return { kind: 'started', providerId: created.data.sid };
      // It may ring now, so this must not count as "try again"
      if (response.ok) throw new Error('Twilio answered without an ID');
      const problem = ProblemSchema.safeParse(body);
      return refusal(response.status, problem.success ? problem.data.code : undefined);
    },
    async hangUp(providerId) {
      const response = await post(`${calls}/${providerId}.json`, [['Status', 'completed']]);
      if (!response.ok) throw new Error(`Twilio did not hang up (${response.status})`);
    },
    openLine: openTwilioLine,
    readNews(body) {
      const news = NewsSchema.safeParse(body);
      return news.success ? (NEWS[news.data.CallStatus] ?? null) : null;
    },
  };
}
