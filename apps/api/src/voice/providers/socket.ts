import { WebSocket } from 'ws';
import { SpeechError } from '../speech.ts';

const CONNECT_MS = 8000;

type Handlers = {
  onMessage: (message: Record<string, unknown>) => void;
  onBinary?: (bytes: Buffer) => void;
  /** Only when it was not closed by us. */
  onLost: (error: Error) => void;
};
export type Line = {
  send(message: object | Buffer): void;
  close(): void;
};

/** An open WebSocket to a provider, or a SpeechError. */
export async function openLine(
  name: string,
  address: string,
  headers: Record<string, string>,
  { onMessage, onBinary, onLost }: Handlers,
): Promise<Line> {
  const socket = new WebSocket(address, { headers, handshakeTimeout: CONNECT_MS });
  let isClosing = false;
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    // The reason can have the address in it, and some providers put keys there
    socket.once('unexpected-response', (_req, res) => {
      reject(new SpeechError(`${name} refused the connection with ${res.statusCode ?? 'nothing'}`));
    });
    socket.once('error', () => reject(new SpeechError(`${name} could not be reached`)));
  });
  socket.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) onBinary?.(data);
    else onMessage(JSON.parse(data.toString()) as Record<string, unknown>);
  });
  socket.on('error', () => undefined); // "close" follows and says enough
  socket.on('close', (code) => {
    if (!isClosing) onLost(new SpeechError(`${name} closed the line with ${code}`));
  });
  return {
    send(message) {
      if (socket.readyState !== WebSocket.OPEN) return;
      socket.send(Buffer.isBuffer(message) ? message : JSON.stringify(message));
    },
    close() {
      isClosing = true;
      socket.close();
    },
  };
}
