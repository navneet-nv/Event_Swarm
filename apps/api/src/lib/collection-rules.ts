import mongoose from 'mongoose';

/** Kept by MongoDB itself, whoever writes: our code, a script or somebody in the Atlas website. */
const RULES: Record<string, Record<string, unknown>> = {
  Event: {
    $and: [{ organizationId: { $type: 'objectId' } }, { $expr: { $gt: ['$endsAt', '$startsAt'] } }],
  },
  Room: { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
  Person: { organizationId: { $type: 'objectId' }, name: { $type: 'string' } },
  Revision: { organizationId: { $type: 'objectId' }, number: { $gte: 1 } },
  Session: {
    $and: [
      { organizationId: { $type: 'objectId' }, eventId: { $type: 'objectId' } },
      { status: { $in: ['draft', 'published', 'cancelled'] } },
      { $expr: { $gt: ['$endsAt', '$startsAt'] } },
    ],
  },
  Invitation: {
    organizationId: { $type: 'objectId' },
    // A hash, never the secret itself
    tokenHash: { $regex: '^[0-9a-f]{64}$' },
    status: { $in: ['open', 'accepted', 'revoked'] },
  },
  AuditEntry: { organizationId: { $type: 'objectId' }, actor: { $type: 'string' } },
};

export async function applyCollectionRules(): Promise<void> {
  for (const [name, validator] of Object.entries(RULES)) {
    const model = mongoose.model(name);
    await model.createCollection();
    await mongoose.connection.db?.command({
      collMod: model.collection.collectionName,
      validator,
      validationLevel: 'strict',
      validationAction: 'error',
    });
  }
}
