import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type AuditDoc = {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  actor: string;
  action: string;
  subjectId: string;
  details?: Record<string, unknown>;
  at: Date;
};

const auditSchema = new Schema<AuditDoc>(
  {
    /** A user ID, or "agent:name" for something an agent suggested. */
    actor: { type: String, required: true },
    action: { type: String, required: true },
    subjectId: { type: String, required: true },
    details: Schema.Types.Mixed,
  },
  { timestamps: { createdAt: 'at', updatedAt: false }, versionKey: false },
);
auditSchema.plugin(tenantGuard);
auditSchema.index({ organizationId: 1, at: -1 });

// The log only grows. In production the database user gets no right to change it either (S5-T01).
const refuse = () => {
  throw new Error('The audit log cannot be changed');
};
auditSchema.pre(
  [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'findOneAndReplace',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ],
  refuse,
);
auditSchema.pre('save', function () {
  if (!this.isNew) refuse();
});

export const AuditModel = model<AuditDoc>('AuditEntry', auditSchema, 'audit_log');
