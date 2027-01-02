import { pipeline } from 'node:stream/promises';
import {
  CreatedFileSchema,
  CreateFileSchema,
  FileLinkSchema,
  PageQuerySchema,
  StoredFilePageSchema,
  StoredFileSchema,
} from '@elswarm/shared';
import { Router } from 'express';
import type { AppDependencies } from '../../app.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import * as service from './file.service.ts';

const allow = 'event:edit';
/** Finance adds receipts, and sees them in the list of expenses. */
const add = 'files:add';
const one = '/files/:fileId';
type Needs = Pick<AppDependencies, 'env' | 'files' | 'jobs'>;

export function addFileRoutes(route: OrgEndpoints, { env, files }: Needs): void {
  route.get(
    '/files',
    {
      summary: 'List files, newest first',
      allow,
      query: PageQuerySchema,
      response: StoredFilePageSchema,
    },
    ({ org, query }) => service.listFiles(org, query),
  );
  route.post(
    '/files',
    {
      summary: 'Announce a file and get the address for its content',
      allow: add,
      body: CreateFileSchema,
      response: CreatedFileSchema,
      status: 201,
    },
    ({ org, body }) => service.createFile(org, body, env),
  );
  route.get(
    one,
    { summary: 'See whether a file can be used', allow: add, response: StoredFileSchema },
    ({ org, params }) => service.getFile(org, params.fileId),
  );
  route.post(
    `${one}/link`,
    {
      summary: 'Get an address for downloading a file',
      allow,
      response: FileLinkSchema,
      notRepeatable: 'An address is only good for five minutes',
    },
    ({ org, params }) => service.linkToFile(org, params.fileId, env),
  );
  route.delete(one, { summary: 'Delete a file', allow }, ({ org, params }) =>
    service.deleteFile(org, params.fileId, files),
  );
}

/** Here the link is the permission, so these two come before the sign-in. */
export function createLinkRouter({ env, files, jobs }: Needs): Router {
  const router = Router();
  router.put('/uploads/:token', async (req, res) => {
    const length = Number(req.get('content-length') ?? Number.NaN);
    const upload = { content: req, length: Number.isInteger(length) ? length : null };
    const ids = await service.receiveContent(env, req.params.token, upload, files);
    await jobs.addOrLater('file.check', ids);
    res.status(204).end();
  });
  router.get('/downloads/:token', async (req, res) => {
    const { name, size, content } = await service.openContent(env, req.params.token, files);
    // Always as a download and never as a page, so that nothing in a file can run on our address
    res.attachment(name).type('application/octet-stream');
    res.set({ 'Content-Length': String(size), 'Cache-Control': 'private, no-store' });
    await pipeline(content, res);
  });
  return router;
}
