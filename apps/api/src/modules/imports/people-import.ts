import { CreatePersonSchema } from '@elswarm/shared';
import { Types, type ClientSession } from 'mongoose';
import * as calls from '../calls/call.repo.ts';
import * as campaigns from '../messages/campaign.repo.ts';
import type { PersonDoc } from '../people/person.model.ts';
import * as people from '../people/person.repo.ts';
import * as sessions from '../schedule/session.repo.ts';
import type { ImportDoc, ImportRowDoc, PersonValue } from './import.models.ts';
import * as imports from './import.repo.ts';
import type { NewRow } from './import.repo.ts';

type Row = Pick<ImportRowDoc, 'number' | 'cells'>;

/** Two rows, or a row and a person, that say exactly the same. */
const sameKey = ({ name, email, phone }: PersonValue) =>
  JSON.stringify([name.toLowerCase(), email, phone?.replace(/[^\d+]/g, '') ?? null]);

function describeChange(before: PersonValue, after: PersonValue): string {
  const show = (value: string | null) => (value ? `“${value}”` : 'empty');
  return (['name', 'phone'] as const)
    .filter((field) => before[field] !== after[field])
    .map((field) => `${field}: ${show(before[field])} becomes ${show(after[field])}`)
    .join(', ');
}

/**
 * Says what each row would do. People are recognised by their address and never by their name: two
 * people can have the same one. Nothing is written but the verdict.
 */
export async function checkPeople(doc: ImportDoc, rows: Row[]): Promise<NewRow[]> {
  const cell = ({ cells }: Row, field: string) => cells[doc.columns[field] ?? -1] || null;
  const read = rows.map((row) => ({
    row,
    parsed: CreatePersonSchema.safeParse({
      name: cell(row, 'name') ?? '',
      email: cell(row, 'email'),
      phone: cell(row, 'phone'),
    }),
  }));
  const organizationId = doc.organizationId.toString();
  const values = read.flatMap(({ parsed }) => (parsed.success ? [parsed.data] : []));
  const emails = values.flatMap(({ email }) => email ?? []);
  const nameless = values.filter(({ email }) => !email).map(({ name }) => name);
  const known = new Map(
    (await people.findByEmails(organizationId, emails)).map((p) => [p.email, p]),
  );
  const withoutEmail = await people.findWithoutEmail(organizationId, nameless);
  const same = new Set(withoutEmail.map(sameKey));

  const seen = new Map<string, number>();
  return read.map(({ row: { number, cells }, parsed }): NewRow => {
    const verdict = (rest: Omit<NewRow, 'number' | 'cells'>): NewRow => ({
      number,
      cells,
      ...rest,
    });
    if (!parsed.success) {
      const reason = parsed.error.issues.map(({ message }) => message).join('. ');
      return verdict({ state: 'broken', reason });
    }
    const value = parsed.data;
    const key = value.email ?? sameKey(value);
    const first = seen.get(key);
    if (first !== undefined) {
      const what = value.email ? 'The same address as' : 'Exactly the same as';
      return verdict({ state: 'duplicate', reason: `${what} row ${first}` });
    }
    seen.set(key, number);
    const person = value.email ? known.get(value.email) : undefined;
    if (!person) {
      if (!value.email && same.has(key)) return verdict({ state: 'same' });
      return verdict({ state: 'new', value, personId: new Types.ObjectId() });
    }
    const before = { name: person.name, email: person.email, phone: person.phone };
    // An empty cell is no wish to delete something
    const after = { ...value, phone: value.phone ?? person.phone };
    if (sameKey(before) === sameKey(after) && before.name === after.name) {
      return verdict({ state: 'same' });
    }
    return verdict({
      state: 'changed',
      reason: describeChange(before, after),
      value: after,
      personId: person._id,
      before: { ...before, version: person.version },
    });
  });
}

const valueOf = (row: ImportRowDoc) => row.value as PersonValue;

