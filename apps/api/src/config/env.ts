import { z } from 'zod';

function isAnchoredRegex(value: string): boolean {
  if (!value.startsWith('^') || !value.endsWith('$')) return false;
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(0).max(65_535).default(4100),
    APP_ENV: z.enum(['dev', 'staging', 'prod']).default('dev'),
    WEB_ORIGIN: z.url(),
    WEB_PREVIEW_ORIGIN_PATTERN: z
      .string()
      .refine(isAnchoredRegex, 'Must be a valid regex that starts with ^ and ends with $')
      .optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'Must start with mongodb:// or mongodb+srv://'),
    REDIS_URL: z.string().regex(/^rediss?:\/\//, 'Must start with redis:// or rediss://'),
    CLERK_PUBLISHABLE_KEY: z.string().startsWith('pk_'),
    CLERK_SECRET_KEY: z.string().startsWith('sk_'),

    /** Signs the addresses for uploads and downloads. Changing it only ends the open ones. */
    LINK_SECRET: z.string().min(32, 'Must have at least 32 characters'),
    /** host:port of clamd. Without it files are not checked for viruses, and the app says so. */
    CLAMAV_ADDRESS: z
      .string()
      .regex(/^[\w.-]+:\d+$/, 'Must look like host:3310')
      .optional(),

    /** The language model: any service with an OpenAI-compatible API, such as OpenAI or Gemini. */
    AI_API_KEY: z.string().min(1).optional(),
    AI_BASE_URL: z.url().default('https://api.openai.com/v1'),
    AI_MODEL: z.string().min(1).default('gpt-6-luna'),
    AI_REASONING_EFFORT: z.string().min(1).optional(),
    /** Finds articles by their meaning, with the same key. Without it they are found by their words. */
    AI_EMBEDDING_MODEL: z.string().min(1).optional(),
    /** A second one from somebody else, for when the first does not answer. */
    AI_FALLBACK_API_KEY: z.string().min(1).optional(),
    AI_FALLBACK_BASE_URL: z.url().optional(),
    AI_FALLBACK_MODEL: z.string().min(1).optional(),
    /** Tokens that one organisation may use in a day, in and out together. */
    AI_DAILY_TOKENS: z.coerce.number().int().min(1000).default(500_000),

    /** Sends emails. EMAIL_FROM is an address of a domain that is verified there. */
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.email().optional(),
    /** Checks that news about emails really come from there. */
    RESEND_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
    /** The address of this API for links in emails. Render gives it by itself. */
    API_ORIGIN: z.url().optional(),
    RENDER_EXTERNAL_URL: z.url().optional(),

    /** Makes phone calls with Twilio. PHONE_FROM is a number of that account, like +14155550123. */
    TWILIO_ACCOUNT_SID: z.string().startsWith('AC').optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    PHONE_FROM: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, 'Must look like +14155550123')
      .optional(),

    /** Takes money for tickets. Use the test keys (rzp_test_) until real money should move. */
    RAZORPAY_KEY_ID: z.string().startsWith('rzp_').optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    /** Chosen by you when you add the webhook there. */
    RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),

    /** Who listens and who speaks. OpenAI uses the key from above. */
    VOICE_EARS: z.enum(['openai', 'deepgram', 'sarvam']).default('openai'),
    VOICE_MOUTH: z.enum(['openai', 'elevenlabs', 'sarvam']).default('openai'),
    VOICE_OPENAI_EARS: z.string().min(1).default('gpt-live-transcribe'),
    VOICE_OPENAI_MOUTH: z.string().min(1).default('gpt-realtime-2.1-mini'),
    VOICE_OPENAI_VOICE: z.string().min(1).default('marin'),
    DEEPGRAM_API_KEY: z.string().min(1).optional(),
    ELEVENLABS_API_KEY: z.string().min(1).optional(),
    ELEVENLABS_VOICE_ID: z.string().min(1).optional(),
    ELEVENLABS_MODEL: z.string().min(1).default('eleven_flash_v2_5'),
    SARVAM_API_KEY: z.string().min(1).optional(),
    SARVAM_SPEAKER: z.string().min(1).optional(),

    /** true = the API does the background jobs as well, which saves a second server. */
    RUN_WORKER_IN_PROCESS: z.stringbool().default(false),

    /** Where error reports go. Without it they are only in the log. */
    SENTRY_DSN: z.url().optional(),
  })
  .refine(
    ({ NODE_ENV, LINK_SECRET }) => NODE_ENV !== 'production' || !LINK_SECRET.startsWith('only-for'),
    { path: ['LINK_SECRET'], message: 'Is still the example. Make a random one' },
  );

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  override name = 'EnvError';
}

type EnvSource = Record<string, string | undefined>;

/** The error names each bad variable but never prints its value. */
export function parseEnv(source: EnvSource): Env {
  // "KEY=" in a .env file means "not set", not "empty string"
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = EnvSchema.safeParse(present);
  if (result.success) return result.data;

  const lines = result.error.issues.map((issue) => {
    const key = issue.path.join('.');
    return present[key] === undefined ? `  - ${key}: missing` : `  - ${key}: ${issue.message}`;
  });
  throw new EnvError(
    `Invalid environment variables:\n${lines.join('\n')}\nSee apps/api/.env.example for every variable.`,
  );
}

/** Where others reach this API, without a slash at the end. */
export const apiOriginOf = ({
  API_ORIGIN,
  RENDER_EXTERNAL_URL,
}: Pick<Env, 'API_ORIGIN' | 'RENDER_EXTERNAL_URL'>): string =>
  (API_ORIGIN ?? RENDER_EXTERNAL_URL ?? 'http://localhost:4100').replace(/\/$/, '');
