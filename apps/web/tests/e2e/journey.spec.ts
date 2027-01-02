import { expect, test } from '@playwright/test';
import {
  addSession,
  addSpeaker,
  expectNoAccessibilityProblems,
  goTo,
  inbox,
  makeEvent,
  newEmail,
  signUp,
  zoneWhereItIsNoon,
} from './helpers';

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

test('an event begins with a plan, says what is left to do, and is used again next year', async ({
  page,
}, info) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Hack 2035');
  await page.getByLabel('Time zone').fill('Asia/Kolkata');
  await page.getByLabel('First day').fill('2035-03-01');
  await page.getByLabel('Last day').fill('2035-03-02');
  await page.getByRole('radio', { name: /A hackathon/ }).check();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('new-event.png'), fullPage: true });
  await page.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Opening and rules')).toBeVisible();
  await expect(page.getByText('3 of 9 done')).toBeVisible();
  await expect(page.getByText('Publish 10 drafts')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('checklist.png'), fullPage: true });
  await page.getByRole('button', { name: 'Publish: Opening and rules' }).click();
  await expect(page.getByText('Publish 9 drafts')).toBeVisible();
  await page.getByRole('button', { name: 'Publish all 9 drafts' }).click();
  await page.getByRole('button', { name: 'Publish them' }).click();
  await expect(page.getByText('4 of 9 done')).toBeVisible();

  await page.getByText('Use it again for another event').click();
  await page.getByLabel('Name of the new event').fill('Hack 2036');
  await page.getByLabel('Its first day').fill('2036-02-28');
  await page.getByRole('button', { name: 'Make the new event' }).click();
  await expect(page.getByRole('heading', { name: 'Hack 2036' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Friday 29 February' })).toBeVisible();
  await expect(page.getByText('Publish 10 drafts')).toBeVisible();
});

test('a session is dragged to another time and room, and comes back with one click', async ({
  page,
}, info) => {
  await makeEvent(page);
  await page.getByLabel('Room name').fill('Hall B');
  await page.getByRole('button', { name: 'Add room' }).click();
  await expect(page.getByRole('button', { name: 'Delete Hall B' })).toBeVisible();
  await addSession(page, 'Robot workshop', '11:00', '12:00', 'Hall B');
  await expect(page.getByText('11:00–12:00')).toBeVisible();
  await page.getByRole('button', { name: 'Board' }).click();
  const keynote = page.getByRole('button', { name: /^Opening keynote \d/ });
  await expect(keynote).toHaveAccessibleName('Opening keynote 09:00–10:00 Hall A');

  // By its handle, which is all that a finger can hold
  const isPhone = (page.viewportSize()?.width ?? 0) < 700;
  const holdAt = async () => {
    await keynote.scrollIntoViewIfNeeded();
    const box = await keynote.boundingBox();
    if (!box) throw new Error('It is not on the page');
    return { x: box.x + (isPhone ? box.width - 12 : 30), y: box.y + 12, left: box.x };
  };
  const board = await page.getByRole('button', { name: /^Robot workshop \d/ }).boundingBox();
  const aside = (board?.x ?? 0) - (await holdAt()).left;
  const fingers = isPhone ? await page.context().newCDPSession(page) : null;
  const point = async (type: 'Start' | 'Move' | 'End', x = 0, y = 0) => {
    const touchPoints = type === 'End' ? [] : [{ x, y }];
    if (fingers)
      await fingers.send('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints });
    else if (type === 'Move') await page.mouse.move(x, y);
    else if (type === 'Start') await page.mouse.move(x, y).then(() => page.mouse.down());
    else await page.mouse.up();
  };
  const drag = async (by: { x: number; y: number }) => {
    const from = await holdAt();
    await point('Start', from.x, from.y);
    for (const part of [0.1, 0.3, 0.6, 1]) {
      await point('Move', from.x + by.x * part, from.y + by.y * part);
    }
  };
  // 18 pixels are a quarter of an hour. Two hours later it would be in the way of the workshop.
  await drag({ x: aside, y: 8 * 18 });
  await expect(page.getByText(/11:00–12:00, Hall B\. “Robot workshop” is there/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('board.png'), fullPage: true });
  await point('End');
  await expect(page.getByText(/Hall B is taken at that time by “Robot workshop”/)).toBeVisible();
  await expect(keynote).toHaveAccessibleName('Opening keynote 09:00–10:00 Hall A');

  await drag({ x: aside, y: 2 * 18 });
  await expect(page.getByText(/09:30–10:30, Hall B\. Nothing is in the way/)).toBeVisible();
  await point('End');
  await expect(page.getByText('Opening keynote: 09:30–10:30, Hall B')).toBeVisible();
  await page.reload();
  await expect(keynote).toHaveAccessibleName('Opening keynote 09:30–10:30 Hall B');
  await expectNoAccessibilityProblems(page);

  await keynote.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Opening keynote: 09:30–10:45, Hall A')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(keynote).toHaveAccessibleName('Opening keynote 09:30–10:30 Hall B');

  // Behind the workshop, which changes the order of the list. The next key still moves the same session.
  await keynote.focus();
  for (let step = 0; step < 12; step += 1) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Opening keynote: 12:30–13:30, Hall B')).toBeVisible();
  await expect(keynote).toBeFocused();
});

test('what does not fit gets a way, which is approved and then in the schedule', async ({
  page,
}, info) => {
  await makeEvent(page);
  await page.getByLabel('Room name').fill('Hall B');
  await page.getByRole('button', { name: 'Add room' }).click();
  await expect(page.getByRole('button', { name: 'Delete Hall B' })).toBeVisible();
  await addSession(page, 'Robot workshop', '10:00', '11:00', 'Hall A');
  await expect(page.getByText('10:00–11:00')).toBeVisible();

  // On the board, one step at a time until it is in the way of the workshop
  await page.getByRole('button', { name: 'Board' }).click();
  await page.getByRole('button', { name: /^Opening keynote \d/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Find a way' }).click();
  await page.getByRole('button', { name: 'Find ways' }).click();
  await expect(page.getByText('Fewest changes · Shortest delay')).toBeVisible();
  await expect(page.getByText('Everybody stays in their room')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('ways.png'), fullPage: true });
  await page
    .getByRole('button', { name: 'Prepare this one: Everybody stays in their room' })
    .click();
  await expect(page.getByText('“Opening keynote” should be at 09:30 in Hall A.')).toBeVisible();
  await page.getByRole('button', { name: /^Approve/ }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await goTo(page, 'Events');
  await page
    .getByRole('link', { name: /Demo Fest/ })
    .first()
    .click();
  await expect(page.getByText('09:30–10:30')).toBeVisible();
  await expect(page.getByText('10:30–11:30')).toBeVisible();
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
  await goTo(page, 'Members');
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
  await goTo(page, 'Robotics Club');
  await page.getByRole('button', { name: 'Leave organisation' }).click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page.getByText(/always needs an owner/)).toBeVisible();
});

test('everybody in a session is written to after an approval, and can leave with one click', async ({
  browser,
  page,
  request,
}, info) => {
  const maya = newEmail();
  await makeEvent(page);
  await addSpeaker(page, { name: 'Dr. Maya Patel', email: maya });

  await goTo(page, 'Messages');
  await page.getByLabel('Subject').fill('See you at {{event}}');
  await page.getByLabel('Text', { exact: true }).fill('Hello {{name}},\nwe are looking forward to you.');
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Look at it before it goes out' }).click();
  await expect(page.getByText('Hello Dr. Maya Patel,')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('message.png'), fullPage: true });
  expect(await inbox(request, maya)).toEqual([]);

  await page.getByRole('button', { name: 'Send to 1 person' }).click();
  await expect(page.getByText('Sent to 1 of 1')).toBeVisible();
  const [email] = await inbox(request, maya);
  expect(email?.subject).toBe('See you at Demo Fest');
  await page.getByRole('button', { name: /^Who got it/ }).click();
  await expect(page.getByRole('list', { name: /^Who got/ })).toContainText('Dr. Maya PatelSent');

  // The link in the email works for somebody who has no account
  const [link = ''] = /http\S+\/unsubscribe\/\S+/.exec(email?.text ?? '') ?? [];
  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto(link);
  await expectNoAccessibilityProblems(visitor);
  await visitor.getByRole('button', { name: 'Stop the emails' }).click();
  await expect(visitor.getByText('You will not get any more emails')).toBeVisible();
  await other.close();

  await page.getByRole('button', { name: 'Write another one' }).click();
  await page.getByLabel('Subject').fill('One more thing');
  await page.getByLabel('Text', { exact: true }).fill('Hello again');
  await page.getByRole('button', { name: 'Look at it before it goes out' }).click();
  await expect(page.getByText('None of these people can be reached by email.')).toBeVisible();
  expect(await inbox(request, maya)).toHaveLength(1);
}); // prettier-ignore

test('a speaker is called after an approval, and the answer is there to read', async ({
  page,
}, info) => {
  await makeEvent(page, zoneWhereItIsNoon());
  await addSpeaker(page, { name: 'Maya Patel', phone: '+91 98765 43210' });
  await goTo(page, 'Calls');
  await page.getByLabel('09:00 Opening keynote (1)').check();
  await page.getByLabel('What should they know?').fill('The keynote begins at half past nine.');
  await page.getByLabel(/^What should they answer/).fill('Can you be there?');
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Look at it before anybody is called' }).click();
  await expect(page.getByText(/^Hello Maya Patel! This is an AI assistant/)).toBeVisible();
  await expect(page.getByText('Maya Patel (+91 … 3210)')).toBeVisible();
  await page.getByRole('button', { name: 'Call 1 person' }).click();

  await expect(page.getByText(/Talked to 1 of 1, 1 yes$/)).toBeVisible();
  await expect(page.getByText('Comes at half past nine.')).toBeVisible();
  await page.getByRole('button', { name: 'What was said: Maya Patel' }).click();
  const talk = page.getByRole('list', { name: 'The call with Maya Patel' });
  await expect(talk.getByText('Yes, I can come')).toBeVisible();
  await expect(talk.getByText('Thank you, goodbye!')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('calls.png'), fullPage: true });
});

test('a speaker is never in two places, and the schedule can go back in time', async ({
  page,
}, info) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill('Asia/Kolkata');
  await page.getByLabel('First day').fill('2027-03-01');
  await page.getByLabel('Last day').fill('2027-03-02');
  await page.getByRole('button', { name: 'Create event' }).click();
  for (const room of ['Hall A', 'Room B']) {
    await page.getByLabel('Room name').fill(room);
    await page.getByRole('button', { name: 'Add room' }).click();
    await expect(page.getByRole('button', { name: `Delete ${room}` })).toBeVisible();
  }
  const day = page.getByRole('region', { name: 'Monday 1 March' });

  // A new person is made on the spot, with the keyboard only
  await page.getByLabel('Add a person').fill('Maya Patel');
  await page.getByRole('button', { name: 'Add “Maya Patel” as a new person' }).press('Enter');
  await expect(page.getByLabel('What Maya Patel does')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await addSession(page, 'Opening keynote', '09:00', '10:00', 'Hall A');
  await expect(day.getByText('Maya Patel')).toBeVisible();

  // The second time she is found, and busy
  await page.getByLabel('Add a person').fill('maya');
  await page.getByRole('button', { name: /^Maya Patel/ }).click();
  await page.getByLabel('For whom').fill('All teams');
  await addSession(page, 'Workshop', '09:30', '10:30', 'Room B');
  await expect(page.getByText('Maya Patel is in “Opening keynote” at that time.')).toBeVisible();
  await page.getByLabel('From').fill('11:00');
  await page.getByLabel('To', { exact: true }).fill('12:00');
  await page.getByRole('button', { name: 'Add session' }).click();
  await expect(day.getByText('Room B · for All teams')).toBeVisible();

  await page.getByRole('button', { name: 'Edit: Workshop' }).click();
  const form = day
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: 'Save session' }) });
  await form.getByLabel('Title').fill('Git workshop');
  await form.getByLabel('From').fill('14:00');
  await form.getByLabel('To', { exact: true }).fill('15:00');
  await form.getByRole('button', { name: 'Save session' }).click();
  await expect(day.getByText('14:00–15:00')).toBeVisible();
  await page.getByRole('button', { name: 'Delete: Opening keynote' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(day.getByText('Opening keynote')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('speakers.png'), fullPage: true });

  await goTo(page, 'History');
  await expect(page.getByText('“Git workshop” renamed from “Workshop”, moved')).toBeVisible();
  await page.getByRole('button', { name: 'Compare with now: version 2' }).click();
  await expect(page.getByText(/^Now: Not there/)).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('history.png'), fullPage: true });
  await page.getByRole('button', { name: 'Go back to version 2' }).click();
  await page.getByRole('button', { name: 'Go back to it' }).click();
  await expect(page.getByRole('heading', { name: 'Version 5: back to version 2' })).toBeVisible();
  await goTo(page, 'Demo Fest');
  await expect(day.getByText('Opening keynote')).toBeVisible();
  await expect(day.getByText('11:00–12:00')).toBeVisible();

  await goTo(page, 'Robotics Club');
  await goTo(page, 'People');
  await page.getByLabel('Search by name or address').fill('patel');
  await page.getByRole('button', { name: 'Edit Maya Patel' }).click();
  const row = page.getByRole('listitem');
  await row.getByLabel('Email address').fill('maya@example.test');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByText('maya@example.test')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Delete Maya Patel' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(
    page.getByText('Maya Patel is in 2 sessions. Take them out of it first.'),
  ).toBeVisible();
});

