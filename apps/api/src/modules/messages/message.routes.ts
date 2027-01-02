import {
  CampaignPageSchema,
  DeliveryPageSchema,
  DeliveryQuerySchema,
  MessageStatusSchema,
  PageQuerySchema,
} from '@elswarm/shared';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './campaign.service.ts';

const allow = 'event:edit';

export function addMessageRoutes(route: OrgEndpoints, hasEmail: boolean): void {
  route.get(
    '/messages/status',
    { summary: 'See whether messages can be sent', allow, response: MessageStatusSchema },
    () => Promise.resolve({ email: hasEmail }),
  );
  route.get(
    '/events/:eventId/campaigns',
    {
      summary: 'List the messages of an event with how many arrived',
      allow,
      query: PageQuerySchema,
      response: CampaignPageSchema,
    },
    ({ org, params, query }) => service.listCampaigns(org, params.eventId, query),
  );
  route.get(
    '/campaigns/:campaignId/deliveries',
    {
      summary: 'List what happened to a message for each person',
      allow,
      query: DeliveryQuerySchema,
      response: DeliveryPageSchema,
    },
    ({ org, params, query }) => service.listDeliveries(org, params.campaignId, query),
  );
}
