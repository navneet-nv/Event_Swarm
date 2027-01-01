import { z } from 'zod';
import { EmailSchema } from './member.ts';

const name = z.string().trim().min(1, 'Give a name').max(300);
/** Kept as it was typed. Only the characters of a phone number are allowed. */
const phone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s().-]{6,25}$/, 'This is not a phone number');
const version = z.number().int().min(1);

const fields = { name, email: EmailSchema.nullable(), phone: phone.nullable() };
export const CreatePersonSchema = z.strictObject({
  name,
  email: fields.email.default(null),
  phone: fields.phone.default(null),
});
export type CreatePerson = z.infer<typeof CreatePersonSchema>;
export const UpdatePersonSchema = z.strictObject(fields).partial().extend({ version });
export type UpdatePerson = z.infer<typeof UpdatePersonSchema>;

export const PersonSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  version,
});
export type Person = z.infer<typeof PersonSchema>;

/** What somebody does in a session. An audience such as "All teams" is not a person. */
export const PARTS = ['speaker', 'host', 'judge', 'mentor'] as const;
export type Part = (typeof PARTS)[number];
