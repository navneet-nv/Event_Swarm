import { z } from 'zod';
import { PaginatedSchema } from './api.ts';

/** Background work that was tried several times and did not work. */
export const FailedJobSchema = z.strictObject({
  id: z.string(),
  /** What it was for, in words. */
  label: z.string(),
  problem: z.string(),
  at: z.iso.datetime(),
});
export type FailedJob = z.infer<typeof FailedJobSchema>;
export const FailedJobPageSchema = PaginatedSchema(FailedJobSchema);
