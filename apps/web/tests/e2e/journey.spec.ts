import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const newEmail = () => `asha-${randomUUID()}@example.test`;

async function signUp(page: Page, email = newEmail()) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Your organisations' })).toBeVisible();
}

async function expectNoAccessibilityProblems(page: Page) {
  // A button that is halfway between two colours has a contrast that nobody ever sees
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ''}`)).toEqual([]);
}

async function addSession(page: Page, title: string, from: string, to: string, room: string) {
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('From').fill(from);
  await page.getByLabel('To', { exact: true }).fill(to);
  await page.getByLabel('Room', { exact: true }).selectOption({ label: room });
  await page.getByRole('button', { name: 'Add session' }).click();
}

test('from a new account to a schedule without a double booking', async ({ page }, info) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await signUp(page);
  await expectNoAccessibilityProblems(page);

  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await expect(page.getByRole('heading', { name: 'Robotics Club' })).toBeVisible();

  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill('Asia/Kolkata');
  await page.getByLabel('First day').fill('2027-03-01');
  await page.getByLabel('Last day').fill('2027-03-02');
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByRole('heading', { name: 'Demo Fest' })).toBeVisible();

  await page.getByLabel('Room name').fill('Hall A');
  await page.getByLabel('Seats').fill('300');
  await page.getByRole('button', { name: 'Add room' }).click();
  await expect(page.getByText('300 seats')).toBeVisible();

  await addSession(page, 'Opening keynote', '09:00', '10:00', 'Hall A');
  const day = page.getByRole('region', { name: 'Monday 1 March' });
  await expect(day.getByText('Opening keynote')).toBeVisible();
  await expect(day.getByText('09:00–10:00')).toBeVisible();

  await addSession(page, 'Clash', '09:30', '10:30', 'Hall A');
  await expect(page.getByText('Hall A is taken at that time by “Opening keynote”.')).toBeVisible();
  await expect(day.getByText('Clash')).toHaveCount(0);

  await page.getByRole('button', { name: 'Cancel: Opening keynote' }).click();
  await expect(day.getByText('cancelled')).toBeVisible();
  await page.getByRole('button', { name: 'Add session' }).click();
  await expect(day.getByText('Clash')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('schedule.png'), fullPage: true });

  // It is really saved, and nothing is wider than the screen
  await page.reload();
  await expect(day.getByText('Clash')).toBeVisible();
  const overflow = await page.evaluate(() => document.body.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});

test('somebody else cannot open my event, and a signed-out visitor is sent to sign in', async ({
  page,
}) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Secret Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await expect(page.getByRole('heading', { name: 'Secret Club' })).toBeVisible();
  const address = page.url();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto(address);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill(newEmail());
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('you are not a member');
  await expect(page.getByText('Secret Club')).toHaveCount(0);
});

test('an invited person joins, nobody else can, and a removed one is out at once', async ({
  browser,
  page,
}, info) => {
  const ben = newEmail();
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByRole('link', { name: 'Members' }).click();
  await page.getByLabel('Email address').fill(ben);
  await page.getByLabel('Role', { exact: true }).selectOption('Organiser');
  await page.getByRole('button', { name: 'Create invitation' }).click();
  const link = (await page.getByText(/\/invite\//).textContent())?.trim() ?? '';
  await expect(page.getByRole('region', { name: 'Open invitations' })).toContainText(ben);
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('members.png'), fullPage: true });

  // Each person has a browser of their own. Opening the link signed out leads back to it.
  const openLink = async (email: string) => {
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto(link);
    await visitor.getByLabel('Email address').fill(email);
    await visitor.getByRole('button', { name: 'Sign in' }).click();
    return visitor;
  };
  const mallory = await openLink(newEmail());
  await expect(mallory.getByRole('alert')).toContainText('another email address');
  await expect(mallory.getByText('Robotics Club')).toHaveCount(0);

  const benPage = await openLink(ben);
  await expect(benPage.getByRole('heading', { name: 'Join Robotics Club' })).toBeVisible();
  await expectNoAccessibilityProblems(benPage);
  await benPage.getByRole('button', { name: 'Join' }).click();
  await expect(benPage.getByRole('heading', { name: 'Robotics Club' })).toBeVisible();
  await expect(benPage.getByRole('button', { name: 'Create event' })).toBeVisible();
  await expect(benPage.getByRole('link', { name: 'Members' })).toHaveCount(0);
  await benPage.goto(link);
  await expect(benPage.getByRole('alert')).toContainText('not valid any more');

  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: ben });
  await row.getByLabel(/^Role of/).selectOption('Viewer');
  await expect(row.getByLabel(/^Role of/)).toHaveValue('viewer');
  await benPage.goto('/app');
  await benPage.getByRole('link', { name: /Robotics Club/ }).click();
  await expect(benPage.getByText('No events yet.')).toBeVisible();
  await expect(benPage.getByRole('button', { name: 'Create event' })).toHaveCount(0);

  await row.getByRole('button', { name: /^Remove/ }).click();
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(row).toHaveCount(0);
  await benPage.reload();
  await expect(benPage.getByRole('alert')).toContainText('you are not a member');

  // The last owner cannot leave
  await page.getByRole('link', { name: 'Robotics Club' }).click();
  await page.getByRole('button', { name: 'Leave organisation' }).click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page.getByText(/always needs an owner/)).toBeVisible();
});
