import type {
  CheckImport,
  CreateImport,
  Import,
  ImportRow,
  ImportRowQuery,
  PageQuery,
} from '@elswarm/shared';
import { Types } from 'mongoose';
import type { JobSender } from '../../jobs/job-sender.ts';
import { inTransaction } from '../../lib/db.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import * as events from '../events/event.repo.ts';
import * as files from '../files/file.repo.ts';
import { requireColumns } from './columns.ts';
import type { ImportDoc, ImportRowDoc } from './import.models.ts';
import * as imports from './import.repo.ts';

const UNDO_MS = 24 * 60 * 60 * 1000;

function undoUntil({ status, doneAt, counts }: ImportDoc): Date | null {
  if (status !== 'done' || !doneAt || counts.new + counts.changed === 0) return null;
  const until = new Date(doneAt.getTime() + UNDO_MS);
  return until > new Date() ? until : null;
}

const toImport = (doc: ImportDoc): Import => ({
  id: doc._id.toString(),
  kind: doc.kind,
  eventId: doc.eventId?.toString() ?? null,
  fileName: doc.fileName,
  status: doc.status,
  problem: doc.problem,
  header: doc.header,
  examples: doc.examples,
  columns: doc.columns,
  isDayFirst: doc.isDayFirst,
  counts: doc.counts,
  kept: doc.kept,
  undoUntil: undoUntil(doc)?.toISOString() ?? null,
  createdAt: doc.createdAt.toISOString(),
});

const ask = (jobs: JobSender, { _id, organizationId, round }: ImportDoc) =>
  jobs.addOrLater('import.step', {
    organizationId: organizationId.toString(),
    importId: _id.toString(),
    round,
  });

async function requireImport(org: OrgContext, importId: string): Promise<ImportDoc> {
  const found = await imports.find(org.id, importId);
  if (!found) throw notFound();
  return found;
}

export async function createImport(
  org: OrgContext,
  { fileId, kind, eventId }: CreateImport,
  jobs: JobSender,
): Promise<Import> {
  const file = await files.find(org.id, fileId);
  if (!file || (eventId && !(await events.findEvent(org.id, eventId)))) throw notFound();
  if (file.status !== 'ready') throw conflict('not-ready', 'This file cannot be used (yet).');
  const created = await inTransaction(async (session) => {
    const values = { organizationId: org.id, fileId, fileName: file.name, kind, eventId };
    const doc = await imports.insert({ ...values, by: org.userId }, session);
    await audit.record(org, 'import.created', doc._id, session, { kind });
    return doc;
  });
  await ask(jobs, created);
  return toImport(created);
}

export async function getImport(org: OrgContext, importId: string): Promise<Import> {
  return toImport(await requireImport(org, importId));
}

export async function listRows(org: OrgContext, importId: string, query: ImportRowQuery) {
  const doc = await requireImport(org, importId);
  const { docs, nextCursor } = await readPage(
    query as PageQuery,
    (row: ImportRowDoc) => new Date(row.number),
    (page) => imports.listRows(imports.rowsOf(doc), query, page),
  );
  const data = docs.map(({ _id, number, cells, state, reason }): ImportRow => ({
    id: _id.toString(),
    number,
    cells,
    state,
    reason,
  }));
  return { data, nextCursor };
}

/** Moves it to a working state and asks for the job that does the work. */
async function startStep(
  org: OrgContext,
  doc: ImportDoc,
  to: 'checking' | 'applying' | 'undoing',
  jobs: JobSender,
  changes: Partial<Pick<ImportDoc, 'columns' | 'isDayFirst'>> = {},
): Promise<Import> {
  const moved = await imports.move(doc, to, {
    ...changes,
    problem: null,
    round: doc.round + 1,
    by: new Types.ObjectId(org.userId),
  });
  if (!moved) throw conflict('already-running', 'Somebody else just did this. Look at it again.');
  await ask(jobs, moved);
  return toImport(moved);
}

export async function checkImport(
  org: OrgContext,
  importId: string,
  { columns, isDayFirst }: CheckImport,
  jobs: JobSender,
): Promise<Import> {
  const doc = await requireImport(org, importId);
  if (doc.status !== 'matching' && doc.status !== 'checked') {
    throw conflict('wrong-step', 'The columns cannot be changed at this step.');
  }
  requireColumns(doc.kind, doc.header, columns);
  return startStep(org, doc, 'checking', jobs, { columns, isDayFirst });
}

export async function applyImport(
  org: OrgContext,
  importId: string,
  jobs: JobSender,
): Promise<Import> {
  const doc = await requireImport(org, importId);
  if (doc.status !== 'checked') throw conflict('wrong-step', 'Check the rows first.');
  if (doc.counts.new + doc.counts.changed === 0) {
    throw conflict('nothing-to-do', 'There is nothing new in this file.');
  }
  return startStep(org, doc, 'applying', jobs);
}

export async function undoImport(
  org: OrgContext,
  importId: string,
  jobs: JobSender,
): Promise<Import> {
  const doc = await requireImport(org, importId);
  if (!undoUntil(doc)) throw conflict('too-late', 'This import cannot be undone (any more).');
  return startStep(org, doc, 'undoing', jobs);
}