/** Writes the next rows. Returns false when there are none left. Safe to do again after a crash. */
export async function applyPeople(
  doc: ImportDoc,
  limit: number,
  session: ClientSession,
): Promise<boolean> {
  const scope = imports.rowsOf(doc);
  const organizationId = doc.organizationId.toString();
  const rows = await imports.nextRows(scope, null, limit, session);
  if (rows.length === 0) return false;

  const fresh = rows.filter(({ state }) => state === 'new');
  const emails = fresh.flatMap((row) => valueOf(row).email ?? []);
  const taken = new Set(
    (await people.findByEmails(organizationId, emails, session)).map(({ email }) => email),
  );
  const isTaken = (row: ImportRowDoc) => {
    const { email } = valueOf(row);
    return email !== null && taken.has(email);
  };
  const good = fresh.filter((row) => !isTaken(row));
  const list = good.map((row) => ({ _id: row.personId as Types.ObjectId, ...valueOf(row) }));
  await people.insertMany(organizationId, list, session);

  const changedRows = rows.filter(({ state }) => state === 'changed');
  const ids = changedRows.flatMap(({ personId }) => personId?.toString() ?? []);
  const found = await people.findMany(organizationId, ids, session);
  const byId = new Map(found.map((person) => [person._id.toString(), person]));
  const late: ImportRowDoc[] = [];
  for (const row of changedRows) {
    const person = byId.get(row.personId?.toString() ?? '');
    const version = row.before?.version ?? 0;
    const updated = person && (await people.update(person, version, valueOf(row), session));
    if (updated) good.push(row);
    else late.push(row);
  }

  const mark = (list: ImportRowDoc[], changes: Parameters<typeof imports.markRows>[2]) =>
    imports.markRows(
      scope,
      list.map(({ _id }) => _id),
      changes,
      session,
    );
  await mark(good, { done: 'applied' });
  const broken = (reason: string) => ({ state: 'broken' as const, reason });
  await mark(fresh.filter(isTaken), broken('Somebody added this address in the meantime'));
  await mark(late, broken('Somebody changed this person in the meantime'));
  return true;
}

/** Takes the next rows back. What is used by now, or was changed since, stays and is counted. */
export async function undoPeople(
  doc: ImportDoc,
  limit: number,
  session: ClientSession,
): Promise<boolean> {
  const scope = imports.rowsOf(doc);
  const organizationId = doc.organizationId.toString();
  const rows = await imports.nextRows(scope, 'applied', limit, session);
  if (rows.length === 0) return false;

  const ids = rows.flatMap(({ personId }) => personId?.toString() ?? []);
  // The lock keeps somebody from booking a person while we look whether they are booked
  const found = await people.lockPeople(organizationId, ids, session);
  const byId = new Map(found.map((person) => [person._id.toString(), person]));
  const used = new Set([
    ...(await sessions.whoIsIn(organizationId, ids, session)),
    ...(await campaigns.whoGotSomething(organizationId, ids, session)),
    ...(await calls.whoWasCalled(organizationId, ids, session)),
  ]);
  const gone: PersonDoc[] = [];
  const undone: Types.ObjectId[] = [];
  const kept: Types.ObjectId[] = [];
  for (const row of rows) {
    const person = byId.get(row.personId?.toString() ?? '');
    const { before } = row;
    const isUntouched = person?.version === (before?.version ?? 0) + 1;
    if (!person || !isUntouched || (!before && used.has(person._id.toString()))) {
      // Somebody deleted this person already: then there is nothing to take back either
      (person ? kept : undone).push(row._id);
      continue;
    }
    if (before) {
      const { version: _, ...values } = before;
      await people.update(person, person.version, values, session);
    } else gone.push(person);
    undone.push(row._id);
  }
  await people.removeMany(
    organizationId,
    gone.map(({ _id }) => _id),
    session,
  );
  await imports.markRows(scope, undone, { done: 'undone' }, session);
  await imports.markRows(scope, kept, { done: 'kept' }, session);
  return true;
}
