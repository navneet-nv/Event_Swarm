import { loadEnvOrExit } from '../config/load-env.ts';
import { connectDb, disconnectDb } from '../lib/db.ts';
import { brokenSeals } from '../modules/audit/seal.ts';

// pnpm --filter api check-audit   fails if somebody changed the audit log after it was sealed
await connectDb(loadEnvOrExit().MONGODB_URI, { autoIndex: false });
const broken = await brokenSeals();
await disconnectDb();
if (broken.length > 0) {
  process.stderr.write(`The audit log was changed afterwards on: ${broken.join(', ')}\n`);
  process.exit(1);
}
process.stdout.write('The audit log is what it was.\n');
