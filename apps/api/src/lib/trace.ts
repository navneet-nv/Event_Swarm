import { AsyncLocalStorage } from 'node:async_hooks';

/** What belongs together in the log, from a click to the work that a job does for it later. */
export type Trace = {
  requestId: string;
  organizationId?: string;
  userId?: string;
};

const storage = new AsyncLocalStorage<Trace>();

/** Everything that `work` starts is part of this trace, also what it only starts and does not await. */
export const withTrace = <T>(trace: Trace, work: () => T): T => storage.run(trace, work);
export const currentTrace = (): Trace | undefined => storage.getStore();
/** For what is only known later in a request, such as who it comes from. */
export const addToTrace = (more: Partial<Trace>): void => {
  const trace = storage.getStore();
  if (trace) Object.assign(trace, more);
};
