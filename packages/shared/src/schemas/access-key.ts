import { z } from 'zod';

export const ACCESS_KEY_DAYS = 90;
export const MAX_ACCESS_KEYS = 10;

/** Lets another AI app read one event and prepare changes, in the name of one person. */
export const CreateAccessKeySchema = z.strictObject({
  /** Which app it is for, so that one can be taken back without the others. */
  name: z
    .string()
    .trim()
    .min(1, 'Give it a name')
    .max(60)
    .regex(/^\P{Cc}*$/u, 'This name has characters that cannot be shown'),
});
export type CreateAccessKey = z.infer<typeof CreateAccessKeySchema>;

export const AccessKeySchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  expiresAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type AccessKey = z.infer<typeof AccessKeySchema>;
export const AccessKeyListSchema = z.strictObject({ data: z.array(AccessKeySchema) });
/** The key itself is shown once and never again. */
export const CreatedAccessKeySchema = AccessKeySchema.extend({ key: z.string() });
export type CreatedAccessKey = z.infer<typeof CreatedAccessKeySchema>;
