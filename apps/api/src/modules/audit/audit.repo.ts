import type { ClientSession } from 'mongoose';
import { AuditModel } from './audit.model.ts';

type Entry = {
  organizationId: string;
  actor: string;
  action: string;
  subjectId: string;
  details?: Record<string, unknown>;
};

/** Needs the transaction of the change it describes, so neither can exist without the other. */
export async function append(entry: Entry, session: ClientSession): Promise<void> {
  await AuditModel.create([entry], { session });
}
