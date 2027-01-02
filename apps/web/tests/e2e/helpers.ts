import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const newEmail = () => `asha-${randomUUID()}@example.test`;

export async function signUp(page: Page, email = newEmail()) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Your organisations' })).toBeVisible();
}

export async function expectNoAccessibilityProblems(page: Page) {
  // A button that is halfway between two colours has a contrast that nobody ever sees
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // A dot that pulses for as long as somebody is listened to would never finish
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => null)),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ''}`)).toEqual([]);
}

export async function addSession(
  page: Page,
  title: string,
  from: string,
  to: string,
  room: string,
) {
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('From').fill(from);
  await page.getByLabel('To', { exact: true }).fill(to);
  await page.getByLabel('Room', { exact: true }).selectOption({ label: room });
  await page.getByRole('button', { name: 'Add session' }).click();
}

/** Through the menu, which is behind a button on a phone. */
export async function goTo(page: Page, name: string) {
  const menu = page.getByRole('navigation', { name: 'Menu' });
  const button = page.getByRole('button', { name: 'Menu' });
  await expect(menu.or(button).first()).toBeVisible();
  if (await button.isVisible()) await button.click();
  await menu.getByRole('link', { name, exact: true }).first().click();
}

/** Somebody with a phone number speaks in the keynote. Ends on the page of the event. */
export async function addSpeaker(
  page: Page,
  { name, email, phone }: { name: string; email?: string; phone?: string },
) {
  const event = page.url();
  await page.goto(event.replace(/events\/.*/, 'people'));
  await page.getByLabel('Name', { exact: true }).fill(name);
  if (email) await page.getByLabel('Email address').fill(email);
  if (phone) await page.getByLabel('Phone').fill(phone);
  await page.getByRole('button', { name: 'Add person' }).click();
  await expect(page.getByRole('button', { name: `Edit ${name}` })).toBeVisible();
  await page.goto(event);
  await page.getByRole('button', { name: 'Edit: Opening keynote' }).click();
  const form = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: 'Save session' }) });
  await form.getByLabel('Add a person').fill(name);
  await form.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await form.getByRole('button', { name: 'Save session' }).click();
  await expect(page.getByText(name)).toBeVisible();
}

/** What would have been sent to this address. No email leaves the computer in these tests. */
export async function inbox(request: APIRequestContext, address: string) {
  const res = await request.get(
    `http://127.0.0.1:4100/test/emails?to=${encodeURIComponent(address)}`,
  );
  return (await res.json()) as { subject: string; text: string }[];
}

/** A time zone in which it is noon now. Nobody is called at night, and tests run at any hour. */
export function zoneWhereItIsNoon(): string {
  const ahead = ((12 - new Date().getUTCHours() + 36) % 24) - 12;
  return ahead === 0 ? 'UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
}

/** An organisation, an event in 2035 and one session in Hall A, from nine to ten. */
export async function makeEvent(page: Page, timezone = 'Asia/Kolkata') {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill(timezone);
  await page.getByLabel('First day').fill('2035-03-01');
  await page.getByLabel('Last day').fill('2035-03-02');
  await page.getByRole('button', { name: 'Create event' }).click();
  await page.getByLabel('Room name').fill('Hall A');
  await page.getByRole('button', { name: 'Add room' }).click();
  await addSession(page, 'Opening keynote', '09:00', '10:00', 'Hall A');
  await expect(page.getByText('09:00–10:00')).toBeVisible();
}
