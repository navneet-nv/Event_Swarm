import { FILE_STATUSES, FILE_TYPES, type StoredFile } from '@elswarm/shared';
import { model, Schema, type Types } from 'mongoose';
import { tenantGuard } from '../../lib/tenant-guard.ts';

export type FileDoc = Pick<
  StoredFile,
  'name' | 'type' | 'size' | 'status' | 'problem' | 'isScanned'
> & {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  by: Types.ObjectId;
  /** Where the content is. Random, so that the name of a file leads nowhere. */
  storageKey: string | null;
  createdAt: Date;
};

const fileSchema = new Schema<FileDoc>(
  {
    name: { type: String, required: true, immutable: true },
    type: { type: String, enum: FILE_TYPES, required: true, immutable: true },
    size: { type: Number, required: true, immutable: true },
    status: { type: String, enum: FILE_STATUSES, default: 'waiting' },
    problem: { type: String, default: null },
    isScanned: { type: Boolean, default: false },
    by: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    storageKey: { type: String, default: null },
  },
  { timestamps: { updatedAt: false } },
);
fileSchema.plugin(tenantGuard);
fileSchema.index({ organizationId: 1, createdAt: -1, _id: -1 });
fileSchema.index({ organizationId: 1, status: 1, createdAt: 1 });

export const FileModel = model<FileDoc>('File', fileSchema, 'files');
