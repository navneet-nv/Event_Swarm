import { model, Schema, type Types } from 'mongoose';

export type UserDoc = {
  _id: Types.ObjectId;
  clerkUserId: string;
  email: string;
  name: string;
  deletionRequestedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
};

const userSchema = new Schema<UserDoc>(
  {
    clerkUserId: { type: String, required: true, unique: true },
    email: { type: String, default: '' },
    name: { type: String, required: true },
    deletionRequestedAt: Date,
  },
  { timestamps: true, strict: 'throw' },
);

export const UserModel = model<UserDoc>('User', userSchema, 'users');
