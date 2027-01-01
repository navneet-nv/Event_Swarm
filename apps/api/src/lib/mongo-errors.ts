import { mongo } from 'mongoose';

const DUPLICATE_KEY = 11_000;

export const isDuplicateKey = (error: unknown) =>
  error instanceof mongo.MongoServerError && error.code === DUPLICATE_KEY;
