import {
  can,
  formatPaise,
  type Preview,
  type Proposal,
  type ProposalStatus,
  type Role,
} from '@elswarm/shared';
import { toast } from 'sonner';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PracticeCall } from '@/features/calls/PracticeCall';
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

type Calls = Extract<Preview, { kind: 'phone.start_calls' }>;
/** Who is called, what they hear first, and a way to hear it before. */
function CallsPreview({
  orgId,
  proposal,
  preview,
}: {
  orgId: string;
  proposal: Proposal;
  preview: Calls;
}) {
  const { people: list, withoutNumber, refused, opening } = preview;
  return (
    <div className="space-y-3 text-sm">
      <p>
        An AI voice calls <strong>{people(list.length)}</strong>:{' '}
        {list.map(({ name, number }) => `${name} (${number})`).join(', ')}
      </p>
      {withoutNumber.length > 0 && (
        <p>Without a number that has a country code, so not called: {withoutNumber.join(', ')}</p>
      )}
      {refused > 0 && <p>Left out, because they do not want calls: {refused}</p>}
      <div className="space-y-2 border-l-2 border-primary pl-3">
        <p className="text-muted-foreground">{list[0]?.name} hears first:</p>
        <p className="break-words">{opening}</p>
      </div>
      {proposal.status === 'pending' && <PracticeCall orgId={orgId} proposalId={proposal.id} />}
    </div>
  );
}

type Refund = Extract<Preview, { kind: 'payment.refund' }>;
function RefundPreview({ preview }: { preview: Refund }) {
  const { name, ticket, paidPaise, refundedPaise, amountPaise, cancelTicket } = preview;
  return (
    <div className="space-y-1 text-sm">
      <p>
        <strong>{formatPaise(amountPaise)}</strong> back to {name} ({ticket})
      </p>
      <p>
        Paid: {formatPaise(paidPaise)}
        {refundedPaise > 0 && `. Given back before: ${formatPaise(refundedPaise)}`}
      </p>
      <p>
        {cancelTicket
          ? 'The ticket is cancelled and its place is free.'
          : 'The ticket stays valid.'}
      </p>
    </div>
  );
}

const LABELS: Record<Preview['kind'], string> = {
  'schedule.apply_changes': 'Suggested change',
  'message.send_campaign': 'Suggested message',
  'phone.start_calls': 'Suggested calls',
  'payment.refund': 'Suggested refund',
};
/** The button says what happens, so that nobody has to guess what "Approve" means here. */
function approvalOf(preview: Preview): string {
  switch (preview.kind) {
    case 'message.send_campaign':
      return `Send to ${people(preview.recipients)}`;
    case 'phone.start_calls':
      return `Call ${people(preview.people.length)}`;
    case 'payment.refund':
      return `Give back ${formatPaise(preview.amountPaise)}`;
    case 'schedule.apply_changes':
      return 'Approve';
  }
}

type Props = { orgId: string; role: Role; proposalId: string; known?: Proposal };

function Content({ orgId, role, proposal }: { orgId: string; role: Role; proposal: Proposal }) {
  const schedule = useSchedule(orgId, proposal.eventId);
  const decide = useDecide(orgId, proposal);
  const { status, preview, reason, history, problem } = proposal;
  const by = history[0]?.by;
  const isMoney = preview.kind === 'payment.refund';
  const mayDecide =
    status === 'pending' && can(role, isMoney ? 'money:approve' : 'messages:approve');
  const answer = (yes: boolean) =>
    decide.mutate(yes, { onError: (error) => toast.error(error.message) });
  return (
    <article aria-label={LABELS[preview.kind]} className="space-y-3 rounded-lg border p-4">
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
      {preview.kind === 'payment.refund' && <RefundPreview preview={preview} />}
      {preview.kind === 'phone.start_calls' && (
        <CallsPreview orgId={orgId} proposal={proposal} preview={preview} />
      )}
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
            {approvalOf(preview)}
          </Button>
          <Button variant="outline" disabled={decide.isPending} onClick={() => answer(false)}>
            Reject
          </Button>
        </div>
      )}
      {status === 'pending' && !mayDecide && (
        <p className="text-sm">
          {isMoney
            ? 'An owner or somebody from finance has to decide about this.'
            : 'Somebody who plans events has to decide about this.'}
        </p>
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