test('everything can be stopped with one button', async ({ page }) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await goTo(page, 'Actions');
  await expect(page.getByText('Nothing has failed.')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Stop all actions' }).click();
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Stop everything' }).click();
  await expect(page.getByText('Actions of this organisation are stopped.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Actions of this organisation are stopped.')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Allow actions again' }).click();
  await expect(page.getByRole('button', { name: 'Stop all actions' })).toBeVisible();
});

test('a guest list becomes people, and can be taken back', async ({ page }) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await goTo(page, 'People');
  await page.getByRole('link', { name: 'Import' }).click();
  await expectNoAccessibilityProblems(page);

  const choose = (name: string, content: string) =>
    page.getByLabel('CSV or Excel file').setInputFiles({
      name,
      mimeType: 'text/csv',
      buffer: Buffer.from(content),
    });
  await choose('guests.csv', 'MZ this is a program');
  await expect(page.getByText('This is not a CSV file, but a program.')).toBeVisible();

  const guests = ['Who,E-mail', '"Verma, आशा",asha@example.test', 'Ben,ben@example', 'Carol,'];
  await choose('guests.csv', guests.join('\n'));
  await expect(page.getByRole('heading', { name: 'Which column is which?' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).selectOption({ label: 'Who' });
  await expectNoAccessibilityProblems(page);
  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByRole('button', { name: 'Broken: 1' })).toBeVisible();
  await expect(page.getByRole('row', { name: /ben@example/ })).toBeVisible();
  await expectNoAccessibilityProblems(page);

  await page.getByRole('button', { name: 'Import 2 people' }).click();
  await expect(page.getByText('Done. 2 people added.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to people' }).click();
  await expect(page.getByText('Verma, आशा')).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByText('The import was taken back.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to people' }).click();
  await expect(page.getByText('Nobody yet.')).toBeVisible();
});

