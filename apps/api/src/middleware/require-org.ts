import { can, type Permission, type Role } from '@elswarm/shared';
import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { forbidden, notFound } from '../lib/errors.ts';
import { addToTrace } from '../lib/trace.ts';
import { findRole } from '../modules/organizations/membership.repo.ts';
import { currentUser } from './require-user.ts';

export type OrgContext = { id: string; role: Role; userId: string };

const IdSchema = z.string().regex(/^[0-9a-f]{24}$/);

/**
 * Opens /orgs/:orgId only for its members. The role is read from the database on every request, so
 * removing somebody works at once. Strangers get the same 404 as for an organisation that does not
 * exist: a 403 would tell them that it does.
 */
export const requireOrg: RequestHandler = async (req, _res, next) => {
  const userId = currentUser(req).id;
  const id = IdSchema.safeParse(req.params['orgId']);
  const role = id.success ? await findRole(id.data, userId) : null;
  if (!id.success || !role) throw notFound();
  req.org = { id: id.data, role, userId };
  addToTrace({ organizationId: id.data });
  next();
};

/** The organisation of this request. Throws if a route forgot requireOrg, so it can never be skipped. */
export function currentOrg(req: Request): OrgContext {
  if (!req.org) throw notFound();
  return req.org;
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!can(currentOrg(req).role, permission)) {
      throw forbidden('Your role does not allow this. Ask an owner or admin of the organisation.');
    }
    next();
  };
}
