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

    /** true = the API does the background jobs as well, which saves a second server. */
    RUN_WORKER_IN_PROCESS: z.stringbool().default(false),

    // Optional until the stage that first uses them; that stage makes them required.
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
