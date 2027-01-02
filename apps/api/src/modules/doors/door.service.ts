import { createHash, randomBytes } from 'node:crypto';
import {
  DOOR_HOURS,
  MAX_DOORS,
  type CheckIns,
  type CreateDoor,
  type CreatedDoor,
  type Door,
  type DoorState,
  type Guest,
  type Scan,
  type Scanned,
  type ScanResult,
} from '@elswarm/shared';
import { inTransaction } from '../../lib/db.ts';
import { conflict, notFound, unauthorized } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import type { RegistrationDoc } from '../tickets/ticket.models.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import type { DoorDoc } from './door.models.ts';
import * as doors from './door.repo.ts';
import type { Scope } from './door.repo.ts';

const HOUR_MS = 60 * 60 * 1000;
/** Shown to a supervisor. More than this at once is a problem of another kind. */
const MAX_DOUBLES = 50;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** With the organisation in it, because no query may run without one. */
const KEY = /^eld_([0-9a-f]{24})_[\w-]{43}$/;

const scopeOf = (org: OrgContext, eventId: string): Scope => ({ organizationId: org.id, eventId });
async function requireEvent({ organizationId, eventId }: Scope) {
  const event = await events.findEvent(organizationId, eventId);
  if (!event) throw notFound();
  return event;
}

// For the people who plan the door ----------------------------------------------------------------

const toDoor = (doc: DoorDoc, letIn: number): Door => ({
  id: doc._id.toString(),
  name: doc.name,
  expiresAt: doc.expiresAt.toISOString(),
  lastSeenAt: doc.lastSeenAt?.toISOString() ?? null,
  letIn,
});

export async function listDoors(org: OrgContext, eventId: string): Promise<Door[]> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const [all, letIn] = await Promise.all([doors.list(scope), doors.countLetIn(scope)]);
  return all.map((doc) => toDoor(doc, letIn.get(doc._id.toString()) ?? 0));
}

export async function createDoor(
  org: OrgContext,
  eventId: string,
  { name }: CreateDoor,
): Promise<CreatedDoor> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  if ((await doors.list(scope)).length >= MAX_DOORS) {
    throw conflict('too-many-doors', `There can be ${MAX_DOORS} phones for an event.`);
  }
  const key = `eld_${org.id}_${randomBytes(32).toString('base64url')}`;
  const created = await inTransaction(async (session) => {
    const expiresAt = new Date(Date.now() + DOOR_HOURS * HOUR_MS);
    const doc = await doors.insert({ ...scope, name, keyHash: hash(key), expiresAt }, session);
    await audit.record(org, 'door.opened', doc._id, session, { name });
    return doc;
  });
  return { ...toDoor(created, 0), key };
}

/** For a phone that was lost, or when somebody goes home. It works from the next request on. */
export async function closeDoor(org: OrgContext, eventId: string, doorId: string): Promise<void> {
  await inTransaction(async (session) => {
    if (!(await doors.close(scopeOf(org, eventId), doorId, session))) throw notFound();
    await audit.record(org, 'door.closed', doorId, session);
  });
}

export async function readCheckIns(org: OrgContext, eventId: string): Promise<CheckIns> {
  const scope = scopeOf(org, eventId);
  await requireEvent(scope);
  const [types, counts, doubles, names] = await Promise.all([
    tickets.listTypes(scope),
    tickets.countHere(scope),
    doors.listDoubles(scope, MAX_DOUBLES),
    doors.namesOf(scope),
  ]);
  const byTicket = types.map(({ _id, name }) => ({
    name,
    ...(counts.get(_id.toString()) ?? { expected: 0, here: 0 }),
  }));
  const sum = (key: 'expected' | 'here') => byTicket.reduce((all, one) => all + one[key], 0);
  return {
    expected: sum('expected'),
    here: sum('here'),
    byTicket,
    doubles: await Promise.all(
      doubles.map(async ({ registrationId, doorId, at }) => {
        const guest = registrationId && (await tickets.find(org.id, registrationId.toString()));
        return {
          name: guest?.name ?? 'Somebody',
          at: at.toISOString(),
          door: names.get(doorId.toString()) ?? '',
          firstAt: guest?.checkedInAt?.toISOString() ?? null,
        };
      }),
    ),
  };
}

// For the phone at the door -----------------------------------------------------------------------

