import type { Visit } from '@elswarm/shared';
import { Types } from 'mongoose';
import { z } from 'zod';
import { unauthorized, unavailable } from '../../lib/errors.ts';
import { readLink, signLink } from '../../lib/signed-link.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import { findHelpline } from '../helpline/helpline.repo.ts';
import { requirePublicEvent } from './public.service.ts';

const VISIT_MS = 12 * 60 * 60 * 1000;
const ContentSchema = z.strictObject({ eventId: z.string(), visitId: z.string() });

/** Somebody without an account. They can do what a viewer can, with what is public, and no more. */
export type Visitor = { org: OrgContext; eventId: string; hasVoice: boolean };

/** The helpline of a public event, or the reason why there is none. */
async function requireHelpline(slug: string) {
  const event = await requirePublicEvent(slug);
  const organizationId = event.organizationId.toString();
  const eventId = event._id.toString();
  const helpline = await findHelpline({ organizationId, eventId });
  if (!helpline?.isOn) throw unavailable('This event has no helpline at the moment.');
  return { organizationId, eventId, hasVoice: helpline.hasVoice };
}

/** A pass for the answers of one visitor. We do not know who they are, and do not note that they came. */
export async function startVisit(slug: string, secret: string): Promise<Visit> {
  const { eventId } = await requireHelpline(slug);
  const until = Date.now() + VISIT_MS;
  const content = { eventId, visitId: new Types.ObjectId().toString() };
  return {
    visit: signLink(secret, 'visit', content, until),
    expiresAt: new Date(until).toISOString(),
  };
}

export async function requireVisitor(
  slug: string,
  visit: string | undefined,
  secret: string,
): Promise<Visitor> {
  const { organizationId, eventId, hasVoice } = await requireHelpline(slug);
  const content = readLink(secret, visit ?? '', 'visit', ContentSchema);
  if (content?.eventId !== eventId) throw unauthorized('This visit is over. Please start again.');
  return {
    org: { id: organizationId, role: 'viewer', userId: content.visitId },
    eventId,
    hasVoice,
  };
}
