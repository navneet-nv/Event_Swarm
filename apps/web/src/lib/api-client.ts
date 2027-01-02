import { ProblemDetailsSchema, readServerEvents, type ProblemDetails } from '@elswarm/shared';
import type { z } from 'zod';

const TIMEOUT_MS = 15_000;
/** 10 MB over a slow phone connection. The server waits as long. */
const UPLOAD_TIMEOUT_MS = 180_000;

/** Any failed API call. `message` is safe to show; `status` is 0 when no response arrived. */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;
  readonly problem: ProblemDetails | undefined;

  constructor(message: string, status: number, problem?: ProblemDetails) {
    super(message);
    this.status = status;
    this.problem = problem;
  }
}

type RequestOptions<T extends z.ZodType> = {
  schema: T;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the same key again when retrying a create, so it only happens once. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** For a request that takes longer than others by nature. */
  timeoutMs?: number;
};

export type ApiClient = {
  request<T extends z.ZodType>(path: string, options: RequestOptions<T>): Promise<z.output<T>>;
  /** Events as they happen, until the API closes the line. */
  stream<T extends z.ZodType>(
    path: string,
    options: { schema: T; signal: AbortSignal },
  ): AsyncGenerator<z.output<T>>;
  /** For something outside this page that needs the address as a whole. */
  address(path: string): string;
  /** For a WebSocket, which needs its address as a whole. */
  socketAddress(path: string): string;
  /** Sends a file to an address from the API. That address is the permission, so no token goes along. */
  upload(path: string, content: Blob): Promise<void>;
};

type ApiClientConfig = {
  baseUrl: string;
  /** The sign-in of a member. */
  getToken?: () => Promise<string | null>;
  /** The pass of a visitor, who has no account. */
  getVisit?: () => string | null;
  /** The key of a phone at the door. */
  door?: string;
  /** The key of a judge. */
  judge?: string;
  /** The key of a sponsor. */
  sponsor?: string;
  timeoutMs?: number;
};

async function toApiError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const problem = ProblemDetailsSchema.safeParse(body);
  if (problem.success) return new ApiError(problem.data.detail, response.status, problem.data);
  return new ApiError('Something went wrong on our side. Please try again.', response.status);
}

/** By hand, because not every browser can loop over a stream. */
async function* textOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined); // The connection may be gone already
  }
}

/** Returns only answers that are fine. Everything else is an ApiError with a text for people. */
async function reach(
  address: string,
  call: RequestInit,
  timeout: AbortSignal,
  signal?: AbortSignal,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(address, call);
  } catch (error) {
    // The caller cancelled on purpose (e.g. left the page): not a failure to report
    if (signal?.aborted) throw error;
    if (timeout.aborted) throw new ApiError('This is taking too long. Please try again.', 0);
    throw new ApiError('We could not reach EL Swarm. Check your connection and try again.', 0);
  }
  if (!response.ok) throw await toApiError(response);
  return response;
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const { baseUrl, timeoutMs: usualTimeoutMs = TIMEOUT_MS } = config;
  const whoAmI = async (): Promise<Record<string, string>> => {
    const token = await config.getToken?.();
    const visit = config.getVisit?.();
    return {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(visit && { 'X-Visit': visit }),
      ...(config.door && { 'X-Door': config.door }),
      ...(config.judge && { 'X-Judge': config.judge }),
      ...(config.sponsor && { 'X-Sponsor': config.sponsor }),
    };
  };

  return {
    async request(path, options) {
      const { schema, method = 'GET', body, idempotencyKey, signal } = options;
      const { timeoutMs = usualTimeoutMs } = options;
      const mine = await whoAmI();
      const timeout = AbortSignal.timeout(timeoutMs);

      const call = {
        method,
        headers: {
          ...mine,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
          ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      };
      const response = await reach(`${baseUrl}${path}`, call, timeout, signal);
      // 204 has no body, which z.undefined() expects
      const answer: unknown =
        response.status === 204 ? undefined : await response.json().catch(() => null);
      const parsed = schema.safeParse(answer);
      if (!parsed.success) {
        throw new ApiError('We got an unexpected answer. Please try again.', response.status);
      }
      return parsed.data;
    },
    async *stream(path, { schema, signal }) {
      const mine = await whoAmI();
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), usualTimeoutMs);
      const call = {
        headers: mine,
        signal: AbortSignal.any([signal, timeout.signal]),
      };
      const response = await reach(`${baseUrl}${path}`, call, timeout.signal, signal);
      // The limit is for the first answer. After that, silence can be normal.
      clearTimeout(timer);
      if (!response.body) return;
      for await (const { data } of readServerEvents(textOf(response.body))) {
        const parsed = schema.safeParse(JSON.parse(data));
        if (!parsed.success)
          throw new ApiError('We got an unexpected answer. Please try again.', 200);
        yield parsed.data;
      }
    },
    address: (path) => `${baseUrl}${path}`,
    socketAddress: (path) => `${baseUrl}${path}`.replace(/^http/, 'ws'),
    async upload(path, content) {
      const timeout = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
      await reach(`${baseUrl}${path}`, { method: 'PUT', body: content, signal: timeout }, timeout);
    },
  };
}
