import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import encodeQR from 'qr';
import { expectNoAccessibilityProblems, makeEvent } from './helpers';

const [WIDTH, HEIGHT, SQUARE] = [640, 480, 8];

/** A film in which somebody holds a code in front of the camera. */
function film(text: string): string {
  const rows = encodeQR(text, 'raw', { border: 4 });
  const light = Buffer.alloc(WIDTH * HEIGHT, 235);
  const [left, top] = [WIDTH, HEIGHT].map((size) => Math.round((size - rows.length * SQUARE) / 2));
  for (const [y, row] of rows.entries()) {
    for (const [x, isDark] of row.entries()) {
      if (!isDark) continue;
      for (let line = 0; line < SQUARE; line += 1) {
        const at = ((top ?? 0) + y * SQUARE + line) * WIDTH + (left ?? 0) + x * SQUARE;
        light.fill(16, at, at + SQUARE);
      }
    }
  }
  const noColor = Buffer.alloc((WIDTH * HEIGHT) / 2, 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), light, noColor]);
  const head = Buffer.from(`YUV4MPEG2 W${WIDTH} H${HEIGHT} F10:1 Ip A1:1 C420jpeg\n`);
  const path = join(tmpdir(), 'elswarm-camera.y4m');
  writeFileSync(path, Buffer.concat([head, ...Array.from({ length: 10 }, () => frame)]));
  return path;
}

test('a phone without an account scans tickets, also without internet', async ({
  page,
  baseURL,
}, info) => {
  // Two browsers, a film and the patience of a phone that looks every few seconds
  test.slow();
  await makeEvent(page);
  await page.getByRole('link', { name: 'Tickets' }).click();
  await page.getByLabel('Name of the ticket').fill('Visitor');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  for (const name of ['Ben Thomas', 'Asha Verma']) {
    await page.getByLabel('Name of the guest').fill(name);
    await page.getByRole('button', { name: 'Give a ticket' }).click();
    await expect(page.getByRole('button', { name: `Copy link: ${name}` })).toBeVisible();
  }
  const list = page.waitForResponse((res) => res.url().includes('/registrations?'));
  await page.reload();
  const { data } = (await (await list).json()) as { data: { name: string; code: string }[] };
  const ben = data.find(({ name }) => name === 'Ben Thomas')?.code ?? '';

  await page.goto(page.url().replace('/tickets', '/check-in'));
  await expect(page.getByText('0 of 2 are here')).toBeVisible();
  await page.getByLabel('Where will the phone be?').fill('Main gate');
  const answer = page.waitForResponse(
    (res) => res.url().endsWith('/doors') && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Add a phone' }).click();
  const { key } = (await (await answer).json()) as { key: string };
  await expect(page.getByRole('img', { name: 'The link for Main gate' })).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('check-in.png'), fullPage: true });

  // Another browser, with a camera that sees the ticket
  const camera = await chromium.launch({
    ...(process.env['CI'] === undefined && { channel: 'msedge' }),
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${film(`${baseURL}/ticket/${ben}`)}`,
    ],
  });
  try {
    const phone = await camera.newContext({
      viewport: { width: 412, height: 839 },
      permissions: ['camera'],
      serviceWorkers: 'allow',
      ...(baseURL && { baseURL }),
    });
    const door = await phone.newPage();
    const problems: string[] = [];
    door.on('pageerror', (error) => problems.push(error.message));
    await door.goto(`/door#${key}`);
    await expect(door.getByText('0 of 2 are here. Connected.')).toBeVisible();
    await expect(door.getByText('This page also opens without internet.')).toBeVisible();
    await expectNoAccessibilityProblems(door);
    await door.getByRole('button', { name: 'Start scanning' }).click();
    const welcome = door.getByRole('alertdialog', { name: 'Welcome' });
    await expect(welcome).toContainText('Ben Thomas');
    await door.screenshot({ path: info.outputPath('welcome.png') });
    await expect(page.getByText('1 of 2 are here')).toBeVisible();

    // The internet goes, and the phone is started again
    await phone.setOffline(true);
    await door.reload();
    await expect(door.getByRole('heading', { name: 'Main gate' })).toBeVisible();
    await expect(door.getByText(/^1 of 2 are here\. No internet\./)).toBeVisible();
    await door.getByLabel('Name').fill('asha');
    await door.getByRole('button', { name: 'Let in: Asha Verma' }).click();
    await expect(door.getByRole('alertdialog', { name: 'Welcome' })).toContainText('Asha Verma');
    await expect(door.getByText(/2 of 2 are here\. No internet\. .* 1 scan waits here\./)).toBeVisible();
    await expect(page.getByText('1 of 2 are here')).toBeVisible();
    await door.getByRole('button', { name: 'Start scanning' }).click();
    const used = door.getByRole('alertdialog', { name: 'Used already' });
    await expect(used).toContainText('Ben Thomas');
    await expectNoAccessibilityProblems(door);
    await door.screenshot({ path: info.outputPath('used.png') });

    await phone.setOffline(false);
    await expect(page.getByText('2 of 2 are here')).toBeVisible();

    // A lost phone is locked out, and keeps nothing
    await page.getByRole('button', { name: 'Lock out: Main gate' }).click();
    await page.getByRole('button', { name: 'Lock it out' }).click();
    await expect(door.getByText(/may not let people in any more/)).toBeVisible();
    expect(await door.evaluate(() => localStorage.getItem('door'))).toBeNull();
    expect(problems).toEqual([]);
  } finally {
    await camera.close();
  }
}); // prettier-ignore