export async function requireDoor(key: string | undefined): Promise<DoorDoc> {
  const [, organizationId] = KEY.exec(key ?? '') ?? [];
  const door = organizationId ? await doors.findByKey(organizationId, hash(key ?? '')) : null;
  if (!door || door.closedAt || door.expiresAt <= new Date()) {
    throw unauthorized('This phone may not let people in any more. Ask for a new link.');
  }
  return door;
}

const scopeOfDoor = ({ organizationId, eventId }: DoorDoc): Scope => ({
  organizationId: organizationId.toString(),
  eventId: eventId.toString(),
});
const toGuest = (doc: RegistrationDoc, types: Map<string, string>): Guest => ({
  id: doc._id.toString(),
  // Enough to recognise a code, and useless for somebody who finds the phone
  hash: hash(doc.code),
  name: doc.name,
  ticket: types.get(doc.ticketTypeId.toString()) ?? '',
  status: doc.status,
  checkedInAt: doc.checkedInAt?.toISOString() ?? null,
});
async function typeNames(scope: Scope): Promise<Map<string, string>> {
  return new Map((await tickets.listTypes(scope)).map(({ _id, name }) => [_id.toString(), name]));
}

/** A little overlap, because clocks of servers differ and changes take a moment to be visible. */
const OVERLAP_MS = 10_000;
export async function readDoor(door: DoorDoc, since: string | undefined): Promise<DoorState> {
  const scope = scopeOfDoor(door);
  const event = await requireEvent(scope);
  const at = new Date(Date.now() - OVERLAP_MS);
  const [guests, types] = await Promise.all([
    tickets.listChanged(scope, since ? new Date(since) : null),
    typeNames(scope),
    doors.noteSeen(door),
  ]);
  return {
    door: door.name,
    event: { id: scope.eventId, name: event.name, timezone: event.timezone },
    expiresAt: door.expiresAt.toISOString(),
    guests: guests.map((doc) => toGuest(doc, types)),
    at: at.toISOString(),
  };
}

const MAX_AGE_MS = 7 * 24 * HOUR_MS;
/** The clock of a phone can be wrong, but nobody has come in tomorrow. */
function timeOf({ at }: Scan): Date {
  const now = Date.now();
  const given = Date.parse(at);
  return new Date(given > now || given < now - MAX_AGE_MS ? now : given);
}

/** Judges one scan. Two phones can send the same ticket at once: the database lets one of them win. */
async function judge(
  door: DoorDoc,
  scope: Scope,
  scan: Scan,
): Promise<{ result: ScanResult; doc: RegistrationDoc | null }> {
  // prettier-ignore
  return inTransaction(async (session) => {
    const before = await doors.findScan(scope.organizationId, door._id, scan.id, session);
    const found = scan.code
      ? await tickets.findByCode(scan.code, session)
      : await tickets.find(scope.organizationId, scan.guestId ?? '', session);
    // A ticket of another event is a stranger here
    const doc = found?.eventId.equals(door.eventId) ? found : null;
    if (before) return { result: before.result, doc };
    const at = timeOf(scan);
    let result: ScanResult;
    let now = doc;
    if (!doc) result = 'unknown';
    else if (doc.status === 'unconfirmed') result = 'unconfirmed';
    else if (doc.status === 'unpaid') result = 'unpaid';
    else if (doc.status !== 'confirmed') result = 'not_valid';
    else if (doc.checkedInAt) result = 'again';
    else {
      now = await tickets.move(doc, 'confirmed', { checkedInAt: at }, session);
      result = 'ok';
    }
    await doors.insertScan(
      {
        ...scope,
        doorId: door._id,
        scanId: scan.id,
        registrationId: doc?._id ?? null,
        at,
        wasLetIn: scan.wasLetIn,
        result,
      },
      session,
    );
    return { result, doc: now };
  });
}

/** In the order in which they came. Safe to send again: each scan has an ID from the phone. */
export async function takeScans(door: DoorDoc, scans: Scan[]): Promise<Scanned[]> {
  const scope = scopeOfDoor(door);
  const types = await typeNames(scope);
  const results: Scanned[] = [];
  for (const scan of scans) {
    const { result, doc } = await judge(door, scope, scan);
    results.push({ id: scan.id, result, guest: doc && toGuest(doc, types) });
  }
  await doors.noteSeen(door);
  return results;
}
