import { Worker } from 'node:worker_threads';

type Limits = { timeoutMs: number; memoryMb: number };

/** The work took more time or memory than it may. The content is the cause, not our code. */
export class ThreadLimitError extends Error {
  override name = 'ThreadLimitError';
}

// In the build everything is in dist/, next to dist/threads/
const isBuilt = import.meta.url.endsWith('.js');
const addressOf = (name: string) =>
  new URL(isBuilt ? `./threads/${name}.js` : `../threads/${name}.ts`, import.meta.url);

/**
 * Does risky work on content from outside in a thread of its own, which is ended when it takes too
 * much. The thread is a file in src/threads that answers with one message.
 */
export async function runInThread<Result>(
  name: string,
  input: unknown,
  { timeoutMs, memoryMb }: Limits,
): Promise<Result> {
  const thread = new Worker(addressOf(name), {
    workerData: input,
    resourceLimits: { maxOldGenerationSizeMb: memoryMb },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<Result>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new ThreadLimitError(`${name} took longer than ${timeoutMs} ms`)),
        timeoutMs,
      );
      thread.once('message', (result: Result) => resolve(result));
      thread.once('error', (error: Error & { code?: string }) => {
        const isTooBig = error.code === 'ERR_WORKER_OUT_OF_MEMORY';
        reject(isTooBig ? new ThreadLimitError(`${name} took more than ${memoryMb} MB`) : error);
      });
      thread.once('exit', () => reject(new Error(`${name} ended without an answer`)));
    });
  } finally {
    clearTimeout(timer);
    await thread.terminate();
  }
}
