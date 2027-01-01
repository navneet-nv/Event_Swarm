import { ProblemDetailsSchema, type ProblemDetails } from '@elswarm/shared';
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
  /** Sends a file to an address from the API. That address is the permission, so no token goes along. */
  upload(path: string, content: Blob): Promise<void>;
};

type ApiClientConfig = {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  timeoutMs?: number;
};

async function toApiError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const problem = ProblemDetailsSchema.safeParse(body);
  if (problem.success) return new ApiError(problem.data.detail, response.status, problem.data);
  return new ApiError('Something went wrong on our side. Please try again.', response.status);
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
  const { baseUrl, getToken, timeoutMs: usualTimeoutMs = TIMEOUT_MS } = config;

  return {
    async request(path, options) {
      const { schema, method = 'GET', body, idempotencyKey, signal } = options;
      const { timeoutMs = usualTimeoutMs } = options;
      const token = await getToken();
      const timeout = AbortSignal.timeout(timeoutMs);

      const call = {
        method,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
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
    async upload(path, content) {
      const timeout = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
      await reach(`${baseUrl}${path}`, { method: 'PUT', body: content, signal: timeout }, timeout);
    },
  };
}
