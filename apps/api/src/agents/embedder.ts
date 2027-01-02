import { z } from 'zod';
import type { Env } from '../config/env.ts';
import { ModelError } from './model.ts';

/** Turns texts into numbers, so that texts with the same meaning are near each other. */
export type Embedder = (texts: string[], signal?: AbortSignal) => Promise<number[][]>;

const TIMEOUT_MS = 10_000;
const AnswerSchema = z.looseObject({
  data: z.array(z.looseObject({ index: z.number().int(), embedding: z.array(z.number()) })),
});

/** null = no model for this. Then articles are found by their words alone. */
export function createEmbedder({
  AI_API_KEY: key,
  AI_BASE_URL: baseUrl,
  AI_EMBEDDING_MODEL: model,
}: Pick<Env, 'AI_API_KEY' | 'AI_BASE_URL' | 'AI_EMBEDDING_MODEL'>): Embedder | null {
  if (!key || !model) return null;
  return async (texts, signal) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${baseUrl.replace(/\/$/, '')}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, input: texts, encoding_format: 'float' }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      throw new ModelError(`${model} could not be reached`, { cause: error });
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ModelError(`${model} answered with ${response.status}`);
    }
    const { data } = AnswerSchema.parse(await response.json());
    if (data.length !== texts.length) throw new ModelError(`${model} left some texts out`);
    return data.toSorted((a, b) => a.index - b.index).map(({ embedding }) => embedding);
  };
}
