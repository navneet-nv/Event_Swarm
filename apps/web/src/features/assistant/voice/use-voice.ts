import {
  VoiceOutSchema,
  VoiceTicketSchema,
  type VoiceEnd,
  type VoiceIn,
  type VoiceLanguage,
  type VoiceOut,
} from '@elswarm/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiClient } from '@/lib/api-client-context';
import { startSound, type Sound } from './sound';

export type VoiceState = 'off' | 'connecting' | 'listening' | 'thinking' | 'speaking';
const ENDED: Record<VoiceEnd, string | null> = {
  user: null,
  agent: null,
  silence: 'The talk ended, because nobody said anything for a minute.',
  time: 'The talk ended after ten minutes. You can start a new one.',
  error: null,
  stopped: 'The server is being updated. Please start again in a minute.',
};
const LOST = 'The connection broke. Please start again.';

type Options = {
  orgId: string;
  eventId: string;
  conversationId: string | null;
  /** A question was understood. Its run has everything that follows. */
  onRun: (runId: string) => void;
};

/** One talk with the assistant over a WebSocket. */
export function useVoice({ orgId, eventId, conversationId, onRun }: Options) {
  const api = useApiClient();
  const [state, setState] = useState<VoiceState>('off');
  const [heard, setHeard] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** From the end of the question to the first sound, in milliseconds. */
  const [latency, setLatency] = useState<number | null>(null);
  const talk = useRef<{ socket: WebSocket | null; sound: Sound | null } | null>(null);

  const stop = useCallback(() => {
    const now = talk.current;
    talk.current = null;
    now?.sound?.stop();
    if (now?.socket) {
      if (now.socket.readyState === WebSocket.OPEN) {
        now.socket.send(JSON.stringify({ type: 'end' } satisfies VoiceIn));
      }
      now.socket.close();
    }
    setState('off');
    setHeard('');
  }, []);
  // Nobody should be listened to after they left the page
  useEffect(() => stop, [stop]);

  const start = async (language: VoiceLanguage) => {
    const mine: NonNullable<typeof talk.current> = { socket: null, sound: null };
    talk.current = mine;
    const isCurrent = () => talk.current === mine;
    setProblem(null);
    setLatency(null);
    setState('connecting');

    const send = (message: VoiceIn) => {
      if (mine.socket?.readyState === WebSocket.OPEN) mine.socket.send(JSON.stringify(message));
    };
    let isReady = false;
    const receive = (message: VoiceOut) => {
      switch (message.type) {
        case 'ready':
          isReady = true;
          return;
        case 'state':
          setState(message.state);
          return;
        case 'heard':
          setHeard(message.isFinal ? '' : message.text);
          return;
        case 'run':
          onRun(message.runId);
          return;
        case 'audio':
          mine.sound?.play(message.turn, message.data);
          return;
        case 'clear':
          mine.sound?.clear();
          return;
        case 'latency':
          setLatency(message.firstSound);
          return;
        case 'problem':
          setProblem(message.text);
          return;
        case 'end': {
          const text = ENDED[message.reason];
          if (text) setProblem(text);
          stop();
        }
      }
    };
    try {
      // First, because it has to follow the click and may ask the person for permission
      const sound = await startSound({
        onPiece: (data) => {
          if (isReady) send({ type: 'audio', data });
        },
        onPlayed: (turn, ms) => send({ type: 'played', turn, ms }),
      });
      if (!isCurrent()) return sound.stop();
      mine.sound = sound;
      const ticket = await api.request(`/orgs/${orgId}/events/${eventId}/voice`, {
        method: 'POST',
        body: { conversationId, language },
        schema: VoiceTicketSchema,
      });
      if (!isCurrent()) return;
      const socket = new WebSocket(api.socketAddress(ticket.path));
      mine.socket = socket;
      socket.onmessage = ({ data }: MessageEvent<string>) => {
        if (isCurrent()) receive(VoiceOutSchema.parse(JSON.parse(data)));
      };
      socket.onclose = () => {
        if (!isCurrent()) return;
        setProblem((text) => text ?? LOST);
        stop();
      };
    } catch (error) {
      if (!isCurrent()) return;
      setProblem(error instanceof Error ? error.message : LOST);
      stop();
    }
  };

  return {
    state,
    heard,
    problem,
    latency,
    start,
    stop,
    interrupt: () => {
      talk.current?.sound?.clear();
      const socket = talk.current?.socket;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'interrupt' } satisfies VoiceIn));
      }
    },
  };
}
