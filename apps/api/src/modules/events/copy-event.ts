import { fromLocal, toLocal, type CopyEvent, type CreateSession } from '@elswarm/shared';
import type { ClientSession } from 'mongoose';
import { inTransaction } from '../../lib/db.ts';
import { notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { ContestModel, type ContestDoc } from '../contest/contest.models.ts';
import * as helpline from '../helpline/helpline.repo.ts';
import { addSessions } from '../schedule/schedule.service.ts';
import * as sessions from '../schedule/session.repo.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import type { EventDoc } from './event.models.ts';
import * as events from './event.repo.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Keeps the time on the clock, also when the clocks have changed between the two events. */
function mover(firstDay: string, { startsAt, timezone }: EventDoc) {
  const before = toLocal(startsAt.toISOString(), timezone).slice(0, 10);
  const shift = Date.parse(firstDay) - Date.parse(before);
  return (moment: Date): string => {
    const [day = '', time = ''] = toLocal(moment.toISOString(), timezone).split('T');
    const moved = new Date(Date.parse(day) + shift).toISOString().slice(0, 10);
    // null in the one hour of a year that is skipped
    const exact = fromLocal(`${moved}T${time}`, timezone);
    return exact ?? new Date(+moment + Math.round(shift / DAY_MS) * DAY_MS).toISOString();
  };
}

/** What makes sense again next year. No people, no tickets that somebody has, and nothing is public. */
export async function copyEvent(
  org: OrgContext,
  eventId: string,
  { name, firstDay }: CopyEvent,
): Promise<EventDoc> {
  const from = { organizationId: org.id, eventId };
  const old = await events.findEvent(org.id, eventId);
  if (!old) throw notFound();
  const [rooms, list, types, questions, line, articles, contest] = await Promise.all([
    events.listRooms(org.id, eventId),
    sessions.listAll(from),
    tickets.listTypes(from),
    tickets.readQuestions(from),
    helpline.findHelpline(from),
    helpline.listArticles(from),
    ContestModel.findOne({ ...from }).lean<ContestDoc>(),
  ]);
  const move = mover(firstDay, old);

  return inTransaction(async (session: ClientSession) => {
    const { timezone, about } = old;
    const moment = { startsAt: move(old.startsAt), endsAt: move(old.endsAt) };
    const values = { name, timezone, about: about ?? '', ...moment };
    const created = await events.insertEvent(org.id, values, session);
    const newId = created._id.toString();
    const to = { organizationId: org.id, eventId: newId };
    const roomIds = new Map<string, string>();
    for (const { _id, name: room, capacity } of rooms) {
      const copy = await events.insertRoom(org.id, newId, { name: room, capacity }, session);
      roomIds.set(_id.toString(), copy._id.toString());
    }
    const planned = list
      .filter(({ status }) => status !== 'cancelled')
      .map((one): CreateSession => ({
        title: one.title,
        roomId: roomIds.get(one.roomId?.toString() ?? '') ?? null,
        startsAt: move(one.startsAt),
        endsAt: move(one.endsAt),
        status: 'draft',
        people: [],
        audience: one.audience,
      }));
    if (planned.length > 0) await addSessions(org, newId, planned, session);
    // Closed, so that nobody registers before somebody has looked at it
    for (const { name: type, description, limit, pricePaise } of types) {
      const kind = { name: type, description, limit, pricePaise, isOpen: false, closesAt: null };
      await tickets.insertType(to, kind, session);
    }
    if (questions.length > 0) await tickets.saveQuestions(to, questions, session);
    if (line) {
      const { name: called, greeting, style, hasVoice } = line;
      const settings = { isOn: false, name: called, greeting, style, hasVoice };
      await helpline.saveHelpline(to, settings, session);
    }
    for (const { title, text } of articles) {
      await helpline.insertArticle(to, { title, text }, session);
    }
    if (contest) {
      const { maxTeamSize, criteria } = contest;
      await ContestModel.create([{ ...to, maxTeamSize, criteria }], { session });
    }
    await audit.record(org, 'event.copied', newId, session, { from: eventId });
    return (await events.findEvent(org.id, newId, session)) ?? created;
  });
}
