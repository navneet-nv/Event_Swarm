import { ProblemDetailsSchema } from '@elswarm/shared';
import { z } from 'zod';
import type { RouteInfo } from './endpoint.ts';

type Json = Record<string, unknown>;

const toJson = (schema: z.ZodType, io: 'input' | 'output'): Json => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  return json;
};
const body = (schema: Json) => ({ content: { 'application/json': { schema } } });
const PROBLEM = { $ref: '#/components/schemas/Problem' };

function operation({ path, allow, spec }: RouteInfo): Json {
  const names = [...path.matchAll(/:(\w+)/g)].map(([, name]) => name ?? '');
  const query = spec.query ? toJson(spec.query, 'input') : null;
  const required = (query?.['required'] ?? []) as string[];
  const status = spec.response || spec.event ? (spec.status ?? 200) : 204;
  return {
    summary: spec.summary,
    'x-permission': allow,
    ...(allow === 'anybody' && { security: [] }),
    parameters: [
      ...names.map((name) => ({
        name,
        in: 'path',
        required: true,
        schema:
          name === 'number'
            ? { type: 'integer', minimum: 0 }
            : { type: 'string', ...(name !== 'slug' && { pattern: '^[0-9a-f]{24}$' }) },
      })),
      ...Object.entries((query?.['properties'] ?? {}) as Json).map(([name, schema]) => ({
        name,
        in: 'query',
        required: required.includes(name),
        schema,
      })),
    ],
    ...(spec.body && { requestBody: { required: true, ...body(toJson(spec.body, 'input')) } }),
    responses: {
      [status]: {
        description: 'It worked',
        ...(spec.response && body(toJson(spec.response, 'output'))),
        ...(spec.event && {
          content: { 'text/event-stream': { schema: toJson(spec.event, 'output') } },
        }),
      },
      default: {
        description: 'It did not work (RFC 9457)',
        content: { 'application/problem+json': { schema: PROBLEM } },
      },
    },
  };
}

/** The contract of the API, made from the same schemas that check its requests and answers. */
export function describeApi(routes: RouteInfo[]): Json {
  const paths: Record<string, Json> = {};
  for (const route of routes.toSorted((a, b) => a.path.localeCompare(b.path))) {
    const path = `/api/v1${route.path.replace(/:(\w+)/g, '{$1}')}`;
    paths[path] = { ...paths[path], [route.method]: operation(route) };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'EL Swarm', version: '1' },
    security: [{ session: [] }],
    paths,
    components: {
      securitySchemes: { session: { type: 'http', scheme: 'bearer' } },
      schemas: { Problem: toJson(ProblemDetailsSchema, 'output') },
    },
  };
}

// Breaking changes ----------------------------------------------------------------------------------

const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {};
const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);

/** One name or a list of names, as text. Empty when the schema does not say. */
const typeOf = (schema: unknown) =>
  [object(schema)['type'] ?? []].flat().map(String).toSorted().join(' or ');

/** Fields of an object schema. A list counts as its rows. */
function fields(schema: unknown): { all: Json; required: Set<string> } {
  const json = object(schema);
  if (json['type'] === 'array') return fields(json['items']);
  return {
    all: object(json['properties']),
    required: new Set(list(json['required']).map(String)),
  };
}

/** `sent` = by the client (new duties break it); otherwise received (missing fields break it). */
function compare(before: unknown, after: unknown, where: string, sent: boolean): string[] {
  const [old, now] = [fields(before), fields(after)];
  const problems: string[] = [];
  const values = (schema: unknown) => list(object(schema)['enum']).map(String);
  for (const [name, schema] of Object.entries(old.all)) {
    const here = `${where}.${name}`;
    const next = now.all[name];
    if (next === undefined) {
      problems.push(`${here} is gone`);
      continue;
    }
    const [type, nextType] = [typeOf(schema), typeOf(next)];
    if (type && nextType && type !== nextType) {
      problems.push(`${here} was ${type} and is ${nextType}`);
    }
    if (sent) {
      const refused = values(schema).filter(
        (value) => values(next).length > 0 && !values(next).includes(value),
      );
      if (refused.length > 0) problems.push(`${here} refuses ${refused.join(', ')}`);
    }
    problems.push(...compare(schema, next, here, sent));
  }
  if (sent) {
    for (const name of now.required) {
      if (!old.required.has(name)) problems.push(`${where}.${name} is needed now`);
    }
  }
  return problems;
}

/** What would stop a client from working that was made for the contract before. */
export function breakingChanges(before: Json, after: Json): string[] {
  const schemaOf = (part: unknown) =>
    object(object(object(part)['content'])['application/json'])['schema'];
  return Object.entries(object(before['paths'])).flatMap(([path, methods]) =>
    Object.entries(object(methods)).flatMap(([method, old]) => {
      const where = `${method.toUpperCase()} ${path}`;
      const now = object(object(after['paths'])[path])[method];
      if (!now) return [`${where} is gone`];
      const answer = (operation: unknown) => {
        const responses = object(object(operation)['responses']);
        return schemaOf(Object.entries(responses).find(([status]) => status.startsWith('2'))?.[1]);
      };
      const needed = (operation: unknown) =>
        list(object(operation)['parameters'])
          .map(object)
          .filter((parameter) => parameter['required'])
          .map((parameter) => String(parameter['name']));
      return [
        ...compare(
          schemaOf(object(old)['requestBody']),
          schemaOf(object(now)['requestBody']),
          `${where} request`,
          true,
        ),
        ...compare(answer(old), answer(now), `${where} answer`, false),
        ...needed(now)
          .filter((name) => !needed(old).includes(name))
          .map((name) => `${where} needs ${name} now`),
      ];
    }),
  );
}
