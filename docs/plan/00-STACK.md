# The stack of this project

The plan in this folder was written for Python and PostgreSQL. This project uses the same stack as WearWise
instead. **Where this file and another file in the folder differ, this file is right.** What the plan asks
for stays the same; only the tools change.

| Job | In the plan | Here |
|---|---|---|
| Language | Python, TypeScript | TypeScript everywhere, Node.js 26, pnpm workspaces |
| API | FastAPI, Pydantic | Express 5, Zod schemas in `packages/shared` |
| Website | Next.js | React 19 with Vite, React Router, TanStack Query, Tailwind CSS, shadcn/ui |
| Database | PostgreSQL | MongoDB with Mongoose. Atlas in production |
| Background jobs | DBOS | BullMQ on Redis |
| Sign-in | Better Auth | Clerk |
| Files | S3 | In MongoDB (GridFS), behind `FileStorage`. Private, in the same backup, no further account. Move to a bucket when they outgrow the database. Cloudinary for public images later |
| AI | LangGraph, OpenAI | A loop of our own (`agents/agent.ts`) and any service with an OpenAI-compatible API, chosen in the environment |
| Email | Amazon SES | Resend, behind `EmailSender`. It knows an email again by its key, so a broken line does not mean a second copy |
| Phone calls | not planned | Twilio, behind `PhoneService` |
| Hosting | AWS, Render for staging | Render for the API and worker, Vercel for the website |
| Errors | Sentry | Sentry |

Stage 1 repairs version 1, which has its own repository. It does not apply here, and neither do S2-T11
(copy v1 data) and S4-T14 (retire v1).

## What PostgreSQL would have done for us

The plan chose PostgreSQL because it refuses some mistakes by itself. MongoDB does not, so the code has to,
and every one of these has a test that fails when the protection is removed.

| Risk | Protection here |
|---|---|
| One organisation reads another one's data | `requireOrg` checks membership on every request. Repositories take `organizationId`. `lib/tenant-guard.ts` stops any query that does not name one |
| Two sessions in one room at the same time | `changeSchedule` in `schedule.service.ts` first writes to the event (`lockSchedule`), so changes to one schedule wait for each other |
| One speaker in two places, also across events | `lockPeople` writes to every person in the session before the check, for the same reason |
| An organisation ends up without an owner | `lockMembers` in `organization.repo.ts` makes changes to members wait for each other. Every such change goes through `changeMembers`, which also reads the sender's role again |
| A proposal that skips its approval, or that an agent approves | `move` in `proposal.repo.ts` knows every allowed step, and `lib/collection-rules.ts` makes MongoDB check the same list and that a person approved |
| A change without its audit entry, or the other way round | Both are in one transaction |
| The audit log is edited | The model refuses. In production the database user must get insert and find rights only (S5-T01). `pnpm --filter api check-audit` compares the log with its daily hash |
| A worker dies in the middle of a campaign, and people get a message twice | DBOS would go on where it stopped; BullMQ starts the job again. So each recipient has a saved state, which becomes `attempting` before the service is asked. What a dead worker had in its hands becomes `unknown` and is never sent again by itself (`send-campaign.ts`) |
| Money moves twice, or for nothing | Each payment is one document that leaves the state `open` once. Our ID is the key of a refund at the service, and refunds of one ticket wait for each other (`lock` in `ticket.repo.ts`) |
| Redis forgets its jobs | The database knows what has to be done. `jobs/housekeeping.ts` asks for it again every minute |
| Nonsense in the database | `lib/collection-rules.ts` puts rules into MongoDB itself |

Two things follow from this:

- **MongoDB must be a replica set,** because transactions need one. Atlas always is. The API refuses to start
  without one.
- **Never write to `sessions` except through `changeSchedule`.** A script that does can double-book a room or a
  speaker, and its change is missing from the history.

## Decisions that are still open

- **Scheduling solver (S3-T06, S4-T10).** The plan uses Google OR-Tools, which has no official version for
  Node.js. Choose between a small Python service and a solver in TypeScript when that task starts.
- **Clerk** has a fee above its free number of users, and nobody can sign in while it is down.
