import { z } from 'zod';
import { ROLES } from '../permissions.ts';

export const CreateOrganizationSchema = z.strictObject({
  name: z.string().trim().min(1, 'Give it a name').max(200),
});
export type CreateOrganization = z.infer<typeof CreateOrganizationSchema>;

export const OrganizationSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /** The role of the person who asks. */
  role: z.enum(ROLES),
  createdAt: z.iso.datetime(),
});
export type Organization = z.infer<typeof OrganizationSchema>;
export const OrganizationListSchema = z.strictObject({ data: z.array(OrganizationSchema) });
