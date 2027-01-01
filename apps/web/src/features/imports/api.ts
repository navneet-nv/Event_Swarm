import {
  CreatedFileSchema,
  ImportRowPageSchema,
  ImportSchema,
  StoredFileSchema,
  type CheckImport,
  type CreateImport,
  type Import,
  type ImportRow,
  type ImportStatus,
  type RowState,
} from '@elswarm/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { ApiClient } from '@/lib/api-client';
import { useApiClient } from '@/lib/api-client-context';

const POLL_MS = 1000;
/** After this many looks, somebody should hear that it takes unusually long. */
const MAX_LOOKS = 60;
const WORKING: ImportStatus[] = ['reading', 'checking', 'applying', 'undoing'];
export const isWorking = (status: ImportStatus) => WORKING.includes(status);

/** Sends a file and waits until the API has looked at it. Throws with the reason if it is refused. */
async function sendFile(api: ApiClient, orgId: string, content: File): Promise<string> {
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

export function useStartImport(orgId: string) {
  const api = useApiClient();
  return useMutation({
    mutationFn: async ({ file, ...rest }: Omit<CreateImport, 'fileId'> & { file: File }) => {
      const fileId = await sendFile(api, orgId, file);
      return api.request(`/orgs/${orgId}/imports`, {
        method: 'POST',
        body: { ...rest, fileId },
        schema: ImportSchema,
      });
    },
  });
}

const keyOf = (orgId: string, importId: string) => ['orgs', orgId, 'imports', importId];

/** Looks again every second while a worker is busy with it. */
export function useImport(orgId: string, importId: string) {
  const api = useApiClient();
  return useQuery({
    queryKey: keyOf(orgId, importId),
    queryFn: ({ signal }) =>
      api.request(`/orgs/${orgId}/imports/${importId}`, { schema: ImportSchema, signal }),
    refetchInterval: ({ state }) => (state.data && isWorking(state.data.status) ? POLL_MS : false),
  });
}

const rowsPath = (
  orgId: string,
  importId: string,
  state: RowState,
  limit: number,
  cursor: string | null,
) =>
  `/orgs/${orgId}/imports/${importId}/rows?state=${state}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

export function useImportRows(orgId: string, { id, status }: Import, state: RowState) {
  const api = useApiClient();
  return useInfiniteQuery({
    queryKey: [...keyOf(orgId, id), 'rows', status, state],
    queryFn: ({ pageParam, signal }) =>
      api.request(rowsPath(orgId, id, state, 50, pageParam), {
        schema: ImportRowPageSchema,
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    placeholderData: keepPreviousData,
  });
}

/** All broken rows, for a file to correct them in. */
export function useBrokenRows(orgId: string, importId: string) {
  const api = useApiClient();
  return useMutation({
    mutationFn: async (): Promise<ImportRow[]> => {
      const rows: ImportRow[] = [];
      let cursor: string | null = null;
      do {
        const page: { data: ImportRow[]; nextCursor: string | null } = await api.request(
          rowsPath(orgId, importId, 'broken', 200, cursor),
          { schema: ImportRowPageSchema },
        );
        rows.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor !== null);
      return rows;
    },
  });
}

export function useImportStep(orgId: string, importId: string) {
  const api = useApiClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ step, body }: { step: 'check' | 'apply' | 'undo'; body?: CheckImport }) =>
      api.request(`/orgs/${orgId}/imports/${importId}/${step}`, {
        method: 'POST',
        ...(body && { body }),
        schema: ImportSchema,
      }),
    onSuccess: (now) => {
      cache.setQueryData(keyOf(orgId, importId), now);
      // What it writes is on other pages
      void cache.invalidateQueries({ queryKey: ['orgs', orgId, 'persons'], refetchType: 'none' });
      void cache.invalidateQueries({ queryKey: ['orgs', orgId, 'events'], refetchType: 'none' });
    },
  });
}
