import { CreatedFileSchema, StoredFileSchema } from '@elswarm/shared';
import type { ApiClient } from './api-client';

const POLL_MS = 1000;
/** After this many looks, somebody should hear that it takes unusually long. */
const MAX_LOOKS = 60;

/** Sends a file and waits until the API has looked at it. Throws with the reason if it is refused. */
export async function sendFile(api: ApiClient, orgId: string, content: File): Promise<string> {
  const { file, upload } = await api.request(`/orgs/${orgId}/files`, {
    method: 'POST',
    body: { name: content.name, size: content.size },
    schema: CreatedFileSchema,
  });
  await api.upload(upload.path, content);
  for (let looks = 0; looks < MAX_LOOKS; looks += 1) {
    const now = await api.request(`/orgs/${orgId}/files/${file.id}`, { schema: StoredFileSchema });
    if (now.status === 'refused') throw new Error(now.problem ?? 'This file was refused.');
    if (now.status === 'ready') return file.id;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('Checking the file takes unusually long. Please try again in a few minutes.');
}
