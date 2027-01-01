import { z } from 'zod';

export const MeSchema = z.strictObject({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
});
export type Me = z.infer<typeof MeSchema>;
