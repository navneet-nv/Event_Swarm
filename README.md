# EL Swarm

Plan and run an event from one place. This is version 2, built from scratch. The plan is in
[docs/plan](docs/plan), and [PROGRESS.md](docs/plan/PROGRESS.md) shows how far it is.

## What works today

- Sign in, create organisations, and create events in their own time zone
- Rooms and sessions, as draft, published or cancelled
- Two published sessions can never have one room at the same time, even when people save in the same moment
- Invite people with a link that works once, for 7 days, and only for the address it was made for
- Six roles, checked on every request. Nobody can see or even detect another organisation's data
- An audit log entry for every change

Speakers, messages, tickets, payments and the AI assistant are not built yet.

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

They need the two databases from Docker, but no keys and no internet.

## Put it online

`render.yaml` describes the API on Render, and `apps/web/vercel.json` the website on Vercel (choose `apps/web`
as its root directory). The database is MongoDB Atlas, in the same region as the API. After a deploy that
changes a model, run `pnpm --filter api db:sync-indexes` with the address of that database.
