import { VisitSchema, type Visit } from '@elswarm/shared';

const keyOf = (slug: string) => `visit:${slug}`;

/** The pass of this browser tab for the helpline of an event, if it is still good. */
export function readVisit(slug: string): Visit | null {
  try {
    const parsed = VisitSchema.safeParse(JSON.parse(sessionStorage.getItem(keyOf(slug)) ?? ''));
    return parsed.success && Date.parse(parsed.data.expiresAt) > Date.now() ? parsed.data : null;
  } catch {
    return null;
  }
}
export const saveVisit = (slug: string, visit: Visit) =>
  sessionStorage.setItem(keyOf(slug), JSON.stringify(visit));
