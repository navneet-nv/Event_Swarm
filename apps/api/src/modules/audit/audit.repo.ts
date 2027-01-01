import type { ClientSession } from 'mongoose';
import { startingAfter, type Page } from '../../lib/page.ts';
import { AuditModel, type AuditDoc } from './audit.model.ts';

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

/** Newest first. */
export async function list(
  organizationId: string,
  subjectId: string | undefined,
  page: Page,
): Promise<AuditDoc[]> {
  return AuditModel.find({
    organizationId,
    ...(subjectId && { subjectId }),
    ...startingAfter<AuditDoc>('at', page.after, 'down'),
  })
    .sort({ at: -1, _id: -1 })
    .limit(page.limit)
    .lean<AuditDoc[]>();
}

/** The usual case: somebody in an organisation changed one thing. */
export async function record(
  { id, userId }: { id: string; userId: string },
  action: string,
  subject: { toString(): string },
  session: ClientSession,
  details?: Record<string, unknown>,
): Promise<void> {
  await append(
    {
      organizationId: id,
      actor: userId,
      action,
      subjectId: subject.toString(),
      ...(details && { details }),
    },
    session,
  );
}
