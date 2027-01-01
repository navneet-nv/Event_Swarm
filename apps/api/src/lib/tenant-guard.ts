import { isValidObjectId, Schema, type MongooseQueryMiddleware, type Query } from 'mongoose';

/** A query forgot to say which organisation it is for. Always a bug, never the user's fault. */
export class MissingTenantError extends Error {
  override name = 'MissingTenantError';
}

const QUERIES: MongooseQueryMiddleware[] = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
];

const namesOneOrganization = (filter: unknown) => {
  const value = (filter as { organizationId?: unknown } | undefined)?.organizationId;
  return value != null && isValidObjectId(value);
};

/**
 * The second lock between organisations. The first is that repositories take organizationId as an
 * argument; this one catches the query where somebody forgot to use it, and refuses to run it.
 */
export function tenantGuard(schema: Schema): void {
  schema.add({
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      immutable: true,
    },
  });
  schema.set('strict', 'throw');

  schema.pre(QUERIES, function (this: Query<unknown, unknown>) {
    if (!namesOneOrganization(this.getFilter())) {
      throw new MissingTenantError(`A ${this.model.modelName} query without organizationId`);
    }
    const update = this.getUpdate();
    if (update && JSON.stringify(update).includes('"organizationId"')) {
      const inserted = '$setOnInsert' in update ? JSON.stringify(update.$setOnInsert) : '';
      if (!inserted.includes('"organizationId"')) {
        throw new MissingTenantError(`${this.model.modelName}: a document cannot change owner`);
      }
    }
  });
  schema.pre('estimatedDocumentCount', function () {
    throw new MissingTenantError('estimatedDocumentCount counts every organisation');
  });
  schema.pre('bulkWrite', function () {
    throw new MissingTenantError('bulkWrite is not checked, so it is not allowed');
  });
  schema.pre('aggregate', function () {
    const first = this.pipeline()[0];
    if (!first || !('$match' in first) || !namesOneOrganization(first.$match)) {
      throw new MissingTenantError('An aggregation must start with $match on organizationId');
    }
  });
}
