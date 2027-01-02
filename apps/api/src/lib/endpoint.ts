import {
  CertificateCodeSchema,
  SlugSchema,
  TicketCodeSchema,
  type Permission,
} from '@elswarm/shared';
import type { Request, RequestHandler, Response, Router } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth-provider.ts';
import type { Idempotency } from '../middleware/idempotency.ts';
import {
  currentOrg,
  requireOrg,
  requirePermission,
  type OrgContext,
} from '../middleware/require-org.ts';
import { currentUser } from '../middleware/require-user.ts';
import { notFound } from './errors.ts';
import { sendEvents } from './server-events.ts';

type Method = 'get' | 'post' | 'patch' | 'delete';

/** "/events/:eventId/versions/:number" has { eventId: string; number: number }. */
type ParamNames<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<Rest>
  : Path extends `${string}:${infer Name}`
    ? Name
    : never;
type Params<Path extends string> = {
  [Name in ParamNames<Path>]: Name extends 'number' ? number : string;
};
type Output<Schema> = Schema extends z.ZodType ? z.output<Schema> : undefined;
type Result<Schema> = Schema extends z.ZodType ? z.input<Schema> : void;

type Spec<Query, Body, Response> = {
  /** What it does, in a few words. It ends up in the API contract. */
  summary: string;
  query?: Query;
  body?: Body;
  /** Leave it out for an answer without a body (204). */
  response?: Response;
  status?: 200 | 201 | 202;
  /** For a stream: what each of its events is. */
  event?: z.ZodType;
  /** Why a POST must not keep its answer for a repeat with the same Idempotency-Key. */
  notRepeatable?: string;
};
type OrgSpec<Query, Body, Response> = Spec<Query, Body, Response> & {
  allow: Permission | 'every member';
};
type Input<Path extends string, Query, Body> = {
  params: Params<Path>;
  query: Output<Query>;
  body: Output<Body>;
  req: Request;
};

export type RouteInfo = {
  method: Method;
  /** With the part in front that is the same for every route of its kind. */
  path: string;
  allow: Permission | 'every member' | 'signed in' | 'anybody';
  spec: Spec<z.ZodType | undefined, z.ZodType | undefined, z.ZodType | undefined>;
};
const described = new WeakMap<RequestHandler, RouteInfo>();

const IdSchema = z.string().regex(/^[0-9a-f]{24}$/);
/** What a part of an address has to look like. Everything that is not listed is an ID. */
const OTHERS: Record<string, z.ZodType<string | number>> = {
  number: z.coerce.number().int().min(0).max(1_000_000_000),
  slug: SlugSchema,
  code: TicketCodeSchema,
  certificate: CertificateCodeSchema,
};

function readParams(req: Request): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(req.params).map(([name, value]) => {
      const parsed = (OTHERS[name] ?? IdSchema).safeParse(value);
      // Something with a malformed ID does not exist, like something with an unknown one
      if (!parsed.success) throw notFound();
      return [name, parsed.data];
    }),
  );
}

/** Only what the contract promises leaves the API: an extra field is an error, not a leak. */
function promised(schema: z.ZodType, result: unknown, where: string): unknown {
  const parsed = schema.safeParse(result);
  if (parsed.success) return parsed.data;
  // Not a ZodError: that would be reported as a mistake of the person who asked
  const problems = parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
  throw new Error(`The answer of ${where} breaks its contract. ${problems.join('; ')}`);
}

type Define<Context, Extra> = <
  const Path extends string,
  Query extends z.ZodType | undefined = undefined,
  Body extends z.ZodType | undefined = undefined,
  Response extends z.ZodType | undefined = undefined,
>(
  path: Path,
  spec: Spec<Query, Body, Response> & Extra,
  handler: (input: Input<Path, Query, Body> & Context) => Promise<Result<Response>>,
) => void;
type DefineStream<Context, Extra> = <
  const Path extends string,
  Query extends z.ZodType | undefined = undefined,
>(
  path: Path,
  spec: Pick<Spec<Query, undefined, undefined>, 'summary' | 'query'> & { event: z.ZodType } & Extra,
  handler: (
    input: Input<Path, Query, undefined> & Context & { signal: AbortSignal },
  ) => AsyncIterable<object>,
) => void;
type Endpoints<Context, Extra> = Record<Method, Define<Context, Extra>> & {
  /** Server-Sent Events. The answer stays open until the last event. */
  stream: DefineStream<Context, Extra>;
};

