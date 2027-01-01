import type { Permission } from '@elswarm/shared';
import type { Request, RequestHandler, Router } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth-provider.ts';
import type { Idempotency } from '../middleware/idempotency.ts';
import { currentOrg, requirePermission, type OrgContext } from '../middleware/require-org.ts';
import { currentUser } from '../middleware/require-user.ts';
import { notFound } from './errors.ts';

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
  allow: Permission | 'every member' | 'signed in';
  spec: Spec<z.ZodType | undefined, z.ZodType | undefined, z.ZodType | undefined>;
};
const described = new WeakMap<RequestHandler, RouteInfo>();

const IdSchema = z.string().regex(/^[0-9a-f]{24}$/);
const NumberSchema = z.coerce.number().int().min(0).max(1_000_000_000);

function readParams(req: Request): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(req.params).map(([name, value]) => {
      const parsed = (name === 'number' ? NumberSchema : IdSchema).safeParse(value);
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
type Endpoints<Context, Extra> = Record<Method, Define<Context, Extra>>;

function endpoints<Context, Extra>(options: {
  router: Router;
  idempotency: Idempotency;
  prefix: string;
  context: (req: Request) => Context;
  guards: (spec: Extra) => RequestHandler[];
  allow: (spec: Extra) => RouteInfo['allow'];
}): Endpoints<Context, Extra> {
  const { router, idempotency, prefix, context, guards, allow } = options;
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
      const repeatable = method === 'post' && !spec.notRepeatable;
      router[method](path || '/', ...guards(spec), ...(repeatable ? [idempotency()] : []), run);
    };
  return {
    get: define('get'),
    post: define('post'),
    patch: define('patch'),
    delete: define('delete'),
  };
}

type Options = { router: Router; idempotency: Idempotency };

/** Routes for anybody who is signed in. */
export const userEndpoints = ({ router, idempotency }: Options) =>
  endpoints<{ user: AuthUser }, object>({
    router,
    idempotency,
    prefix: '',
    context: (req) => ({ user: currentUser(req) }),
    guards: () => [],
    allow: () => 'signed in',
  });

/** Routes inside /orgs/:orgId. Each one has to say who may use it. */
export const orgEndpoints = ({ router, idempotency }: Options) =>
  endpoints<{ org: OrgContext }, Pick<OrgSpec<undefined, undefined, undefined>, 'allow'>>({
    router,
    idempotency,
    prefix: '/orgs/:orgId',
    context: (req) => ({ org: currentOrg(req) }),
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
