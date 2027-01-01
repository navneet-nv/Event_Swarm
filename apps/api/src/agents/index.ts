import type { Env } from '../config/env.ts';
import type { Logger } from '../lib/logger.ts';
import { withFallback, type Model } from './model.ts';
import { createOpenAiCompatible } from './providers/openai-compatible.ts';

/** null = no key. Then the assistant says that it is not connected. */
export function createModel(env: Env, logger: Logger): Model | null {
  if (!env.AI_API_KEY) return null;
  const first = createOpenAiCompatible({
    apiKey: env.AI_API_KEY,
    baseUrl: env.AI_BASE_URL,
    model: env.AI_MODEL,
    reasoningEffort: env.AI_REASONING_EFFORT,
  });
  const { AI_FALLBACK_API_KEY: apiKey, AI_FALLBACK_BASE_URL: baseUrl } = env;
  if (!apiKey || !baseUrl || !env.AI_FALLBACK_MODEL) return first;
  const second = createOpenAiCompatible({ apiKey, baseUrl, model: env.AI_FALLBACK_MODEL });
  return withFallback([first, second], (error, next) =>
    logger.warn({ err: error, next }, 'the first model failed, so another one answers'),
  );
}