test('a late keynote: say it, see the change, approve it, and find it in the schedule', async ({
  page,
}, info) => {
  await makeEvent(page);
  await goTo(page, 'Assistant');
  await expectNoAccessibilityProblems(page);

  await page.getByLabel('Message').fill('The keynote is 30 minutes late');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByRole('article', { name: 'Suggested change' });
  await expect(card.getByText(/09:00–10:00/)).toBeVisible();
  await expect(card.getByText(/09:30–10:30/)).toBeVisible();
  await expect(page.getByText('I prepared the change.')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('assistant.png'), fullPage: true });

  // It is still there after a reload, and nothing has happened yet
  await page.reload();
  await expect(card.getByText('Waiting for you')).toBeVisible();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card.getByText('Done', { exact: true })).toBeVisible();
  await goTo(page, 'Demo Fest');
  await expect(page.getByText('09:30–10:30')).toBeVisible();
});

test('another AI app reads the event with a key, until the key is taken back', async ({
  page,
  request,
}) => {
  await makeEvent(page);
  await goTo(page, 'Assistant');
  await page.getByRole('link', { name: 'connect another AI app' }).click();
  await page.getByLabel('Which app is the key for?').fill('Desk helper');
  await page.getByRole('button', { name: 'Make a key' }).click();
  const key = await page.getByLabel('Access key', { exact: true }).inputValue();
  const address = await page.getByLabel('Address of the MCP server', { exact: true }).inputValue();
  await expectNoAccessibilityProblems(page);

  const ask = () =>
    request.post(address, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json, text/event-stream',
      },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'find_sessions',
          arguments: { text: 'keynote', day: null, room: null, person: null },
        },
      },
    });
  const answer = await ask();
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toContain('Opening keynote');

  await page.getByRole('button', { name: 'Take back: Desk helper' }).click();
  await page.getByRole('button', { name: 'Take it back' }).click();
  await expect(page.getByText('No app is connected.')).toBeVisible();
  expect((await ask()).status()).toBe(401);
});

