import { can } from '@elswarm/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { QueryState } from '@/components/QueryState';
import { useSchedule } from '@/features/events/api';
import { useOrganization } from '@/features/organizations/api';
import { ProposalCard } from '@/features/proposals/ProposalCard';
import { useAiStatus } from './api';
import { Chat } from './Chat';

const EXAMPLES = [
  'What is on tomorrow morning?',
  'Are there any clashes in the schedule?',
  'The opening is 30 minutes late',
];

export function AssistantPage() {
  const { orgId = '', eventId = '' } = useParams();
  const [query] = useSearchParams();
  // From a page that noticed a problem. It is only written down, and never sent by itself.
  const ask = (query.get('ask') ?? '').slice(0, 2000);
  const organization = useOrganization(orgId);
  const schedule = useSchedule(orgId, eventId);
  const status = useAiStatus(orgId);
  const cache = useQueryClient();
  const refreshProposals = useCallback(
    () => void cache.invalidateQueries({ queryKey: ['orgs', orgId, 'proposals', 'list'] }),
    [cache, orgId],
  );
  return (
    <QueryState query={schedule}>
      {() => (
        <div className="space-y-6">
          <div>
            <h1 className="display text-3xl">Assistant</h1>
            <p className="text-muted-foreground">
              It reads the schedule and prepares changes. You decide about each of them. AI can make
              mistakes. You can also{' '}
              <Link to="../connect" relative="path" className="underline">
                connect another AI app
              </Link>
              .
            </p>
          </div>
          <QueryState query={organization}>
            {({ role }) =>
              can(role, 'agents:ask') ? (
                <QueryState query={status}>
                  {({ assistant, voice }) =>
                    assistant ? (
                      <Chat
                        key={`${eventId}${ask}`}
                        draft={ask}
                        place={`/orgs/${orgId}/events/${eventId}`}
                        hasVoice={voice}
                        intro="Ask about this event, or say what should change. For example:"
                        examples={EXAMPLES}
                        onDone={refreshProposals}
                        renderProposal={(proposalId) => (
                          <ProposalCard orgId={orgId} role={role} proposalId={proposalId} />
                        )}
                      />
                    ) : (
                      <p>
                        No AI model is connected to this server, so the assistant cannot answer.
                        Everything else works, and you can change the schedule by hand.
                      </p>
                    )
                  }
                </QueryState>
              ) : (
                <p>Your role does not allow you to use the assistant.</p>
              )
            }
          </QueryState>
        </div>
      )}
    </QueryState>
  );
}
