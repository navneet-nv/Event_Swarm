import type { Schema } from 'mongoose';

/** For a log that only grows. In production the database user gets no right to change it either. */
export function appendOnly(schema: Schema): void {
  const refuse = () => {
    throw new Error('This log cannot be changed');
  };
  schema.pre(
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
  schema.pre('save', function () {
    if (!this.isNew) refuse();
  });
}
