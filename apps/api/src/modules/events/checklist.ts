import type { Check, Checklist } from '@elswarm/shared';
import { notFound } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as doors from '../doors/door.repo.ts';
import * as helpline from '../helpline/helpline.repo.ts';
import * as sessions from '../schedule/session.repo.ts';
import * as tickets from '../tickets/ticket.repo.ts';
import * as events from './event.repo.ts';

/** Looks at what is there. Nobody ticks anything off, so nothing can be ticked off by mistake. */
export async function readChecklist(org: OrgContext, eventId: string): Promise<Checklist> {
  const scope = { organizationId: org.id, eventId };
  const event = await events.findEvent(org.id, eventId);
  if (!event) throw notFound();
  const [rooms, all, types, line, articles, phones] = await Promise.all([
    events.listRooms(org.id, eventId),
    sessions.listAll(scope),
    tickets.listTypes(scope),
    helpline.findHelpline(scope),
    helpline.listArticles(scope),
    doors.list(scope),
  ]);
  const active = all.filter(({ status }) => status !== 'cancelled');
  const homeless = active.filter(({ roomId }) => !roomId).length;
  const drafts = active.filter(({ status }) => status === 'draft').length;
  const isPlanned = active.length > 0;
  const item = (check: Check, isDone: boolean, left = 0) => ({ check, isDone, left });
  return {
    items: [
      item('rooms', rooms.length > 0),
      item('sessions', isPlanned),
      item('places', isPlanned && homeless === 0, homeless),
      item('drafts', isPlanned && drafts === 0, drafts),
      item('about', !!event.about),
      item('public', event.status === 'published'),
      item(
        'tickets',
        types.some(({ isOpen }) => isOpen),
      ),
      item('helpline', !!line?.isOn && articles.length > 0),
      item('doors', phones.length > 0),
    ],
  };
}
