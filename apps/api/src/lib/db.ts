import mongoose, { type ClientSession } from 'mongoose';
import { z } from 'zod';

// Treats `$` operators inside filter values as plain data, which blocks query injection
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

const HelloSchema = z.object({ setName: z.string() });

export async function connectDb(uri: string, options: { autoIndex: boolean }): Promise<void> {
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 20,
    autoIndex: options.autoIndex,
    // A confirmed booking must survive the loss of one database server
    writeConcern: { w: 'majority' },
  });
  // Without transactions two sessions could take one room, so a server that has none is refused
  const hello: unknown = await mongoose.connection.db?.admin().command({ hello: 1 });
  if (!HelloSchema.safeParse(hello).success) {
    await mongoose.disconnect();
    throw new Error(
      'MongoDB must be a replica set. Atlas is one; locally use docker compose up -d',
    );
  }
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

export function isDbReady(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

const SNAPSHOT = { readConcern: { level: 'snapshot' } } as const;

/**
 * Everything in `work` is saved together or not at all. It can run more than once when another
 * request changed the same documents, so it must only touch the database.
 */
export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  return mongoose.connection.withSession((session) =>
    session.withTransaction(() => work(session), SNAPSHOT),
  );
}

/** Does `work` with all its checks, returns what came out, and undoes everything. */
export async function dryRun<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const undo = new Error('Undo a dry run');
  const result: T[] = [];
  try {
    await inTransaction(async (session) => {
      result.splice(0, 1, await work(session));
      throw undo;
    });
  } catch (error) {
    if (error !== undo) throw error;
  }
  return result[0] as T;
}
