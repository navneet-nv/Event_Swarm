import { z } from 'zod';
import { PaginatedSchema } from './api.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = ['csv', 'xlsx', 'pdf', 'jpg', 'png'] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** What the name promises. Whether it is true is checked later, from the content. */
export const fileTypeOf = (name: string): FileType | null => {
  const small = name.toLowerCase().replace(/\.jpeg$/, '.jpg');
  return FILE_TYPES.find((type) => small.endsWith(`.${type}`)) ?? null;
};

export const CreateFileSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(5)
    .max(200)
    .regex(/^\P{Cc}*$/u, 'This name has characters that cannot be shown')
    .refine(
      (name) => fileTypeOf(name) !== null,
      'Only CSV, Excel (.xlsx), PDF, JPEG and PNG files',
    ),
  /** In bytes. Exactly as many have to arrive. */
  size: z
    .number()
    .int()
    .min(1, 'This file is empty')
    .max(MAX_FILE_BYTES, 'This file is larger than 10 MB'),
});
export type CreateFile = z.infer<typeof CreateFileSchema>;

export const FILE_STATUSES = [
  /** For its content. */
  'waiting',
  'checking',
  /** Only now it can be used. */
  'ready',
  'refused',
] as const;
export const StoredFileSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  type: z.enum(FILE_TYPES),
  size: z.number().int(),
  status: z.enum(FILE_STATUSES),
  /** Why it was refused. */
  problem: z.string().nullable(),
  /** False when no virus scanner is connected. */
  isScanned: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type StoredFile = z.infer<typeof StoredFileSchema>;
export const StoredFilePageSchema = PaginatedSchema(StoredFileSchema);

/** An address that works without signing in, for a few minutes. */
export const FileLinkSchema = z.strictObject({
  /** Behind the address of the API, such as /uploads/abc. */
  path: z.string(),
  expiresAt: z.iso.datetime(),
});
export type FileLink = z.infer<typeof FileLinkSchema>;
export const CreatedFileSchema = z.strictObject({
  file: StoredFileSchema,
  /** Send the content here with PUT. */
  upload: FileLinkSchema,
});
export type CreatedFile = z.infer<typeof CreatedFileSchema>;
