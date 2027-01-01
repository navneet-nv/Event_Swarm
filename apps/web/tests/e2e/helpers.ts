import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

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
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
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

/** An organisation, an event in 2035 and one session in Hall A, from nine to ten. */
export async function makeEvent(page: Page) {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill('Asia/Kolkata');
  await page.getByLabel('First day').fill('2035-03-01');
  await page.getByLabel('Last day').fill('2035-03-02');
  await page.getByRole('button', { name: 'Create event' }).click();
  await page.getByLabel('Room name').fill('Hall A');
  await page.getByRole('button', { name: 'Add room' }).click();
  await addSession(page, 'Opening keynote', '09:00', '10:00', 'Hall A');
  await expect(page.getByText('09:00–10:00')).toBeVisible();
}
