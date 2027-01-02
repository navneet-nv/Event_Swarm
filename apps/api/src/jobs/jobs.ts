import { z } from 'zod';

const IdSchema = z.string().regex(/^[0-9a-f]{24}$/);

/**
 * Three queues, so that a large campaign or a slow model cannot hold up a small urgent job.
 * `atOnce` is how many jobs of a queue one worker does at the same time.
 */
export const QUEUES = {
  default: { atOnce: 5 },
  email: { atOnce: 2 },
  ai: { atOnce: 2 },
} as const;
export type QueueName = keyof typeof QUEUES;
export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

type JobType = {
  queue: QueueName;
  /** IDs only. The worker reads the rest from the database, where it is up to date. */
  data: z.ZodType;
  /** The same work always has the same ID, so asking for it twice does it once. */
  id: (data: never) => string;
  /** For the list of failed jobs, in words that an owner understands. */
  label: string;
};
const job = <Data extends z.ZodType>(type: {
  queue: QueueName;
  data: Data;
  id: (data: z.output<Data>) => string;
  label: string;
}) => type satisfies JobType;

/** Every kind of job. What each one does is in processors.ts. */
export const JOBS = {
  'proposal.carry-out': job({
    queue: 'default',
    data: z.strictObject({ organizationId: IdSchema, proposalId: IdSchema }),
    id: ({ proposalId }) => proposalId,
    label: 'Carry out an approved action',
  }),
  'campaign.send': job({
    queue: 'email',
    // A campaign is sent in parts, each a job of its own, so that others get their turn in between
    data: z.strictObject({ organizationId: IdSchema, campaignId: IdSchema, part: z.number() }),
    id: ({ campaignId, part }) => `${campaignId}.${part}`,
    label: 'Send a message to a group',
  }),
  'calls.dial': job({
    queue: 'default',
    // Comes back every few seconds while somebody is called, so that the others get their turn
    data: z.strictObject({ organizationId: IdSchema, listId: IdSchema, round: z.number() }),
    id: ({ listId, round }) => `${listId}.${round}`,
    label: 'Call people',
  }),
  'ticket.send': job({
    queue: 'email',
    data: z.strictObject({
      organizationId: IdSchema,
      registrationId: IdSchema,
      at: z.number(),
      about: z.enum(['ticket', 'refund']),
    }),
    id: ({ registrationId, at, about }) => `${registrationId}.${at}.${about}`,
    label: 'Send a ticket',
  }),
  'payment.refund': job({
    queue: 'default',
    data: z.strictObject({ organizationId: IdSchema, refundId: IdSchema }),
    id: ({ refundId }) => refundId,
    label: 'Send money back',
  }),
  'file.check': job({
    queue: 'default',
    data: z.strictObject({ organizationId: IdSchema, fileId: IdSchema }),
    id: ({ fileId }) => fileId,
    label: 'Check a file',
  }),
  'import.step': job({
    queue: 'default',
    data: z.strictObject({ organizationId: IdSchema, importId: IdSchema, round: z.number() }),
    id: ({ importId, round }) => `${importId}.${round}`,
    label: 'Import a file',
  }),
  'articles.embed': job({
    queue: 'ai',
    data: z.strictObject({ organizationId: IdSchema, eventId: IdSchema, at: z.number() }),
    id: ({ eventId, at }) => `${eventId}.${at}`,
    label: 'Prepare articles for the helpline',
  }),
  /** Finds what was forgotten, for example because Redis lost its jobs. */
  housekeeping: job({
    queue: 'default',
    data: z.strictObject({}),
    id: () => 'now',
    label: 'Housekeeping',
  }),
  'audit.seal': job({
    queue: 'default',
    data: z.strictObject({}),
    id: () => 'now',
    label: 'Seal the audit log',
  }),
};
export type JobName = keyof typeof JOBS;
export const JOB_NAMES = Object.keys(JOBS) as JobName[];
export type JobData<Name extends JobName> = z.output<(typeof JOBS)[Name]['data']>;

export const isJobName = (name: string): name is JobName => name in JOBS;
// BullMQ does not allow a colon in an ID
export const jobId = <Name extends JobName>(name: Name, data: JobData<Name>): string =>
  `${name}.${(JOBS[name].id as (data: JobData<Name>) => string)(data)}`;