function endpoints<Context, Extra>(options: {
  router: Router;
  idempotency: Idempotency;
  prefix: string;
  /** False where nobody is signed in, so nobody has keys of their own. */
  canRepeat?: boolean;
  context: (req: Request) => Context;
  /** What has to be true for as long as an answer stays open, besides the guards. */
  doors: RequestHandler[];
  guards: (spec: Extra) => RequestHandler[];
  allow: (spec: Extra) => RouteInfo['allow'];
}): Endpoints<Context, Extra> {
  const { router, idempotency, prefix, canRepeat = true, context, doors, guards, allow } = options;
  const define =
    (method: Method): Define<Context, Extra> =>
    (path, spec, handler) => {
      const run: RequestHandler = async (req, res) => {
        const input = {
          params: readParams(req),
          query: spec.query?.parse(req.query),
          // A missing body is reported as an invalid object rather than "undefined"
          body: spec.body?.parse(req.body ?? {}),
          req,
          ...context(req),
        };
        const result = await handler(input as never);
        if (!spec.response) {
          res.status(204).end();
          return;
        }
        res.status(spec.status ?? 200).json(promised(spec.response, result, `${method} ${path}`));
      };
      described.set(run, { method, path: `${prefix}${path}`, allow: allow(spec), spec });
      const repeatable = canRepeat && method === 'post' && !spec.notRepeatable;
      router[method](path || '/', ...guards(spec), ...(repeatable ? [idempotency()] : []), run);
    };
  const stream: DefineStream<Context, Extra> = (path, spec, handler) => {
    const check = guards(spec);
    const run: RequestHandler = async (req, res) => {
      const controller = new AbortController();
      res.on('close', () => controller.abort());
      const input = {
        params: readParams(req),
        query: spec.query?.parse(req.query),
        req,
        ...context(req),
        signal: controller.signal,
      };
      const events = handler(input as never)[Symbol.asyncIterator]();
      // The first one before the headers, so that a mistake is still an ordinary answer
      const first = await events.next();
      const isStillAllowed = () => recheck(req, res, [...doors, ...check]);
      await sendEvents(res, events, first, {
        check: (event) => promised(spec.event, event, `an event of ${path}`),
        isStillAllowed,
        signal: controller.signal,
      });
    };
    described.set(run, { method: 'get', path: `${prefix}${path}`, allow: allow(spec), spec });
    router.get(path, ...check, run);
  };
  return {
    stream,
    get: define('get'),
    post: define('post'),
    patch: define('patch'),
    delete: define('delete'),
  };
}

/** Runs the doors of a route again, for an answer that stays open. */
async function recheck(req: Request, res: Response, guards: RequestHandler[]): Promise<boolean> {
  try {
    // The role is read from the database, as for a new request
    for (const guard of guards) {
      await guard(req, res, (error?: unknown) => {
        if (error instanceof Error) throw error;
      });
    }
    return true;
  } catch {
    return false;
  }
}

type Options = { router: Router; idempotency: Idempotency };

/** Routes for anybody who is signed in. */
export const userEndpoints = ({ router, idempotency }: Options) =>
  endpoints<{ user: AuthUser }, object>({
    router,
    idempotency,
    prefix: '',
    context: (req) => ({ user: currentUser(req) }),
    doors: [],
    guards: () => [],
    allow: () => 'signed in',
  });

/** Routes for everybody, without signing in. */
export const publicEndpoints = ({ router, idempotency }: Options) =>
  endpoints<object, object>({
    router,
    idempotency,
    prefix: '/public',
    canRepeat: false,
    context: () => ({}),
    doors: [],
    guards: () => [],
    allow: () => 'anybody',
  });
export type PublicEndpoints = ReturnType<typeof publicEndpoints>;

/** Routes inside /orgs/:orgId. Each one has to say who may use it. */
export const orgEndpoints = ({ router, idempotency }: Options) =>
  endpoints<{ org: OrgContext }, Pick<OrgSpec<undefined, undefined, undefined>, 'allow'>>({
    router,
    idempotency,
    prefix: '/orgs/:orgId',
    context: (req) => ({ org: currentOrg(req) }),
    doors: [requireOrg],
    guards: ({ allow }) => (allow === 'every member' ? [] : [requirePermission(allow)]),
    allow: ({ allow }) => allow,
  });
export type OrgEndpoints = ReturnType<typeof orgEndpoints>;
export type UserEndpoints = ReturnType<typeof userEndpoints>;

type Layer = {
  route?: { stack: { handle: RequestHandler }[] };
  handle: RequestHandler & { stack?: Layer[] };
};

/** Every route of an app that was made with the functions above, found by walking its routers. */
export function routesOf(app: unknown): RouteInfo[] {
  const walk = (stack: Layer[]): RouteInfo[] =>
    stack.flatMap(({ route, handle }) => {
      if (route) return route.stack.flatMap((layer) => described.get(layer.handle) ?? []);
      return handle.stack ? walk(handle.stack) : [];
    });
  return walk((app as { router: { stack: Layer[] } }).router.stack);
}
