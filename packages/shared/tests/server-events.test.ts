import { expect, it } from 'vitest';
import { readServerEvents } from '../src/index.ts';

async function* inPieces(text: string, size: number) {
  for (let at = 0; at < text.length; at += size)
    yield await Promise.resolve(text.slice(at, at + size));
}

it.each([1, 3, 1000])('reads events in pieces of %i letters', async (size) => {
  const text = [
    ': a signal\n\n',
    'id: 1\ndata: {"a":1}\n\n',
    'data: two\r\ndata: lines\r\n\r\n',
    'event: x\ndata:नमस्ते\n\n',
    'data: half',
  ].join('');
  const events = [];
  for await (const event of readServerEvents(inPieces(text, size))) events.push(event);
  expect(events).toEqual([{ id: '1', data: '{"a":1}' }, { data: 'two\nlines' }, { data: 'नमस्ते' }]);
});
