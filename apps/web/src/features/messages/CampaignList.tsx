import type { Campaign, Delivery } from '@elswarm/shared';
import { useState } from 'react';
import { QueryState } from '@/components/QueryState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCampaigns, useDeliveries } from './api';

const STATUS_TEXT: Record<Campaign['status'], string> = {
  sending: 'Being sent…',
  finished: 'Finished',
  stopped: 'Stopped, because too many could not be delivered',
};
const DELIVERY_TEXT: Record<Delivery['status'], string> = {
  pending: 'Waiting',
  attempting: 'Being sent',
  sent: 'Sent',
  delivered: 'Arrived',
  failed: 'Not delivered',
  unknown: 'Not known',
  cancelled: 'Not sent',
};

/** Only what we know: "sent" is what the service took, "arrived" what the mailbox took. */
function summary({ counts }: Campaign): string {
  const number = (...names: Delivery['status'][]) =>
    names.reduce((sum, name) => sum + (counts[name] ?? 0), 0);
  const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const parts: [count: number, text: string][] = [
    [number('delivered'), 'known to have arrived'],
    [number('pending', 'attempting'), 'waiting'],
    [number('failed'), 'not delivered'],
    [number('unknown'), 'not known'],
    [number('cancelled'), 'not sent'],
  ];
  const more = parts.filter(([count]) => count > 0).map(([count, text]) => `${count} ${text}`);
  return [`Sent to ${number('sent', 'delivered')} of ${all}`, ...more].join(', ');
}

function Deliveries({ orgId, campaign }: { orgId: string; campaign: Campaign }) {
  const deliveries = useDeliveries(orgId, campaign.id, campaign.status === 'sending');
  return (
    <QueryState query={deliveries}>
      {({ pages }) => (
        <>
          <ul aria-label={`Who got “${campaign.subject}”`} className="space-y-1 text-sm">
            {pages
              .flatMap(({ data }) => data)
              .map(({ id, name, status, problem }) => (
                <li key={id} className="flex flex-wrap gap-x-3">
                  <span className="min-w-40">{name}</span>
                  <span className="text-muted-foreground">
                    {DELIVERY_TEXT[status]}
                    {problem && `: ${problem}`}
                  </span>
                </li>
              ))}
          </ul>
          {deliveries.hasNextPage && (
            <Button variant="outline" size="sm" onClick={() => void deliveries.fetchNextPage()}>
              Show more
            </Button>
          )}
        </>
      )}
    </QueryState>
  );
}

function CampaignRow({ orgId, campaign }: { orgId: string; campaign: Campaign }) {
  const [isOpen, setOpen] = useState(false);
  const { subject, status, createdAt } = campaign;
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-52 flex-1">
          <span className="block font-medium">{subject}</span>
          <span className="block text-sm text-muted-foreground">
            {new Date(createdAt).toLocaleString()}. {summary(campaign)}
          </span>
        </span>
        <Badge variant={status === 'sending' ? 'default' : 'secondary'}>
          {STATUS_TEXT[status]}
        </Badge>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={isOpen}
          aria-label={`Who got it: ${subject}`}
          onClick={() => setOpen(!isOpen)}
        >
          Who got it?
        </Button>
      </div>
      {isOpen && <Deliveries orgId={orgId} campaign={campaign} />}
    </li>
  );
}

/** What was sent, and what really happened to it. */
export function CampaignList({ orgId, eventId }: { orgId: string; eventId: string }) {
  const campaigns = useCampaigns(orgId, eventId);
  return (
    <QueryState query={campaigns}>
      {({ pages }) => {
        const list = pages.flatMap(({ data }) => data);
        if (list.length === 0) return <p>Nothing was sent yet.</p>;
        return (
          <div className="space-y-4">
            <ul aria-label="Sent messages" className="divide-y rounded-lg border">
              {list.map((campaign) => (
                <CampaignRow key={campaign.id} orgId={orgId} campaign={campaign} />
              ))}
            </ul>
            {campaigns.hasNextPage && (
              <Button variant="outline" onClick={() => void campaigns.fetchNextPage()}>
                Show older ones
              </Button>
            )}
          </div>
        );
      }}
    </QueryState>
  );
}
