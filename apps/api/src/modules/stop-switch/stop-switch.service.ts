import type { StopState } from '@elswarm/shared';
import { inTransaction } from '../../lib/db.ts';
import { conflict } from '../../lib/errors.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { EVERYWHERE, stopId } from './stop-switch.model.ts';
import * as stops from './stop-switch.repo.ts';

export async function getStopState(organizationId: string): Promise<StopState> {
  const found = new Set((await stops.findFor(organizationId)).map(({ _id }) => _id));
  return {
    organization: found.has(stopId(organizationId)),
    everywhere: found.has(EVERYWHERE),
  };
}

/** Call it directly before every effect. Throws while the switch is on. */
export async function requireNotStopped(organizationId: string): Promise<void> {
  const { organization, everywhere } = await getStopState(organizationId);
  if (everywhere) {
    throw conflict('actions-stopped', 'All actions are stopped for everybody at the moment.');
  }
  if (organization) {
    throw conflict(
      'actions-stopped',
      'Actions are stopped. An owner or admin can start them again.',
    );
  }
}

export async function setStopped(org: OrgContext, stopped: boolean): Promise<StopState> {
  await inTransaction(async (session) => {
    const changed = await stops.set(stopId(org.id), stopped, org.userId, session);
    if (!changed) return;
    await audit.record(org, stopped ? 'actions.stopped' : 'actions.resumed', org.id, session);
  });
  return getStopState(org.id);
}

/** For whoever runs EL Swarm, through scripts/stop-switch.ts. No address on the internet does this. */
export async function setStoppedEverywhere(stopped: boolean, by: string): Promise<boolean> {
  return stops.set(EVERYWHERE, stopped, by);
}