test('a visitor registers, confirms, and has a ticket; the next one waits for a place', async ({
  browser,
  page,
  request,
}, info) => {
  await makeEvent(page);
  await page.getByRole('button', { name: 'Publish event' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const publicPage = page.getByRole('link', { name: 'Open the public page' });
  const address = (await publicPage.getAttribute('href')) ?? '';
  await goTo(page, 'Tickets');
  await page.getByLabel('Name of the ticket').fill('Visitor');
  await page.getByLabel('Places').fill('1');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  await expect(page.getByText('0 of 1 given out')).toBeVisible();
  await page.getByRole('button', { name: 'Add a question' }).click();
  await page.getByLabel('Question 1', { exact: true }).fill('What do you eat?');
  await page.getByLabel('It has to be answered').check();
  await page.getByRole('button', { name: 'Save questions' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await expectNoAccessibilityProblems(page);

  const other = await browser.newContext();
  const visitor = await other.newPage();
  const register = async (name: string, button: string) => {
    const email = newEmail();
    await visitor.goto(address);
    await visitor.getByRole('button', { name: 'Register' }).click();
    await visitor.getByLabel('Your name').fill(name);
    await visitor.getByLabel('Your email address').fill(email);
    await visitor.getByLabel('What do you eat?').fill('Everything');
    await visitor.getByRole('button', { name: button }).click();
    return email;
  };
  const linkTo = async (email: string) => {
    await expect.poll(async () => (await inbox(request, email)).length).toBeGreaterThan(0);
    const [message] = await inbox(request, email);
    return /http\S+\/ticket\/\S+/.exec(message?.text ?? '')?.[0] ?? '';
  };
  const ben = await register('Ben Thomas', 'Get my ticket');
  await expect(visitor.getByText('Look into your inbox')).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await visitor.goto(await linkTo(ben));
  await expectNoAccessibilityProblems(visitor);
  await visitor.getByRole('button', { name: 'Yes, I confirm my place' }).click();
  await expect(visitor.getByRole('img', { name: /Ben Thomas/ })).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('ticket.png'), fullPage: true });

  await register('Carl', 'Wait for a place');
  await expect(visitor.getByText('You are on the waiting list.')).toBeVisible();
  await other.close();

  await page.reload();
  await expect(page.getByText('1 of 1 given out, 1 waiting')).toBeVisible();
  const list = page.getByRole('list', { name: 'Registrations' });
  await expect(list.getByText('Everything')).toHaveCount(2);
  await expect(list.getByText('Has a ticket')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('tickets.png'), fullPage: true });

  // Everybody with a ticket can be written to
  await page.goto(page.url().replace('/tickets', '/messages'));
  await page.getByLabel('Everybody with a ticket').check();
  await expect(page.getByText('1 person')).toBeVisible();
});

test('a visitor pays for a ticket, and gets the money back after an approval', async ({
  browser,
  page,
}, info) => {
  await makeEvent(page);
  await page.getByRole('button', { name: 'Publish event' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const publicPage = page.getByRole('link', { name: 'Open the public page' });
  const address = (await publicPage.getAttribute('href')) ?? '';
  await goTo(page, 'Tickets');
  await page.getByLabel('Name of the ticket').fill('Visitor');
  await page.getByLabel('Price in ₹').fill('299');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  await expect(page.getByText('₹299, 0 given out, no limit')).toBeVisible();

  const other = await browser.newContext();
  const visitor = await other.newPage();
  // A stand-in for the form of the payment service. Everything behind it is real, except for the money.
  await visitor.route('https://checkout.razorpay.com/v1/checkout.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.Razorpay = class {
        constructor(options) { this.options = options; }
        open() {
          const button = document.createElement('button');
          button.textContent = 'Stand-in: pay ' + this.options.amount;
          button.onclick = async () => {
            await fetch('http://localhost:4100/test/pay?order=' + this.options.order_id, { method: 'POST' });
            button.remove();
            this.options.handler({});
          };
          document.body.append(button);
        }
      };`,
    }),
  );
  await visitor.goto(address);
  await visitor.getByRole('button', { name: 'Register' }).click();
  await visitor.getByLabel('Your name').fill('Ben Thomas');
  await visitor.getByLabel('Your email address').fill(newEmail());
  await visitor.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(visitor.getByText(/^Your place is held until/)).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('pay.png'), fullPage: true });
  await visitor.getByRole('button', { name: 'Pay ₹299' }).click();
  await visitor.getByRole('button', { name: 'Stand-in: pay 29900' }).click();
  await expect(visitor.getByRole('img', { name: /Ben Thomas/ })).toBeVisible();

  await page.reload();
  await expect(page.getByText(/₹299 paid/)).toBeVisible();
  await page.getByRole('button', { name: 'Give money back: Ben Thomas' }).click();
  await page.getByLabel('Why').fill('They are ill');
  await page.getByRole('button', { name: 'Look at it first' }).click();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('refund.png'), fullPage: true });
  await page.getByRole('button', { name: 'Give back ₹299' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/₹299 paid · ₹299 given back/)).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText(/It is not valid any more/)).toBeVisible();
  await other.close();
});

test('on the day of the event, a report shows up on the board and somebody takes it', async ({
  page,
}, info) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill('UTC');
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel('First day').fill(today);
  await page.getByLabel('Last day').fill(today);
  await page.getByRole('button', { name: 'Create event' }).click();
  await goTo(page, 'Live');
  await expect(page.getByText('Nothing that we can see.')).toBeVisible();
  await page.getByLabel('What is wrong?').fill('No light');
  await page.getByLabel(/^Where/).fill('Hall A');
  await page.getByLabel('Somebody has to come at once').check();
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  const problems = page.getByRole('list', { name: 'Problems' });
  await expect(problems.getByText('No light (Hall A)')).toBeVisible();
  await problems.getByRole('button', { name: /^I look after it/ }).click();
  await expect(problems.getByText(/looks after it\.$/)).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('live.png'), fullPage: true });
  await page.getByRole('button', { name: 'Done: No light' }).click();
  await expect(page.getByText('Nothing that we can see.')).toBeVisible();
  await expect(page.getByText(/Done by asha/)).toBeVisible();
});

test('a receipt is read from a photo, approved with a reason, and a sponsor sees only their own page', async ({
  browser,
  page,
}, info) => {
  await makeEvent(page);
  await goTo(page, 'Budget');
  await page.getByLabel('Part of the budget').fill('Food');
  await page.getByLabel('Planned, in ₹').fill('10,000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('₹10,000 left of ₹10,000')).toBeVisible();

  // The smallest picture that there is. What is on it, the stand-in for the model makes up.
  const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await page.getByLabel(/^Photo of the receipt/).setInputFiles({
    name: 'bill.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pixel, 'base64'),
  });
  await expect(page.getByText(/An AI has filled in the form/)).toBeVisible();
  await expect(page.getByLabel('Amount in ₹')).toHaveValue('12450');
  await expect(page.getByText('Nothing was asked for yet.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Part of the budget' }).selectOption({ label: 'Food' });
  await expect(page.getByText(/Finance has to write down a reason/)).toBeVisible();
  await page.getByRole('button', { name: 'Ask for it' }).click();
  await expect(page.getByLabel(/^Photo of the receipt/)).toHaveValue('');
  const approve = page.getByRole('button', { name: 'Approve: Lunch boxes' });
  await expect(approve).toBeDisabled();
  await page.getByLabel(/^Why is it right/).fill('Fifty more people have registered');
  await approve.click();
  await expect(page.getByText('⚠ ₹2,450 more than planned')).toBeVisible();
  await page.getByRole('button', { name: 'Mark as paid: Lunch boxes' }).click();
  await expect(page.getByText('₹12,450 paid · ₹0 approved')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('budget.png'), fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the receipt: Lunch boxes' }).click();
  expect((await download).suggestedFilename()).toBe('bill.png');

  await goTo(page, 'Sponsors');
  for (const name of ['ACME', 'Bolt']) {
    await page.getByLabel('Add a sponsor').fill(name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
  const acme = page.getByRole('listitem').filter({ has: page.getByText('ACME', { exact: true }) });
  await acme.getByText('ACME', { exact: true }).click();
  await acme.getByLabel('Where we are').selectOption({ label: 'Agreed' });
  await acme.getByLabel('Amount in ₹').fill('50000');
  await acme.getByRole('button', { name: 'Add a promise' }).click();
  await acme.getByLabel('Promise 1', { exact: true }).fill('Logo on the stage');
  await acme.getByLabel('Done').check();
  await acme.getByLabel('Photo for promise 1').setInputFiles({
    name: 'stage.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pixel, 'base64'),
  });
  await expect(acme.getByText('There is a photo.')).toBeVisible();
  await acme.getByRole('button', { name: 'Save' }).click();
  await expect(acme.getByText('₹50,000 · 1 of 1 promises kept')).toBeVisible();
  await acme.getByRole('button', { name: 'Make the page' }).click();
  const address = await acme
    .getByRole('textbox', { name: 'Address of the page for ACME' })
    .inputValue();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('sponsors.png'), fullPage: true });

  const other = await browser.newContext();
  const sponsor = await other.newPage();
  await sponsor.goto(address);
  await expect(sponsor.getByText('Logo on the stage')).toBeVisible();
  await expect(sponsor.getByText('✓ Done')).toBeVisible();
  await expect(sponsor.getByText('Bolt')).toHaveCount(0);
  await expectNoAccessibilityProblems(sponsor);
  await sponsor.screenshot({ path: info.outputPath('sponsor.png'), fullPage: true });
  await acme.getByRole('button', { name: 'Close the page' }).click();
  await expect(acme.getByRole('button', { name: 'Close the page' })).toHaveCount(0);
  await sponsor.reload();
  await expect(sponsor.getByText(/This link is not valid any more/)).toBeVisible();
  await other.close();
});

test('a visitor plans the day, says how it was, and gets a certificate that can be checked', async ({
  browser,
  page,
}, info) => {
  await signUp(page);
  await page.getByLabel('Name of the organisation').fill('Robotics Club');
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await page.getByLabel('Name of the event').fill('Demo Fest');
  await page.getByLabel('Time zone').fill('UTC');
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel('First day').fill(today);
  await page.getByLabel('Last day').fill(today);
  await page.getByRole('button', { name: 'Create event' }).click();
  for (const room of ['Hall A', 'Hall B']) {
    await page.getByLabel('Room name').fill(room);
    await page.getByRole('button', { name: 'Add room' }).click();
    await expect(page.getByRole('button', { name: `Delete ${room}` })).toBeVisible();
  }
  await addSession(page, 'Opening keynote', '09:00', '10:00', 'Hall A');
  await expect(page.getByText('09:00–10:00')).toBeVisible();
  await addSession(page, 'Robot workshop', '09:30', '11:00', 'Hall B');
  await expect(page.getByText('09:30–11:00')).toBeVisible();
  await page.getByRole('button', { name: 'Publish event' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open the public page' })).toBeVisible();
  await goTo(page, 'Tickets');
  await page.getByLabel('Name of the ticket').fill('Visitor');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  const added = page.waitForResponse(
    (res) => res.url().endsWith('/registrations') && res.request().method() === 'POST',
  );
  await page.getByLabel('Name of the guest').fill('Ben Thomas');
  await page.getByRole('button', { name: 'Give a ticket' }).click();
  const { code } = (await (await added).json()) as { code: string };

  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto(`/ticket/${code}`);
  await visitor.getByRole('checkbox', { name: /Opening keynote/ }).check();
  await visitor.getByRole('button', { name: 'Choose more' }).click();
  await visitor.getByRole('checkbox', { name: /Robot workshop/ }).check();
  await expect(visitor.getByText('At the same time as “Robot workshop”')).toBeVisible();
  await visitor.getByRole('radio', { name: '4 stars' }).check({ force: true });
  await visitor.getByLabel(/^What should be better/).fill('More water, please.');
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByRole('button', { name: 'Change my answer' })).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByRole('checkbox', { name: /Robot workshop/ })).toBeChecked();
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('my-day.png'), fullPage: true });

  // What a calendar on a phone reads
  await visitor.getByText('Put it into my calendar').click();
  const calendar = await visitor
    .getByRole('textbox', { name: 'Address of my calendar' })
    .inputValue();
  const file = await (await visitor.request.get(calendar)).text();
  expect(file).toContain('SUMMARY:Robot workshop');

  // Nobody who stayed at home gets a certificate
  await goTo(page, 'Afterwards');
  await expect(page.getByText('More water, please.')).toBeVisible();
  await page.getByRole('button', { name: 'Make certificates' }).click();
  await expect(
    page.getByText(/^0 made now, 0 in all\. 1 with a ticket did not come in/),
  ).toBeVisible();
  await goTo(page, 'Check-in');
  await page.getByLabel('Where will the phone be?').fill('Main gate');
  const made = page.waitForResponse(
    (res) => res.url().endsWith('/doors') && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Add a phone' }).click();
  const { key } = (await (await made).json()) as { key: string };
  const door = await other.newPage();
  await door.goto(`/door#${key}`);
  await door.getByLabel('Name').fill('ben');
  await door.getByRole('button', { name: 'Let in: Ben Thomas' }).click();
  await expect(page.getByText('1 of 1 are here')).toBeVisible();
  await goTo(page, 'Afterwards');
  await page.getByRole('button', { name: 'Make certificates' }).click();
  await expect(page.getByText(/^1 made now, 1 in all\./)).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('afterwards.png'), fullPage: true });

  await visitor.reload();
  await visitor.getByRole('link', { name: 'Open it' }).click();
  const paper = visitor.getByRole('article', { name: 'Certificate' });
  await expect(paper).toContainText('Ben Thomas');
  await expect(visitor.getByText(/This certificate is real/)).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('certificate.png'), fullPage: true });
  const certificate = visitor.url();

  // Everything goes when somebody wants that, and the certificate with it
  await visitor.goto(`/ticket/${code}`);
  await visitor.getByText('My data', { exact: true }).click();
  await visitor.getByRole('button', { name: 'Delete my data' }).click();
  await visitor.getByRole('button', { name: 'Delete everything' }).click();
  await expect(visitor.getByText(/^Everything about you is deleted/)).toBeVisible();
  await visitor.goto(certificate);
  await expect(visitor.getByRole('heading', { name: 'Not valid' })).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await other.close();
});

