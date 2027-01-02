import {
  CallListPageSchema,
  CallSchema,
  CallTalkSchema,
  PageQuerySchema,
  VoiceTicketSchema,
} from '@elswarm/shared';
import { z } from 'zod';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { badRequest } from '../../lib/errors.ts';
import type { VoiceServer } from '../../voice/voice-server.ts';
import { getProposal } from '../approvals/proposal.service.ts';
import * as service from './call.service.ts';

const allow = 'event:edit';

export function addCallRoutes(route: OrgEndpoints, voice: VoiceServer): void {
  route.get(
    '/events/:eventId/call-lists',
    {
      summary: 'List the calls of an event with their results, newest first',
      allow,
      query: PageQuerySchema,
      response: CallListPageSchema,
    },
    ({ org, params, query }) => service.listCallLists(org, params.eventId, query),
  );
  route.get(
    '/call-lists/:listId/calls',
    {
      summary: 'List what each person answered',
      allow,
      response: z.strictObject({ data: z.array(CallSchema) }),
    },
    ({ org, params }) => service.listCalls(org, params.listId),
  );
  route.get(
    '/calls/:callId/talk',
    { summary: 'Read what was said on the phone', allow, response: CallTalkSchema },
    ({ org, params }) => service.readTalk(org, params.callId),
  );
  route.post(
    '/proposals/:proposalId/practice',
    {
      summary: 'Get an address for hearing a call in the browser before it is approved',
      allow,
      response: VoiceTicketSchema,
      notRepeatable: 'An address is only good for one minute',
    },
    async ({ org, params: { proposalId } }) => {
      const { action, eventId } = await getProposal(org, proposalId);
      if (action.kind !== 'phone.start_calls') throw badRequest('This is not a phone call.');
      const { language } = action;
      return voice.createTicket(org, eventId, { conversationId: null, language }, { proposalId });
    },
  );
}
