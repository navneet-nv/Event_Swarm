import { loadEnvOrExit } from '../config/load-env.ts';
import { connectDb, disconnectDb } from '../lib/db.ts';
import { setStoppedEverywhere } from '../modules/stop-switch/stop-switch.service.ts';

// pnpm --filter api stop-switch on    nothing is carried out any more, for any organisation
// pnpm --filter api stop-switch off
const state = process.argv[2];
if (state !== 'on' && state !== 'off') {
  process.stderr.write('Say on or off.\n');
  process.exit(1);
}
await connectDb(loadEnvOrExit().MONGODB_URI, { autoIndex: false });
const changed = await setStoppedEverywhere(state === 'on', 'operator');
process.stdout.write(
  `Actions are ${state === 'on' ? 'stopped' : 'allowed'} for everybody${changed ? '' : ', as before'}.\n`,
);
await disconnectDb();
