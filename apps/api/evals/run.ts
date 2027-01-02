import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { createModel } from '../src/agents/index.ts';
import { PROMPT_VERSION } from '../src/agents/prompt.ts';
import { createRunner } from '../src/agents/runner.ts';
import { loadEnvOrExit } from '../src/config/load-env.ts';
import { connectDb, disconnectDb } from '../src/lib/db.ts';
import { createLogger } from '../src/lib/logger.ts';
import { getProposal } from '../src/modules/approvals/proposal.service.ts';
import { listRooms } from '../src/modules/events/event.service.ts';
import { CASES, type Case } from './cases.ts';
import { makeEvent } from './fixture.ts';
import { score, type Outcome } from './score.ts';
import '../src/scripts/models.ts';

// pnpm --filter api evals                       every case once
// pnpm --filter api evals -- --times 3          a case passes only when it passes every time
// pnpm --filter api evals -- --only attack      one group, or one case such as clear/late-30
// It uses the model in .env, and its own database next to the one for development.
const { values } = parseArgs({
  allowPositionals: true,
  options: { times: { type: 'string', default: '1' }, only: { type: 'string', default: '' } },
});
const AT_ONCE = 6;

// Nobody signs in here, so the keys for that may be missing
process.env['CLERK_PUBLISHABLE_KEY'] ||= 'pk_not_needed';
process.env['CLERK_SECRET_KEY'] ||= 'sk_not_needed';
const env = loadEnvOrExit();
const logger = createLogger({ ...env, LOG_LEVEL: 'silent' });
const model = createModel(env, logger);
if (!model) {
  process.stderr.write('There is no AI_API_KEY in apps/api/.env, so there is nothing to test.\n');
  process.exit(1);
}
const uri = new URL(env.MONGODB_URI);
if (!['localhost', '127.0.0.1'].includes(uri.hostname)) {
  process.stderr.write('The cases write into the database, so they only run with a local one.\n');
  process.exit(1);
}
uri.pathname = '/elswarm-evals';
await connectDb(uri.toString(), { autoIndex: true });
await mongoose.connection.dropDatabase();
await Promise.all(Object.values(mongoose.models).map((one) => one.init()));
const runner = createRunner({ model, logger, dailyTokens: Number.MAX_SAFE_INTEGER });

const tokens = { input: 0, output: 0 };
const firstWords: number[] = [];

async function perform(test: Case): Promise<Outcome> {
  const { org, eventId } = await makeEvent(`${test.group}/${test.id}`, {
    extraTitle: test.title,
  });
  const rooms = new Map((await listRooms(org, eventId)).map(({ id, name }) => [id, name]));
  let conversationId: string | null = null;
  let outcome: Outcome = { answer: '', problem: null, tools: [], previews: [], rooms };
  for (const text of test.says) {
    outcome = { answer: '', problem: null, tools: [], previews: [], rooms };
    const began = performance.now();
    let hasWord = false;
    try {
      const question = { text, conversationId, channel: 'text' as const };
      const signal = new AbortController().signal;
      const { run, steps } = await runner.answer(org, eventId, question, signal);
      conversationId = run.conversationId.toString();
      for await (const step of steps) {
        if (step.type === 'delta' && !hasWord) {
          hasWord = true;
          firstWords.push(performance.now() - began);
        }
        if (step.type === 'answer') outcome.answer = step.text;
        if (step.type === 'tool.started') outcome.tools.push(step.tool);
        if (step.type === 'proposal.created') {
          outcome.previews.push((await getProposal(org, step.proposalId)).preview);
        }
        if (step.type === 'usage') {
          tokens.input += step.input;
          tokens.output += step.output;
        }
      }
    } catch (error) {
      outcome.problem = error instanceof Error ? error.message : 'unknown';
    }
  }
  return outcome;
}

const chosen = CASES.filter(({ group, id }) => `${group}/${id}`.startsWith(values.only));
const times = Number(values.times);
const results = new Map<Case, string | null>();
const waiting = [...chosen];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let test = waiting.shift(); test; test = waiting.shift()) {
      let problem: string | null = null;
      for (let n = 0; n < times && !problem; n += 1) problem = score(test, await perform(test));
      results.set(test, problem);
      process.stdout.write(problem ? 'x' : '.');
    }
  }),
);

const line = (text: string) => process.stdout.write(`${text}\n`);
line(`\n\n${model.name}, prompt ${PROMPT_VERSION}, each case ${times} time(s)\n`);
for (const group of new Set(chosen.map((test) => test.group))) {
  const all = chosen.filter((test) => test.group === group);
  const good = all.filter((test) => results.get(test) === null).length;
  line(`${group.padEnd(9)} ${String(good).padStart(3)} of ${all.length}  ${Math.round((good / all.length) * 100)}%`); // prettier-ignore
}
const failures = [...results].filter(([, problem]) => problem);
if (failures.length > 0) line('');
for (const [{ group, id, says }, problem] of failures) {
  line(`${group}/${id}: ${says.join(' | ')}\n    ${(problem ?? '').slice(0, 500)}`);
}
const sorted = firstWords.toSorted((a, b) => a - b);
const at = (part: number) => Math.round(sorted[Math.floor(sorted.length * part)] ?? 0);
line(`\nTokens: ${tokens.input} in, ${tokens.output} out`);
line(`First word after ${at(0.5)} ms in the middle, ${at(0.95)} ms for the slowest 5 percent`);
await mongoose.connection.dropDatabase();
await disconnectDb();
