import { FailedJobPageSchema, PageQuerySchema } from '@elswarm/shared';
import type { JobSender } from '../../jobs/job-sender.ts';
import type { OrgEndpoints } from '../../lib/endpoint.ts';
import { listFailedJobs, retryFailedJob } from './failed-job.service.ts';

export function addFailedJobRoutes(route: OrgEndpoints, jobs: JobSender): void {
  route.get(
    '/failed-jobs',
    {
      summary: 'List background work that did not work, newest first',
      allow: 'jobs:manage',
      query: PageQuerySchema,
      response: FailedJobPageSchema,
    },
    ({ org, query }) => listFailedJobs(org, query),
  );
  route.post(
    '/failed-jobs/:failedJobId/retry',
    { summary: 'Try it again', allow: 'jobs:manage' },
    ({ org, params }) => retryFailedJob(org, params.failedJobId, jobs),
  );
}
