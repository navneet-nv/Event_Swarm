import { z } from 'zod';
import { ROLES } from '../permissions.ts';

/** Members and open invitations together. Every list stays complete on one page. */
export const MAX_MEMBERS = 200;
export const INVITATION_DAYS = 7;

/** One form for every address, so that the same one is never stored twice. */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('This is not an email address'));

const role = z.enum(ROLES);
const version = z.number().int().min(1);

export const MemberSchema = z.strictObject({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  role,
  version,
  joinedAt: z.iso.datetime(),
});
export type Member = z.infer<typeof MemberSchema>;
export const MemberListSchema = z.strictObject({ data: z.array(MemberSchema) });

export const UpdateMemberSchema = z.strictObject({ role, version });
export type UpdateMember = z.infer<typeof UpdateMemberSchema>;

export const CreateInvitationSchema = z.strictObject({ email: EmailSchema, role });
export type CreateInvitation = z.infer<typeof CreateInvitationSchema>;

export const InvitationSchema = z.strictObject({
  id: z.string(),
  email: z.string(),
  role,
  expiresAt: z.iso.datetime(),
  isExpired: z.boolean(),
});
export type Invitation = z.infer<typeof InvitationSchema>;
export const InvitationListSchema = z.strictObject({ data: z.array(InvitationSchema) });

/** Only the answer to creating it has the token. Nobody can read it again, not even us. */
export const CreatedInvitationSchema = InvitationSchema.extend({ token: z.string() });
export type CreatedInvitation = z.infer<typeof CreatedInvitationSchema>;

/** The organisation's ID, then 32 random bytes. */
export const InvitationTokenSchema = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{24}\.[\w-]{43}$/, 'This is not an invitation'),
});

export const InvitationPreviewSchema = z.strictObject({
  organizationId: z.string(),
  organizationName: z.string(),
  role,
});
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;
