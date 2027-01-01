import { StopStateSchema } from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './stop-switch.service.ts';

const response = StopStateSchema;

export function addStopRoutes(route: OrgEndpoints): void {
  route.get(
    '/actions',
    { summary: 'See whether actions are stopped', allow: 'agents:ask', response },
    ({ org }) => service.getStopState(org.id),
  );
  // Everybody who can start something can stop everything. Starting again needs more.
  route.post(
    '/actions/stop',
    { summary: 'Stop all actions of this organisation', allow: 'agents:ask', response },
    ({ org }) => service.setStopped(org, true),
  );
  route.post(
    '/actions/resume',
    { summary: 'Allow actions again', allow: 'members:manage', response },
    ({ org }) => service.setStopped(org, false),
  );
}
