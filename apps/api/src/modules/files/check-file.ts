import type { JobData } from '../../jobs/jobs.ts';
import { runInThread, ThreadLimitError } from '../../lib/thread.ts';
import type { FileStorage } from './file-storage.ts';
import * as files from './file.repo.ts';
import type { VirusScanner } from './virus-scanner.ts';

type Options = { storage: FileStorage; scan: VirusScanner | null };

/** Nobody can use a file before this has looked at it. */
export function createFileCheck({ storage, scan }: Options) {
  return async ({ organizationId, fileId }: JobData<'file.check'>): Promise<void> => {
    const ids = { organizationId, fileId };
    const file = await files.find(organizationId, fileId);
    if (file?.status !== 'checking' || !file.storageKey) return;
    const content = await storage.get(file.storageKey);

    let problem: string | null;
    try {
      const input = { type: file.type, content };
      const limits = { timeoutMs: 20_000, memoryMb: 256 };
      ({ problem } = await runInThread<{ problem: string | null }>('inspect-file', input, limits));
    } catch (error) {
      if (!(error instanceof ThreadLimitError)) throw error;
      problem = 'This file is too complicated to read.';
    }
    if (!problem && scan && (await scan(content))) problem = 'This file has a virus.';

    if (problem) {
      await files.move(ids, 'checking', 'refused', { problem, storageKey: null });
      await storage.remove(file.storageKey);
    } else {
      await files.move(ids, 'checking', 'ready', { isScanned: scan !== null });
    }
  };
}
