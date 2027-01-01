import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityProblems, makeEvent } from './helpers';

const RATE = 48_000;
/** What the browser takes for the microphone: silence, a tone that counts as speech, and silence. */
function microphone(): string {
  const [quietMs, loudMs, restMs] = [2500, 1000, 30_000];
  const samples = Math.round(((quietMs + loudMs + restMs) / 1000) * RATE);
  const sound = Buffer.alloc(44 + samples * 2);
  sound.write('RIFF');
  sound.writeUInt32LE(36 + samples * 2, 4);
  sound.write('WAVEfmt ', 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(RATE, 24);
  sound.writeUInt32LE(RATE * 2, 28);
  sound.writeUInt16LE(2, 32);
  sound.writeUInt16LE(16, 34);
  sound.write('data', 36);
  sound.writeUInt32LE(samples * 2, 40);
  const from = (quietMs / 1000) * RATE;
  for (let at = from; at < from + (loudMs / 1000) * RATE; at += 1) {
    const value = Math.sin((at / RATE) * 2 * Math.PI * 300) * 12_000;
    sound.writeInt16LE(Math.round(value), 44 + at * 2);
  }
  const path = join(tmpdir(), 'elswarm-microphone.wav');
  writeFileSync(path, sound);
  return path;
}

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${microphone()}%noloop`,
    ],
  },
});

test('a talk: speak, be understood, see the change, and hear the answer', async ({
  page,
}, info) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await makeEvent(page);
  await page.getByRole('link', { name: 'Assistant' }).click();
  await page.getByRole('button', { name: 'Talk' }).click();
  const status = page.getByRole('region', { name: 'Talk to the assistant' }).getByRole('status');
  await expect(status).toHaveText('Listening. Just speak.');
  await expectNoAccessibilityProblems(page);

  await expect(page.getByText('The keynote is 30 minutes late').first()).toBeVisible();
  const card = page.getByRole('article', { name: 'Suggested change' });
  await expect(card.getByText(/09:30–10:30/)).toBeVisible();
  await expect(page.getByText(/Last answer after \d+\.\d seconds/)).toBeVisible();
  // It was played to the end, so it listens again
  await expect(status).toHaveText('Listening. Just speak.');
  await page.screenshot({ path: info.outputPath('voice.png'), fullPage: true });

  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card.getByText('Done', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End talk' }).click();
  await expect(page.getByRole('button', { name: 'Talk' })).toBeVisible();
  expect(problems).toEqual([]);
});
