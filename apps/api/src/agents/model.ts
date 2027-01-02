/** A tool as the model sees it. `parameters` is a JSON schema. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

export type ToolCall = {
  id: string;
  name: string;
  /** JSON as the model wrote it. It may be wrong. */
  arguments: string;
  /** Fields that only the provider understands and wants back, such as a signature. */
  extra?: Record<string, unknown>;
};

export type Message =
  | { role: 'system'; content: string }
  /** `image` is a picture as a data address. Not every model can look at one. */
  | { role: 'user'; content: string; image?: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; callId: string; content: string };

export type ModelPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'usage'; input: number; output: number };

export type ModelRequest = {
  messages: Message[];
  tools: ToolSpec[];
  signal: AbortSignal;
  /** For a form that has to be filled in: the one tool that has to be used. */
  mustUse?: string;
};

/** A language model, whoever runs it. Only this file and agents/providers know about providers. */
export type Model = {
  /** For the record of a run. */
  name: string;
  stream(request: ModelRequest): AsyncIterable<ModelPart>;
};

/** The provider did not answer, or not in a way we can use. Another one may. */
export class ModelError extends Error {
  override name = 'ModelError';
  /** From the provider, if it asked us to wait. */
  readonly retryAfterMs: number | undefined;
  readonly isFinal: boolean;

  constructor(
    message: string,
    options: { retryAfterMs?: number; isFinal?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.retryAfterMs = options.retryAfterMs;
    this.isFinal = options.isFinal ?? false;
  }
}

/**
 * Asks the first model, and the next one when it fails before it said anything. After that the
 * failure stays: half an answer from one and half from another would be nonsense.
 */
export function withFallback(
  models: [Model, ...Model[]],
  onFallback: (error: unknown, next: string) => void,
): Model {
  return {
    name: models[0].name,
    async *stream(request) {
      for (const [at, model] of models.entries()) {
        const next = models[at + 1];
        let hasStarted = false;
        try {
          for await (const part of model.stream(request)) {
            hasStarted = true;
            yield part;
          }
          return;
        } catch (error) {
          if (request.signal.aborted || hasStarted || !next) throw error;
          onFallback(error, next.name);
        }
      }
    },
  };
}
