import { model, Schema, type Types } from 'mongoose';
import { appendOnly } from '../../lib/append-only.ts';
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
    /** A user ID, "agent:name" for something an agent suggested, or "system" for a job. */
    actor: { type: String, required: true },
    action: { type: String, required: true },
    subjectId: { type: String, required: true },
    details: Schema.Types.Mixed,
  },
  { timestamps: { createdAt: 'at', updatedAt: false }, versionKey: false },
);
auditSchema.plugin(tenantGuard);
auditSchema.plugin(appendOnly);
auditSchema.index({ organizationId: 1, at: -1, _id: -1 });
auditSchema.index({ organizationId: 1, subjectId: 1, at: -1, _id: -1 });
// For the daily seal, which reads every organisation
auditSchema.index({ at: 1 });

export const AuditModel = model<AuditDoc>('AuditEntry', auditSchema, 'audit_log');
