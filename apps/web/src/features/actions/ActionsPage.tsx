import { can, type Role } from '@elswarm/shared';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmButton } from '@/components/ConfirmButton';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useFailedJobs, useRetryJob, useSetStopped, useStopState } from './api';

const showError = (error: Error) => toast.error(error.message);

function StopSwitch({ orgId, role }: { orgId: string; role: Role }) {
  const state = useStopState(orgId);
  const setStopped = useSetStopped(orgId);
  return (
    <section aria-labelledby="stop" className="space-y-3 rounded-lg border p-4">
      <h2 id="stop" className="display text-xl">
        Stop switch
      </h2>
      <QueryState query={state}>
        {({ organization, everywhere }) => (
          <>
            {everywhere && (
              <p role="status" className="font-medium">
                EL Swarm has stopped all actions for everybody. Nothing is sent or changed by a
                proposal until we start them again.
              </p>
            )}
            {organization ? (
              <>
                <p role="status" className="font-medium">
                  Actions of this organisation are stopped.
                </p>
                <p className="text-sm text-muted-foreground">
                  What was stopped stays stopped. Ask for it again after you allow actions.
                </p>
                {can(role, 'members:manage') ? (
                  <Button
                    disabled={setStopped.isPending}
                    onClick={() => setStopped.mutate(false, { onError: showError })}
                  >
                    Allow actions again
                  </Button>
                ) : (
                  <p>An owner or admin can allow them again.</p>
                )}
              </>
            ) : (
              <>
                <p>
                  Stops everything that was approved but has not happened yet, and every message
                  that is being sent at this moment.
                </p>
                <ConfirmButton
                  variant="destructive"
                  disabled={setStopped.isPending}
                  question="Stop all actions?"
                  consequence="Approved actions that wait will not happen, also not later. Messages that are already out cannot be called back."
                  action="Stop everything"
                  onConfirm={() => setStopped.mutate(true, { onError: showError })}
                >
                  Stop all actions
                </ConfirmButton>
              </>
            )}
          </>
        )}
      </QueryState>
    </section>
  );
}

function FailedJobs({ orgId }: { orgId: string }) {
  const failed = useFailedJobs(orgId);
  const retry = useRetryJob(orgId);
  return (
    <section aria-labelledby="failed" className="space-y-3">
      <h2 id="failed" className="display text-xl">
        What did not work
      </h2>
      <QueryState query={failed}>
        {(list) =>
          list.length === 0 ? (
            <p>Nothing has failed.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {list.map(({ id, label, problem, at }) => (
                <li key={id} className="flex flex-wrap items-center gap-3 p-4">
                  <span className="min-w-52 flex-1">
                    <span className="block font-medium">{label}</span>
                    <span className="block text-sm text-muted-foreground">
                      {problem} {new Date(at).toLocaleString()}
                    </span>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={retry.isPending}
                    onClick={() =>
                      retry.mutate(id, {
                        onSuccess: () => toast.success('We are trying it again'),
                        onError: showError,
                      })
                    }
                  >
                    Try again
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </section>
  );
}

export function ActionsPage() {
  const { orgId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ name, role }) => (
        <div className="space-y-8">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {name}
            </Link>
            <h1 className="display text-3xl">Actions</h1>
          </div>
          {can(role, 'agents:ask') ? (
            <StopSwitch orgId={orgId} role={role} />
          ) : (
            <p>Only people who can start actions can see this.</p>
          )}
          {can(role, 'jobs:manage') && <FailedJobs orgId={orgId} />}
        </div>
      )}
    </QueryState>
  );
}
