import type { ImportStatus } from '@elswarm/shared';
import type { JobData } from '../../jobs/jobs.ts';
import { inTransaction } from '../../lib/db.ts';
import { AppError, conflict, notFound } from '../../lib/errors.ts';
import { runInThread, ThreadLimitError } from '../../lib/thread.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import type { FileStorage } from '../files/file-storage.ts';
import * as files from '../files/file.repo.ts';
import { findRole } from '../organizations/membership.repo.ts';
import { suggestColumns } from './columns.ts';
import type { ImportDoc } from './import.models.ts';
import * as imports from './import.repo.ts';
import { applyPeople, checkPeople, undoPeople } from './people-import.ts';
import type { Table } from './read-table.ts';
import { applySchedule, checkSchedule, undoSchedule } from './schedule-import.ts';

/** Small, because the API may run in the same process, and everybody else waits for each part. */
const ROWS_AT_ONCE = 200;
const EXAMPLES = 3;

/** Where it goes back to when a step is refused, so that the person can do something about it. */
const BACK: Partial<Record<ImportStatus, ImportStatus>> = {
  reading: 'failed',
  checking: 'matching',
  applying: 'checked',
  undoing: 'done',
};

async function askerOf(doc: ImportDoc): Promise<OrgContext> {
  const [id, userId] = [doc.organizationId.toString(), doc.by.toString()];
  const role = await findRole(id, userId);
  if (!role) throw conflict('not-a-member', 'The person who asked for this has left.');
  return { id, userId, role };
}

async function readFile(doc: ImportDoc, storage: FileStorage): Promise<void> {
  const file = await files.find(doc.organizationId.toString(), doc.fileId.toString());
  if (!file?.storageKey) throw notFound('The file does not exist any more.');
  const input = { type: file.type, content: await storage.get(file.storageKey) };
  let answer: { table: Table } | { problem: string };
  try {
    answer = await runInThread('read-table', input, { timeoutMs: 30_000, memoryMb: 512 });
  } catch (error) {
    if (!(error instanceof ThreadLimitError)) throw error;
    answer = { problem: 'This file is too complicated to read.' };
  }
  if ('problem' in answer) throw conflict('bad-file', answer.problem);
  const { header, rows } = answer.table;
  const scope = imports.rowsOf(doc, doc.round);
  await imports.writeRows(
    scope,
    rows.map((cells, n) => ({ number: n + 1, cells })),
  );
  const examples = rows.slice(0, EXAMPLES);
  await imports.move(doc, 'matching', {
    header,
    examples,
    columns: suggestColumns(doc.kind, header, examples),
    rowRound: doc.round,
  });
}

async function check(doc: ImportDoc): Promise<void> {
  const before = await imports.allRows(imports.rowsOf(doc));
  const verdicts = await (doc.kind === 'people' ? checkPeople : checkSchedule)(doc, before);
  // Next to the old rows and not over them: a worker that dies here has lost nothing
  const scope = imports.rowsOf(doc, doc.round);
  await imports.writeRows(scope, verdicts);
  const { states } = await imports.countRows(scope);
  await imports.move(doc, 'checked', { counts: states, rowRound: doc.round });
  await imports.dropOtherRounds(scope);
}

async function apply(doc: ImportDoc): Promise<void> {
  const org = await askerOf(doc);
  if (doc.kind === 'people') {
    while (await inTransaction((session) => applyPeople(doc, ROWS_AT_ONCE, session)));
  }
  await inTransaction(async (session) => {
    const scheduleVersion = doc.kind === 'schedule' ? await applySchedule(doc, org, session) : null;
    const { states } = await imports.countRows(imports.rowsOf(doc), session);
    const changes = { counts: states, doneAt: new Date(), scheduleVersion };
    if (!(await imports.move(doc, 'done', changes, session))) return;
    await audit.record(org, 'import.applied', doc._id, session, { ...states });
  });
}

async function undo(doc: ImportDoc): Promise<void> {
  const org = await askerOf(doc);
  if (doc.kind === 'people') {
    while (await inTransaction((session) => undoPeople(doc, ROWS_AT_ONCE, session)));
  }
  await inTransaction(async (session) => {
    if (doc.kind === 'schedule') await undoSchedule(doc, org, session);
    const { kept } = await imports.countRows(imports.rowsOf(doc), session);
    if (!(await imports.move(doc, 'undone', { kept }, session))) return;
    await audit.record(org, 'import.undone', doc._id, session, { kept });
  });
}

/** Does the step that an import waits for. Every step can be started again after a crash. */
export function createImportJob({ storage }: { storage: FileStorage }) {
  return async ({ organizationId, importId, round }: JobData<'import.step'>): Promise<void> => {
    const doc = await imports.find(organizationId, importId);
    // An older job for a step that is over
    if (doc?.round !== round) return;
    try {
      if (doc.status === 'reading') await readFile(doc, storage);
      if (doc.status === 'checking') await check(doc);
      if (doc.status === 'applying') await apply(doc);
      if (doc.status === 'undoing') await undo(doc);
    } catch (error) {
      const to = BACK[doc.status];
      if (!(error instanceof AppError) || !to) throw error;
      await imports.move(doc, to, { problem: error.detail });
    }
  };
}