test('a team hands in its project, and a judge scores it on the phone', async ({
  browser,
  page,
}, info) => {
  await makeEvent(page);
  await goTo(page, 'Contest');
  await page.getByLabel(/^People with a ticket can make teams/).check();
  await page.getByRole('button', { name: 'Begin with four common ones' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await goTo(page, 'Tickets');
  await page.getByLabel('Name of the ticket').fill('Hacker');
  await page.getByRole('button', { name: 'Add ticket' }).click();
  await page.getByLabel('Name of the guest').fill('Ben Thomas');
  const added = page.waitForResponse(
    (res) => res.url().endsWith('/registrations') && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Give a ticket' }).click();
  const { code } = (await (await added).json()) as { code: string };

  const others = await browser.newContext();
  const hacker = await others.newPage();
  await hacker.goto(`/ticket/${code}`);
  await hacker.getByLabel('Make a team').fill('Robots');
  await hacker.getByRole('button', { name: 'Make it' }).click();
  await hacker.getByLabel('Title of your project').fill('Robot arm');
  await hacker.getByLabel('What it does, and for whom').fill('It waves at people.');
  await hacker.getByLabel(/^Link to the code/).fill('https://example.test/robot');
  await expectNoAccessibilityProblems(hacker);
  await hacker.getByRole('button', { name: 'Hand in' }).click();
  await expect(hacker.getByText(/^Handed in at/)).toBeVisible();
  await hacker.screenshot({ path: info.outputPath('team.png'), fullPage: true });

  await goTo(page, 'Contest');
  await expect(page.getByText('Robot arm')).toBeVisible();
  await page.getByLabel('Name of the judge').fill('Ravi');
  await page.getByRole('button', { name: 'Add judge' }).click();
  const link = await page.getByLabel('Link for Ravi', { exact: true }).inputValue();
  await page.getByRole('button', { name: 'Share the projects out' }).click();
  await expect(page.getByText('1 projects for 1 judges: each has 1.')).toBeVisible();

  const judge = await others.newPage();
  await judge.goto(link);
  await judge.getByRole('button', { name: 'Score: Robot arm' }).click();
  for (const name of ['Idea: 9', 'Use: 7', 'Work: 8', 'Presentation: 10']) {
    await judge.getByRole('radio', { name }).check({ force: true });
  }
  await expectNoAccessibilityProblems(judge);
  await judge.screenshot({ path: info.outputPath('judge.png'), fullPage: true });
  await judge.getByRole('button', { name: 'Save my score' }).click();
  await expect(judge.getByText(/^You have scored everything/)).toBeVisible();
  await others.close();

  await page.reload();
  const results = page.getByRole('table', { name: 'Results' });
  await expect(results.getByText('82.0')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm the results' }).click();
  await page.getByRole('button', { name: 'Yes, they are right' }).click();
  await expect(page.getByText(/has confirmed\. One more person has to\./)).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('contest.png'), fullPage: true });
});

test('a visitor finds the schedule on the public page, without an account', async ({
  page,
  browser,
}, info) => {
  await makeEvent(page);
  await page.getByLabel('About this event, for visitors').fill('Two days of robots.');
  await page.getByRole('button', { name: 'Save text' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await page.getByRole('button', { name: 'Publish event' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const address = await page
    .getByRole('link', { name: 'Open the public page' })
    .getAttribute('href');

  // Another browser, where nobody is signed in
  const other = await browser.newContext();
  const visitor = await other.newPage();
  const problems: string[] = [];
  visitor.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await visitor.goto(new URL(address ?? '', page.url()).toString());
  await expect(visitor.getByRole('heading', { name: 'Demo Fest' })).toBeVisible();
  await expect(visitor.getByText('Two days of robots.')).toBeVisible();
  await expect(visitor.getByText('09:00–10:00')).toBeVisible();
  await expect(visitor).toHaveTitle('Demo Fest');
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('public.png'), fullPage: true });
  expect(problems).toEqual([]);
  await other.close();
});

test('a visitor asks the helpline, and a person teaches it what it does not know', async ({
  page,
  browser,
}, info) => {
  await makeEvent(page);
  await page.getByRole('button', { name: 'Publish event' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const link = page.getByRole('link', { name: 'Open the public page' });
  const address = new URL((await link.getAttribute('href')) ?? '', page.url()).toString();

  await goTo(page, 'Helpline');
  await page.getByLabel('Visitors can ask the helpline').check();
  await page.getByLabel('Its name').fill('Robo');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await page.getByLabel('Question or title').fill('Parking');
  await page.getByLabel('Answer', { exact: true }).fill('You can park behind the main gate.');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit: Parking' })).toBeVisible();
  await expectNoAccessibilityProblems(page);

  const other = await browser.newContext();
  const visitor = await other.newPage();
  await visitor.goto(address);
  await visitor.getByRole('button', { name: 'Ask a question' }).click();
  const ask = async (text: string) => {
    await visitor.getByLabel('Message').fill(text);
    await visitor.getByRole('button', { name: 'Send' }).click();
  };
  await ask('Where can I park?');
  await expect(visitor.getByText('You can park behind the main gate.')).toBeVisible();
  await expect(visitor.getByText('From: Parking')).toBeVisible();
  await expectNoAccessibilityProblems(visitor);
  await visitor.screenshot({ path: info.outputPath('helpline.png'), fullPage: true });
  await ask('Is there a nursing room?');
  await expect(visitor.getByText('I do not know that.')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Answer: Is there a nursing room?' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'Asked once' });
  await row.getByLabel('Answer', { exact: true }).fill('Yes, next to the library.');
  await row.getByRole('button', { name: 'Save answer' }).click();
  await expect(page.getByText('No open questions.')).toBeVisible();
  await ask('And where is the nursing room?');
  await expect(visitor.getByText('Yes, next to the library.')).toBeVisible();
  await other.close();

  // The organisers see what was asked, and how it was answered
  await page.getByRole('link', { name: 'See what visitors ask' }).click();
  await expect(page.getByText('3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Read: Where can I park?' }).click();
  await expect(page.getByText(/^Looks it up\. From: Parking\./)).toBeVisible();
  await expectNoAccessibilityProblems(page);
  await page.screenshot({ path: info.outputPath('talks.png'), fullPage: true });
});
