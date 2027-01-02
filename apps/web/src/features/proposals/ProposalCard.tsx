import { can, type Preview, type Proposal, type ProposalStatus, type Role } from '@elswarm/shared';
import { toast } from 'sonner';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSchedule } from '@/features/events/api';
import { describe } from '@/features/events/describe';
import { useDecide, useProposal } from './api';

const STATUS_TEXT: Record<ProposalStatus, string> = {
  pending: 'Waiting for you',
  approved: 'Approved, being done…',
  done: 'Done',
  failed: 'Did not work',
  stopped: 'Stopped',
  rejected: 'Rejected',
  replaced: 'Replaced by a newer one',
  expired: 'Out of date',
};

type Message = Extract<Preview, { kind: 'message.send_campaign' }>;
const people = (count: number) => (count === 1 ? '1 person' : `${count} people`);

/** What will arrive, as it will arrive, and who it will not reach. */
function MessagePreview({ preview }: { preview: Message }) {
  const { recipients, withoutAddress, unsubscribed, examples } = preview;
  const [first] = examples;
  return (
    <div className="space-y-3 text-sm">
      <p>
        An email to <strong>{people(recipients)}</strong>. Answers go to whoever approves it.
      </p>
      {withoutAddress.length > 0 && (
        <p>Without an address, so not reached: {withoutAddress.join(', ')}</p>
      )}
      {unsubscribed > 0 && <p>Left out, because they do not want emails: {unsubscribed}</p>}
      {first && (
        <div className="space-y-2 border-l-2 border-primary pl-3">
          <p className="text-muted-foreground">For example, to {first.name}:</p>
          <p className="font-medium">{first.subject}</p>
          <p className="break-words whitespace-pre-line">{first.text}</p>
        </div>
      )}
    </div>
  );
}

type Props = { orgId: string; role: Role; proposalId: string; known?: Proposal };

function Content({ orgId, role, proposal }: { orgId: string; role: Role; proposal: Proposal }) {
  const schedule = useSchedule(orgId, proposal.eventId);
  const decide = useDecide(orgId, proposal);
  const { status, preview, reason, history, problem } = proposal;
  const by = history[0]?.by;
  const mayDecide = status === 'pending' && can(role, 'messages:approve');
  const answer = (yes: boolean) =>
    decide.mutate(yes, { onError: (error) => toast.error(error.message) });
  return (
    <article
      aria-label={
        preview.kind === 'message.send_campaign' ? 'Suggested message' : 'Suggested change'
      }
      className="space-y-3 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {by?.kind === 'agent' ? 'Prepared by the assistant' : `Suggested by ${by?.name ?? ''}`}
        </p>
        <Badge variant={status === 'pending' ? 'default' : 'secondary'} role="status">
          {STATUS_TEXT[status]}
        </Badge>
      </div>
      {reason && <p>{reason}</p>}
      {preview.kind === 'message.send_campaign' && <MessagePreview preview={preview} />}
      {preview.kind === 'schedule.apply_changes' && (
        <QueryState query={schedule}>
          {({ event, rooms }) => (
            <ul className="space-y-3 text-sm">
              {preview.changes.map(({ before, after }, number) => (
                <li key={number} className="space-y-1 border-l-2 border-primary pl-3">
                  <p>
                    <strong>Before:</strong> {describe(before, event, rooms)}
                  </p>
                  <p>
                    <strong>After:</strong> {after ? describe(after, event, rooms) : 'Deleted'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      )}
      {problem && <p className="text-sm">{problem}</p>}
      {mayDecide && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={decide.isPending} onClick={() => answer(true)}>
            {preview.kind === 'message.send_campaign'
              ? `Send to ${people(preview.recipients)}`
              : 'Approve'}
          </Button>
          <Button variant="outline" disabled={decide.isPending} onClick={() => answer(false)}>
            Reject
          </Button>
        </div>
      )}
      {status === 'pending' && !mayDecide && (
        <p className="text-sm">Somebody who plans events has to decide about this.</p>
      )}
    </article>
  );
}

/** What would change, and the two buttons. The same card in the chat and in the inbox. */
export function ProposalCard({ orgId, role, proposalId, known }: Props) {
  const query = useProposal(orgId, proposalId, known);
  return (
    <QueryState query={query}>
      {(proposal) => <Content orgId={orgId} role={role} proposal={proposal} />}
    </QueryState>
  );
}
