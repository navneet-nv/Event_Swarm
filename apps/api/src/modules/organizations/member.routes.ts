import { CreateInvitationSchema, UpdateMemberSchema } from '@elswarm/shared';
import { Router } from 'express';
import { z } from 'zod';
import { currentOrg, requirePermission } from '../../middleware/require-org.ts';
import { validate, validated } from '../../middleware/validate.ts';
import * as invitations from './invitation.service.ts';
import * as members from './member.service.ts';

const id = z.string().regex(/^[0-9a-f]{24}$/);
const schemas = {
  member: { params: z.object({ orgId: id, userId: id }) },
  updateMember: { params: z.object({ orgId: id, userId: id }), body: UpdateMemberSchema },
  invite: { body: CreateInvitationSchema },
  invitation: { params: z.object({ orgId: id, invitationId: id }) },
};

/** Who belongs to an organisation. requireOrg has already checked the membership. */
export function createMemberRouter(): Router {
  const router = Router({ mergeParams: true });
  const manage = requirePermission('members:manage');

  router.get('/members', manage, async (req, res) => {
    res.json({ data: await members.listMembers(currentOrg(req)) });
  });
  router.patch('/members/:userId', manage, validate(schemas.updateMember), async (req, res) => {
    const { params, body } = validated(req, schemas.updateMember);
    res.json(await members.updateMember(currentOrg(req), params.userId, body));
  });
  router.delete('/members/:userId', manage, validate(schemas.member), async (req, res) => {
    const { params } = validated(req, schemas.member);
    await members.removeMember(currentOrg(req), params.userId);
    res.status(204).end();
  });
  // Leaving needs no permission
  router.delete('/membership', async (req, res) => {
    await members.leave(currentOrg(req));
    res.status(204).end();
  });

  router.get('/invitations', manage, async (req, res) => {
    res.json({ data: await invitations.listInvitations(currentOrg(req)) });
  });
  // Without idempotency on purpose: it would keep the answer, and with it the link, in Redis for a
  // day. Repeating is safe anyway, because a new invitation replaces the one before.
  router.post('/invitations', manage, validate(schemas.invite), async (req, res) => {
    const { body } = validated(req, schemas.invite);
    res.status(201).json(await invitations.createInvitation(currentOrg(req), body));
  });
  router.delete(
    '/invitations/:invitationId',
    manage,
    validate(schemas.invitation),
    async (req, res) => {
      const { params } = validated(req, schemas.invitation);
      await invitations.revokeInvitation(currentOrg(req), params.invitationId);
      res.status(204).end();
    },
  );
  return router;
}
