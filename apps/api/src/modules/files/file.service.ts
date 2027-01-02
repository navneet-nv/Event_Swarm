import {
  fileTypeOf,
  type CreatedFile,
  type CreateFile,
  type FileLink,
  type PageQuery,
  type StoredFile,
} from '@elswarm/shared';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import type { Env } from '../../config/env.ts';
import { inTransaction } from '../../lib/db.ts';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.ts';
import { readPage } from '../../lib/page.ts';
import { readLink, signLink } from '../../lib/signed-link.ts';
import type { OrgContext } from '../../middleware/require-org.ts';
import * as audit from '../audit/audit.repo.ts';
import { incomplete, tooLarge, type FileStorage } from './file-storage.ts';
import type { FileDoc } from './file.model.ts';
import * as files from './file.repo.ts';

const LinkedFileSchema = z.strictObject({ organizationId: z.string(), fileId: z.string() });
const LINK_MS = 5 * 60_000;

const toFile = (doc: FileDoc): StoredFile => ({
  id: doc._id.toString(),
  name: doc.name,
  type: doc.type,
  size: doc.size,
  status: doc.status,
  problem: doc.problem,
  isScanned: doc.isScanned,
  createdAt: doc.createdAt.toISOString(),
});

type LinkEnv = Pick<Env, 'LINK_SECRET'>;
type Act = 'upload' | 'download';

function makeLink(env: LinkEnv, act: Act, organizationId: string, fileId: string): FileLink {
  const until = Date.now() + LINK_MS;
  const token = signLink(env.LINK_SECRET, act, { organizationId, fileId }, until);
  return { path: `/${act}s/${token}`, expiresAt: new Date(until).toISOString() };
}

/** For somebody who may see this one file, and nothing else. */
export const makeDownloadLink = (env: LinkEnv, organizationId: string, fileId: string): FileLink =>
  makeLink(env, 'download', organizationId, fileId);

/** Announces a file. Its content comes after this, to the address in the answer. */
export async function createFile(
  org: OrgContext,
  { name, size }: CreateFile,
  env: LinkEnv,
): Promise<CreatedFile> {
  const type = fileTypeOf(name);
  if (!type) throw badRequest('Only CSV, Excel (.xlsx), PDF, JPEG and PNG files.');
  const created = await inTransaction(async (session) => {
    const values = { organizationId: org.id, by: org.userId, name, size, type };
    const doc = await files.insert(values, session);
    await audit.record(org, 'file.created', doc._id, session, { type, size });
    return doc;
  });
  const file = toFile(created);
  return { file, upload: makeLink(env, 'upload', org.id, file.id) };
}

export async function listFiles(org: OrgContext, query: PageQuery) {
  const { docs, nextCursor } = await readPage(
    query,
    (doc: FileDoc) => doc.createdAt,
    (page) => files.list(org.id, page),
  );
  return { data: docs.map(toFile), nextCursor };
}

async function requireFile(organizationId: string, fileId: string): Promise<FileDoc> {
  const found = await files.find(organizationId, fileId);
  if (!found) throw notFound();
  return found;
}

export async function getFile(org: OrgContext, fileId: string): Promise<StoredFile> {
  return toFile(await requireFile(org.id, fileId));
}

export async function linkToFile(org: OrgContext, fileId: string, env: LinkEnv): Promise<FileLink> {
  const { status } = await requireFile(org.id, fileId);
  if (status !== 'ready') throw conflict('not-ready', 'This file cannot be used (yet).');
  return makeLink(env, 'download', org.id, fileId);
}

export async function deleteFile(
  org: OrgContext,
  fileId: string,
  storage: FileStorage,
): Promise<void> {
  const removed = await inTransaction(async (session) => {
    const doc = await files.remove(org.id, fileId, session);
    if (!doc) throw notFound();
    await audit.record(org, 'file.deleted', fileId, session);
    return doc;
  });
  if (removed.storageKey) await storage.remove(removed.storageKey);
}

// With a link, and without signing in ---------------------------------------------------------------

function requireLink(env: LinkEnv, token: string, act: Act) {
  const link = readLink(env.LINK_SECRET, token, act, LinkedFileSchema);
  if (!link) throw forbidden('This link is not valid any more. Ask for a new one.');
  return link;
}

/** Takes the content that was announced, once. Returns which file now needs its check. */
export async function receiveContent(
  env: LinkEnv,
  token: string,
  { content, length }: { content: Readable; length: number | null },
  storage: FileStorage,
): Promise<{ organizationId: string; fileId: string }> {
  const ids = requireLink(env, token, 'upload');
  const file = await requireFile(ids.organizationId, ids.fileId);
  const taken = () => conflict('already-there', 'This file has its content already.');
  if (file.status !== 'waiting') throw taken();
  // Before reading anything, when the browser tells us already
  if (length !== null && length > file.size) throw tooLarge();

  const { key, size } = await storage.put(content, file.size);
  const isWhole = size === file.size;
  const moved = isWhole && (await files.move(ids, 'waiting', 'checking', { storageKey: key }));
  if (moved) return ids;
  await storage.remove(key);
  throw isWhole ? taken() : incomplete();
}

export async function openContent(
  env: LinkEnv,
  token: string,
  storage: FileStorage,
): Promise<{ name: string; size: number; content: Readable }> {
  const ids = requireLink(env, token, 'download');
  const { status, storageKey, name, size } = await requireFile(ids.organizationId, ids.fileId);
  if (status !== 'ready' || !storageKey) throw notFound();
  return { name, size, content: storage.stream(storageKey) };
}
