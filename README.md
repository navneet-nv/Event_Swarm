# EL Swarm

Plan and run an event from one place. This is version 2, built from scratch. The plan is in
[docs/plan](docs/plan), and [PROGRESS.md](docs/plan/PROGRESS.md) shows how far it is.

## What works today

- Sign in, create organisations, and create events in their own time zone
- Rooms and sessions, as draft, published or cancelled
- People with a part in a session: speaker, host, judge or mentor
- Two published sessions can never share a room or a speaker at the same time, even when people save in the same
  moment
- Every change to a schedule is a numbered version that can be compared and restored
- Invite people with a link that works once, for 7 days, and only for the address it was made for
- Six roles, checked on every request. Nobody can see or even detect another organisation's data
- An assistant for each event: it reads the schedule, finds clashes and free rooms, and prepares changes. It works
  with OpenAI, Gemini or any other service with the same API, and every step can be followed live
- Talk to the assistant in the browser, in English, Hindi or both mixed, and interrupt it at any time. Speech comes
  from OpenAI, Deepgram, ElevenLabs or Sarvam, with your own keys
- An MCP server with the same tools, for other AI apps. Each app gets a key for one event that can be taken back
- Proposals: an action is suggested, a person approves exactly that content, and only then it is carried out
- A stop switch for each organisation, and one for all: `pnpm --filter api stop-switch on`
- Import people and schedules from CSV or Excel: match the columns, see what every row would do, then confirm.
  It can be taken back for a day
- Files up to 10 MB with their own short-lived addresses. A file can only be used after its real type and its
  unpacked size were checked, and for viruses too if a ClamAV server is connected
- Background jobs that survive a crash, and a list for owners of what did not work
- A server log and error reports without personal data, where one ID leads from a click to the work done for it
- An audit log entry for every change, and a daily hash that shows if somebody changed the log

Messages, tickets and payments are not built yet. How the assistant and its voice work, and what comes next, is in
[06-agents-and-voice.md](docs/plan/06-agents-and-voice.md).

## Try it in two minutes

You need [Node.js](https://nodejs.org/) 26, [pnpm](https://pnpm.io/) 12 and Docker. No sign-in service is needed.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm demo
```

Open http://localhost:5273 and sign in as `demo@example.test`. An event is ready to play with. With a key of
OpenAI as `AI_API_KEY` in `apps/api/.env`, the assistant answers and can be talked to.

## Run it on your computer

You need [Node.js](https://nodejs.org/) 26, [pnpm](https://pnpm.io/) 12, Docker, and a free
[Clerk](https://clerk.com/) application with email sign-in.

```bash
docker compose up -d --wait
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Put the two Clerk keys into `apps/api/.env`, and the publishable key into `apps/web/.env` as well. Then:

```bash
pnpm dev
```

Open http://localhost:5273.

## Checks

```bash
pnpm verify              # types, lint, tests and build
pnpm --filter web e2e    # whole journeys in a real browser (Edge on Windows)
```

They need the two databases from Docker, but no keys and no internet. How good the assistant is, is measured with
120 questions in English, Hindi and both mixed. This one needs a key and costs a few cents:

```bash
pnpm --filter api evals              # -- --times 3 to count only what works every time
```

[contracts/openapi.json](contracts/openapi.json) describes the API. `pnpm --filter api contract` writes it again
after a change to a route, and CI refuses a change that would break existing clients.

## Put it online

Background jobs run inside the API while `RUN_WORKER_IN_PROCESS` is `true`. For more load, set it to `false` and
start `pnpm --filter api start:worker` as a second server.

`render.yaml` describes the API on Render, and `apps/web/vercel.json` the website on Vercel (choose `apps/web`
as its root directory). The database is MongoDB Atlas, in the same region as the API. After a deploy that
changes a model, run `pnpm --filter api db:sync-indexes` with the address of that database.
