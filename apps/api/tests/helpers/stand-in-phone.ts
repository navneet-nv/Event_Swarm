import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createTwilio } from '../../src/phone/twilio.ts';
import { durationMs } from '../../src/voice/pcm.ts';
import { fromMulaw, toMulaw } from '../../src/voice/mulaw.ts';
import { sound } from './fake-voice.ts';

export const ACCOUNT = { accountSid: 'AC0', authToken: 'secret', from: '+14155550123' };
const RATE = 8000;

/** Somebody with a phone, as the phone service shows it to us. */
export type Callee = {
  to: string;
  /** What we asked the service for. */
  asked: Record<string, string>;
  socket: WebSocket | null;
  /** What came out of the phone, in milliseconds, and how often the rest was thrown away. */
  heardMs: number;
  clears: number;
  isEnded: boolean;
  speak(ms: number): void;
  /** Tells us how it ended, as the service does. */
  report(status: string): Promise<number>;
  hangUp(): void;
};
type Behaviour = {
  /** What happens with a call. Without it, everybody answers. */
  onCall?: (callee: Callee) => 'answer' | 'ring' | 'break' | { status: number; code?: number };
  /** Plays as fast as it comes, or not at all. */
  plays?: boolean;
};

/**
 * Plays the part of Twilio, over real connections: takes the call, opens the line to us, and speaks the
 * protocol of their documentation.
 */
export async function startStandInPhone({ onCall = () => 'answer', plays = true }: Behaviour = {}) {
  const callees: Callee[] = [];
  const hungUp: string[] = [];
  const problems: string[] = [];

  function answer(callee: Callee, sid: string, twiml = callee.asked['Twiml'] ?? '') {
    const url = /<Stream url="([^"]+)"\/>/.exec(twiml)?.[1];
    if (!url) return void problems.push('there is no stream in the answer');
    const streamSid = `MZ${sid}`;
    const socket = new WebSocket(url.replaceAll('&amp;', '&'));
    callee.socket = socket;
    const send = (frame: object) => socket.send(JSON.stringify(frame));
    const marks: string[] = [];
    socket.on('error', (error) => problems.push(error.message));
    socket.on('open', () => {
      send({ event: 'connected', protocol: 'Call', version: '1.0.0' });
      const mediaFormat = { encoding: 'audio/x-mulaw', sampleRate: RATE, channels: 1 };
      send({
        event: 'start',
        sequenceNumber: '1',
        streamSid,
        start: { callSid: sid, mediaFormat },
      });
    });
    socket.on('message', (data: Buffer) => {
      const frame = JSON.parse(data.toString()) as {
        event: string;
        streamSid: string;
        media?: { payload: string };
        mark?: { name: string };
      };
      if (frame.streamSid !== streamSid) problems.push('a frame without the right streamSid');
      if (frame.event === 'media') {
        const bytes = Buffer.from(frame.media?.payload ?? '', 'base64');
        if (plays) callee.heardMs += durationMs(fromMulaw(bytes), RATE);
      }
      if (frame.event === 'mark') {
        if (plays) send({ event: 'mark', streamSid, mark: frame.mark });
        else marks.push(frame.mark?.name ?? '');
      }
      if (frame.event === 'clear') {
        callee.clears += 1;
        // As Twilio does it: marks of what was thrown away come back as well
        for (const name of marks.splice(0)) send({ event: 'mark', streamSid, mark: { name } });
      }
    });
    socket.on('close', () => {
      callee.isEnded = true;
      void callee.report('completed');
    });
  }

  function makeCallee(asked: Record<string, string>, id: string): Callee {
    const callee: Callee = {
      to: asked['To'] ?? '',
      asked,
      socket: null,
      heardMs: 0,
      clears: 0,
      isEnded: false,
      speak(ms) {
        // First the words and then silence, in pieces of 20 ms as on a real line
        for (const isLoud of [true, false]) {
          for (let at = 0; at < (isLoud ? ms : 800); at += 20) {
            const payload = toMulaw(sound(20, RATE, isLoud)).toString('base64');
            const media = { track: 'inbound', chunk: '1', timestamp: '5', payload };
            callee.socket?.send(JSON.stringify({ event: 'media', streamSid: `MZ${id}`, media }));
          }
        }
      },
      async report(status) {
        const body = new URLSearchParams({ CallSid: id, CallStatus: status });
        const response = await fetch(asked['StatusCallback'] ?? '', {
          method: 'POST',
          body,
        }).catch(() => null);
        return response?.status ?? 0;
      },
      hangUp: () => callee.socket?.close(),
    };
    return callee;
  }

  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (part: Buffer) => (text += part.toString()));
    req.on('end', () => {
      const reply = (status: number, body: object) =>
        res.writeHead(status).end(JSON.stringify(body));
      const login = `Basic ${Buffer.from(`${ACCOUNT.accountSid}:${ACCOUNT.authToken}`).toString('base64')}`;
      if (req.headers.authorization !== login) return void reply(401, { code: 20003 });
      const asked = Object.fromEntries(new URLSearchParams(text));
      const [, sid] = /Calls\/(CA\d+)\.json$/.exec(req.url ?? '') ?? [];
      if (sid) {
        if (asked['Status'] === 'completed') hungUp.push(sid);
        callees[Number(sid.slice(2))]?.hangUp();
        return void reply(200, { sid, status: 'completed' });
      }
      const id = `CA${callees.length}`;
      const callee = makeCallee(asked, id);
      callees.push(callee);
      const next = onCall(callee);
      if (next === 'break') return void req.socket.destroy();
      if (typeof next === 'object')
        return void reply(next.status, { code: next.code, message: 'x' });
      reply(201, { sid: id, status: 'queued' });
      if (next === 'answer') answer(callee, id);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    phone: createTwilio({ ...ACCOUNT, url, timeoutMs: 1000 }),
    callees,
    hungUp,
    problems,
    /** Somebody calls a number whose settings have this address. Returns what the service was told. */
    async callIn(address: string) {
      const body = new URLSearchParams({ From: '+919876543210', To: '+14155550123' });
      const response = await fetch(address, { method: 'POST', body });
      const twiml = await response.text();
      const caller = makeCallee({}, `CA${callees.length}`);
      callees.push(caller);
      if (twiml.includes('<Stream')) answer(caller, `CA${callees.length - 1}`, twiml);
      return { status: response.status, twiml, caller };
    },
    close() {
      for (const { socket } of callees) socket?.terminate();
      server.closeAllConnections();
      server.close();
    },
  };
}
