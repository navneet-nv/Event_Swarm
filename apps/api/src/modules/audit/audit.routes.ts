import { AuditPageSchema, AuditQuerySchema, type AuditEntry } from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { readPage } from '../../lib/page.ts';
import { actorNames } from './actors.ts';
import type { AuditDoc } from './audit.model.ts';
import * as audit from './audit.repo.ts';

export function addAuditRoutes(route: OrgEndpoints): void {
  route.get(
    '/audit',
    {
      summary: 'Read the audit log, newest first',
      allow: 'members:manage',
      query: AuditQuerySchema,
      response: AuditPageSchema,
    },
    async ({ org, query }) => {
      const { docs, nextCursor } = await readPage(
        query,
        (doc: AuditDoc) => doc.at,
        (page) => audit.list(org.id, query.subjectId, page),
      );
      const nameOf = await actorNames(docs.map(({ actor }) => actor));
      const data = docs.map((doc): AuditEntry => ({
        id: doc._id.toString(),
        at: doc.at.toISOString(),
        by: nameOf(doc.actor),
        action: doc.action,
        subjectId: doc.subjectId,
        details: doc.details ?? {},
      }));
      return { data, nextCursor };
    },
  );
}
