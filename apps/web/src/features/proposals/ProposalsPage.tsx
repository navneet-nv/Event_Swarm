import { can, type Role } from '@elswarm/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/features/organizations/api';
import { useProposals } from './api';
import { ProposalCard } from './ProposalCard';

function Inbox({ orgId, role }: { orgId: string; role: Role }) {
  const [isWaiting, setWaiting] = useState(true);
  const proposals = useProposals(orgId, isWaiting ? 'pending' : null);
  return (
    <>
      <div role="group" aria-label="Show" className="flex gap-2">
        {[true, false].map((waiting) => (
          <Button
            key={String(waiting)}
            size="sm"
            variant={waiting === isWaiting ? 'default' : 'outline'}
            aria-pressed={waiting === isWaiting}
            onClick={() => setWaiting(waiting)}
          >
            {waiting ? 'Waiting' : 'All'}
          </Button>
        ))}
      </div>
      <QueryState query={proposals}>
        {({ pages }) => {
          const list = pages.flatMap(({ data }) => data);
          if (list.length === 0) {
            return <p>{isWaiting ? 'Nothing waits for a decision.' : 'Nothing yet.'}</p>;
          }
          return (
            <div className="space-y-4">
              {list.map((proposal) => (
                <ProposalCard
                  key={proposal.id}
                  orgId={orgId}
                  role={role}
                  proposalId={proposal.id}
                  known={proposal}
                />
              ))}
              {proposals.hasNextPage && (
                <Button variant="outline" onClick={() => void proposals.fetchNextPage()}>
                  Show older ones
                </Button>
              )}
            </div>
          );
        }}
      </QueryState>
    </>
  );
}

export function ProposalsPage() {
  const { orgId = '' } = useParams();
  const organization = useOrganization(orgId);
  return (
    <QueryState query={organization}>
      {({ name, role }) => (
        <div className="space-y-6">
          <div>
            <Link to={`/app/orgs/${orgId}`} className="text-sm text-muted-foreground underline">
              {name}
            </Link>
            <h1 className="display text-3xl">Approvals</h1>
            <p className="text-muted-foreground">
              Nothing that the assistant suggests happens before somebody says yes here.
            </p>
          </div>
          {can(role, 'agents:ask') ? (
            <Inbox orgId={orgId} role={role} />
          ) : (
            <p>Only people who can start actions can see this.</p>
          )}
        </div>
      )}
    </QueryState>
  );
}
