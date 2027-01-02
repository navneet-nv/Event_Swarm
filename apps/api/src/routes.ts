import { MeSchema } from '@elswarm/shared';
import express, { Router } from 'express';
import type { AppDependencies } from './app.ts';
import { createEmailSender } from './email/index.ts';
import { orgEndpoints, userEndpoints } from './lib/endpoint.ts';
import { requireOrg } from './middleware/require-org.ts';
import { createRequireUser } from './middleware/require-user.ts';
import { addAccessKeyRoutes } from './modules/access-keys/access-key.routes.ts';
import { addProposalRoutes } from './modules/approvals/proposal.routes.ts';
import { addAttendeeRoutes } from './modules/attendee/attendee.routes.ts';
import { addAuditRoutes } from './modules/audit/audit.routes.ts';
import { addCallRoutes } from './modules/calls/call.routes.ts';
import { addContestRoutes } from './modules/contest/contest.routes.ts';
import { addDoorRoutes } from './modules/doors/door.routes.ts';
import { addEventRoutes } from './modules/events/event.routes.ts';
import { addFileRoutes } from './modules/files/file.routes.ts';
import { addHelplineRoutes } from './modules/helpline/helpline.routes.ts';
import { addImportRoutes } from './modules/imports/import.routes.ts';
import { addMoneyRoutes } from './modules/money/money.routes.ts';
import { addMessageRoutes } from './modules/messages/message.routes.ts';
import { addFailedJobRoutes } from './modules/jobs/failed-job.routes.ts';
import { addMemberRoutes } from './modules/organizations/member.routes.ts';
import {
  addOrganizationRoutes,
  addOwnOrganizationRoutes,
} from './modules/organizations/organization.routes.ts';
import { addPersonRoutes } from './modules/people/person.routes.ts';
import { addRunRoutes } from './modules/runs/run.routes.ts';
import { addScheduleRoutes } from './modules/schedule/schedule.routes.ts';
import { addStopRoutes } from './modules/stop-switch/stop-switch.routes.ts';
import { addTicketRoutes } from './modules/tickets/ticket.routes.ts';
import { addWatchRoutes } from './modules/watch/watch.routes.ts';
import { getMe } from './modules/users/user.service.ts';

const MINUTE_MS = 60_000;

/**
 * Everything under /api/v1. requireUser comes first, so a new route cannot forget it and
 * anonymous callers cannot make us parse their request bodies.
 */
export function createApiRouter(dependencies: AppDependencies): Router {
  const { auth, env, idempotency, jobs, payments, phone, rateLimiter, runner, voice } =
    dependencies;
  const router = Router();
  const connected = {
    email: createEmailSender(env) !== null,
    phone: phone !== null && voice.isConnected,
    payments: payments !== null,
  };
  router.use(auth.middleware, createRequireUser(auth));
  router.use(rateLimiter.limitPerUser('all', 240, MINUTE_MS));
  router.use(rateLimiter.limitPerUser('writes', 90, MINUTE_MS));
  router.use(express.json({ limit: '100kb' }));

  const user = userEndpoints({ router, idempotency });
  user.get('/me', { summary: 'Read my account', response: MeSchema }, ({ user: { id } }) =>
    getMe(id),
  );
  addOrganizationRoutes(user, auth);

  // One door for everything inside an organisation, so a new route cannot forget the check
  const inside = Router({ mergeParams: true });
  router.use('/orgs/:orgId', requireOrg, inside);
  const org = orgEndpoints({ router: inside, idempotency });
  addOwnOrganizationRoutes(org);
  addMemberRoutes(org);
  addPersonRoutes(org);
  addEventRoutes(org, jobs);
  addScheduleRoutes(org);
  addProposalRoutes(org, jobs, connected);
  addMessageRoutes(org, connected);
  addCallRoutes(org, voice);
  addTicketRoutes(org, jobs, connected.email);
  addDoorRoutes(org);
  addWatchRoutes(org);
  addContestRoutes(org);
  addMoneyRoutes(org, dependencies);
  addAttendeeRoutes(org);
  addRunRoutes(org, runner, voice);
  addHelplineRoutes(org, dependencies);
  addAccessKeyRoutes(org);
  addStopRoutes(org);
  addFileRoutes(org, dependencies);
  addImportRoutes(org, jobs);
  addAuditRoutes(org);
  addFailedJobRoutes(org, jobs);
  return router;
}
