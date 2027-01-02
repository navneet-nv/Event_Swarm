import type { CreatePerson, PeopleQuery, Person, UpdatePerson } from '@elswarm/shared';
import { inTransaction } from '../../lib/db.ts';
import { changedByOthers, conflict, notFound } from '../../lib/errors.ts';
import { isDuplicateKey } from '../../lib/mongo-errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as sessions from '../schedule/session.repo.ts';
import { hasLiveTicket } from '../tickets/ticket.repo.ts';
import type { PersonDoc } from './person.model.ts';
import * as people from './person.repo.ts';

const toPerson = (doc: PersonDoc): Person => ({
  id: doc._id.toString(),
  name: doc.name,
  email: doc.email,
  phone: doc.phone,
  version: doc.version,
});

/** Two people with one address are one person, so the second one is refused. */
async function withUniqueEmail<T>(email: string | null | undefined, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw conflict('person-exists', `There is already a person with the address ${email ?? ''}.`);
  }
}

export async function createPerson(org: OrgContext, input: CreatePerson): Promise<Person> {
  return withUniqueEmail(input.email, () =>
    inTransaction(async (session) => {
      const created = await people.insert(org.id, input, session);
      await audit.record(org, 'person.created', created._id, session);
      return toPerson(created);
    }),
  );
}

export async function listPeople(org: OrgContext, { q, ...query }: PeopleQuery) {
  const { docs, nextCursor } = await readPage(
    query,
    (doc: PersonDoc) => doc.createdAt,
    (page) => people.list(org.id, q, page),
  );
  return { data: docs.map(toPerson), nextCursor };
}

export async function getPerson(org: OrgContext, personId: string): Promise<Person> {
  const found = await people.find(org.id, personId);
  if (!found) throw notFound();
  return toPerson(found);
}

export async function updatePerson(
  org: OrgContext,
  personId: string,
  { version, ...input }: UpdatePerson,
): Promise<Person> {
  return withUniqueEmail(input.email, () =>
    inTransaction(async (session) => {
      const before = await people.find(org.id, personId, session);
      if (!before) throw notFound();
      const changes = Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined),
      );
      const after = await people.update(before, version, changes, session);
      if (!after) throw changedByOthers();
      await audit.record(org, 'person.updated', personId, session, {
        fields: Object.keys(changes),
      });
      return toPerson(after);
    }),
  );
}

/** Refused while the person is in a session: it would lose its speaker without anybody noticing. */
export async function deletePerson(org: OrgContext, personId: string): Promise<void> {
  await inTransaction(async (session) => {
    const [person] = await people.lockPeople(org.id, [personId], session);
    if (!person) throw notFound();
    const count = await sessions.countWithPerson(org.id, personId, session);
    if (count > 0) {
      throw conflict(
        'person-in-use',
        `${person.name} is in ${count === 1 ? 'a session' : `${count} sessions`}. Take them out of it first.`,
      );
    }
    if (await hasLiveTicket(org.id, personId, session)) {
      throw conflict('person-in-use', `${person.name} has a ticket. Cancel it first.`);
    }
    await people.remove(org.id, personId, session);
    await audit.record(org, 'person.deleted', personId, session);
  });
}
