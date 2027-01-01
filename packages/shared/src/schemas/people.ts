import { z } from 'zod';
import { PaginatedSchema } from './api.ts';
import { PageQuerySchema } from './event.ts';
import { PersonSchema } from './person.ts';

export const PersonPageSchema = PaginatedSchema(PersonSchema);
/** `q` finds a part of a name or an address. */
export const PeopleQuerySchema = PageQuerySchema.extend({
  q: z
    .string()
    .trim()
    .max(100)
    // MongoDB refuses to search for a zero character
    .regex(/^\P{Cc}*$/u, 'This cannot be searched for')
    .default(''),
});
export type PeopleQuery = z.infer<typeof PeopleQuerySchema>;
