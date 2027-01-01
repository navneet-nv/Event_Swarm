import { CreateSessionSchema, fromLocal, toLocal } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { conflict, notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as events from '../events/event.repo.ts';
import * as people from '../people/person.repo.ts';
import { addSessions, restoreVersionIn } from '../schedule/schedule.service.ts';
import * as sessions from '../schedule/session.repo.ts';
import type { ImportDoc, ImportRowDoc, SessionValue } from './import.models.ts';
import * as imports from './import.repo.ts';
import type { NewRow } from './import.repo.ts';
import { readDay, readTime } from './moments.ts';

/** More than this is no schedule but a mistake, and it has to fit into one change. */
export const MAX_SESSIONS = 1000;

type Row = Pick<ImportRowDoc, 'number' | 'cells'>;
const small = (text: string) => text.trim().toLowerCase();
const eventOf = (doc: ImportDoc) => doc.eventId?.toString() ?? '';

/** Says what each row would do. Nothing is written but the verdict. */
export async function checkSchedule(doc: ImportDoc, rows: Row[]): Promise<NewRow[]> {
  const organizationId = doc.organizationId.toString();
  const scope = { organizationId, eventId: eventOf(doc) };
  const event = await events.findEvent(organizationId, scope.eventId);
  if (!event) throw notFound('The event does not exist any more.');
  if (rows.length > MAX_SESSIONS) {
    throw conflict('too-many', `A schedule can have at most ${MAX_SESSIONS} rows.`);
  }
  const { timezone } = event;
  const [firstDay, lastDay] = [event.startsAt, event.endsAt].map((moment) =>
    toLocal(moment.toISOString(), timezone).slice(0, 10),
  ) as [string, string];
  const cell = ({ cells }: Row, field: string) => (cells[doc.columns[field] ?? -1] ?? '').trim();
  const namesIn = (row: Row) =>
    cell(row, 'people')
      .split(/[,;\n]/)
      .map((name) => name.trim())
      .filter(Boolean);

  const rooms = new Map(
    (await events.listRooms(organizationId, scope.eventId)).map(({ _id, name }) => [
      small(name),
      _id.toString(),
    ]),
  );
  const wanted = [...new Set(rows.flatMap(namesIn))];
  const found = await people.findByNameOrEmail(organizationId, wanted);
  const existing = new Set(
    (await sessions.listAll(scope)).map(({ title, startsAt }) => `${small(title)}|${+startsAt}`),
  );

  /** The session in a row, or what is wrong with it. */
  const read = (row: Row): SessionValue | string => {
    const day = readDay(cell(row, 'day'), { firstDay, isDayFirst: doc.isDayFirst });
    if (!day) return `“${cell(row, 'day')}” is not a day`;
    if (day < firstDay || day > lastDay) return `${day} is not a day of this event`;
    const [start, end] = [readTime(cell(row, 'start')), readTime(cell(row, 'end'))];
    if (!start) return `“${cell(row, 'start')}” is not a time. Write it like 09:00`;
    if (!end) return `“${cell(row, 'end')}” is not a time. Write it like 09:00`;
    const startsAt = fromLocal(`${day}T${start}`, timezone);
    const endsAt = fromLocal(`${day}T${end}`, timezone);
    if (!startsAt || !endsAt)
      return 'The clocks change at this moment, so this time does not exist';
    if (endsAt <= startsAt) return 'It ends before it starts';

    const room = cell(row, 'room');
    const roomId = room ? rooms.get(small(room)) : null;
    if (roomId === undefined) return `There is no room “${room}”. Add it first`;

    const list: SessionValue['people'] = [];
    for (const name of namesIn(row)) {
      const fits = found.filter(
        (person) => small(person.name) === small(name) || person.email === small(name),
      );
      const [person] = fits;
      if (!person) return `There is no person “${name}”. Add them first`;
      if (fits.length > 1) return `${fits.length} people are called “${name}”. Use the address`;
      list.push({ personId: person._id.toString(), part: 'speaker' });
    }
    const value = {
      title: cell(row, 'title'),
      startsAt,
      endsAt,
      roomId,
      people: list,
      audience: cell(row, 'audience'),
    };
    const parsed = CreateSessionSchema.safeParse(value);
    return parsed.success ? value : parsed.error.issues.map(({ message }) => message).join('. ');
  };

  const seen = new Map<string, number>();
  return rows.map((row): NewRow => {
    const { number, cells } = row;
    const value = read(row);
    if (typeof value === 'string') return { number, cells, state: 'broken', reason: value };
    const key = `${small(value.title)}|${Date.parse(value.startsAt)}`;
    const first = seen.get(key);
    if (first !== undefined) {
      const reason = `The same title and time as row ${first}`;
      return { number, cells, state: 'duplicate', reason };
    }
    seen.set(key, number);
    if (existing.has(key)) return { number, cells, state: 'same' };
    return { number, cells, state: 'new', value };
  });
}

/** All sessions at once, as drafts and as one version of the schedule. */
export async function applySchedule(
  doc: ImportDoc,
  org: OrgContext,
  session: ClientSession,
): Promise<number | null> {
  const scope = imports.rowsOf(doc);
  const rows = await imports.nextRows(scope, null, MAX_SESSIONS, session);
  if (rows.length === 0) return null;
  const list = rows.map((row) => ({ ...(row.value as SessionValue), status: 'draft' as const }));
  const version = await addSessions(org, eventOf(doc), list, session);
  await imports.markRows(
    scope,
    rows.map(({ _id }) => _id),
    { done: 'applied' },
    session,
  );
  return version;
}

/** Goes back to the version before. Only while nobody has changed the schedule since. */
export async function undoSchedule(
  doc: ImportDoc,
  org: OrgContext,
  session: ClientSession,
): Promise<void> {
  const version = doc.scheduleVersion;
  if (version === null) return;
  const event = await events.findEvent(org.id, eventOf(doc), session);
  if (event?.scheduleVersion !== version) {
    throw conflict(
      'changed-since',
      'The schedule has changed since this import. Use its history to go back.',
    );
  }
  await restoreVersionIn(session, org, eventOf(doc), version - 1, version);
}
