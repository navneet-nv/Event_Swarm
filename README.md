# EL Swarm

**An AI agent for running events. Talk to it, and decide about every change it prepares.**

Say “the keynote is 30 minutes late”. EL Swarm finds the session, works out the new times, checks that no room and
no speaker is needed twice, and shows what would change. Nothing happens until a person says yes.

![The assistant heard that the keynote is late and prepared the change, which waits for approval](docs/images/assistant.png)

## What it does

**An assistant to type or talk to**

- Reads the schedule, finds clashes and free rooms, and prepares changes
- Voice in the browser in English, Hindi or both mixed. Interrupt it at any time, and it is quiet at once
- Works with OpenAI, Gemini or any service with the same API, and speaks through OpenAI, Deepgram, ElevenLabs or
  Sarvam. Every provider is one small file behind an interface
- Every step can be followed live, also after a broken connection
- An MCP server with the same tools, so that other AI apps can use an event too

**Messages to the people of an event**

- “The keynote is 30 minutes late, tell everyone affected” prepares both: the change, and an email with the new time
- A time or a room in the text that nobody has planned is refused, because a model that writes well can still be wrong
- The card shows who gets it, who cannot be reached, and how it will look. One click sends it, to exactly these people
- For each person the page says what really happened. “Sent” is never shown as “arrived”
- Everybody can leave with one click. Who left, and addresses that do not exist, are never written to again

**Phone calls that bring back an answer**

- “Call the speaker of the keynote and ask if half past nine is fine.” The card shows who is called and the first words,
  and the call can be practised in the browser before anybody is called
- The first words are spoken as they were approved: who calls, and that it is an AI. After that it is a conversation
  that can be interrupted, in English or Hindi
- On the phone the agent has one tool: writing down the answer. It cannot do anything else, whatever it is told
- The page shows yes, no and everything that was said. Who does not want calls is not called again, nobody is called
  between 21:00 and 9:00, and nobody is called twice because of a crash

![A call was practised in the browser before anybody is called](docs/images/calls.png)

**A helpline for visitors, set up without code**

- On the public page of an event, in writing and aloud, in the language of the question
- It knows the public schedule and what the organisers wrote down, and names its sources
- It finds answers by words and by meaning at once, so a question in Hindi finds an answer in English
- What it does not know goes on a list. One answer from a person, and the next visitor gets it at once
- It can have a phone number. Visitors call it from any phone, and talk to the same agent
- Every talk can be looked at: what was asked, each step, the sources, and how long the first word took

![A visitor asks where to park, and sees from which article the answer comes](docs/images/helpline.png)

**Registration and tickets**

- Kinds of tickets with limits, and a form with your own questions, built without code
- 200 people who want the last 50 places at the same moment get exactly 50
- A place is held for 30 minutes until the address is confirmed. What nobody confirms goes to the waiting list, in order
- The ticket is a page with a QR code. Who cannot come gives it back with one click
- Everybody with a ticket can be written to, and the list can be saved for Excel
- Tickets can cost something. The browser is never believed: only the payment service, asked by our server or in a signed
  message, decides whether the money is there. Money that comes too late or twice goes back by itself
- A refund needs somebody who may decide about money, and can never be more than was paid
- At the door, any phone becomes a scanner by opening a link. Volunteers need no account
- It works without internet, also after a restart, and tells everything later. If two phones without internet let in the
  same ticket, a supervisor sees it
- A lost phone is locked out with one click. It has names and hashes, no addresses and no codes

![A phone for the main gate is added by scanning a code](docs/images/check-in.png)

**For everybody with a ticket**

- They choose their sessions and see at once when two are at the same time. Their calendar follows when one of them moves
- After the event has begun they say how it is, with stars and a comment. Organisers read it without names
- Whoever was checked in gets a certificate with a code. Anybody can look up whether it is real
- They can save a copy of everything that is kept about them, or have it deleted. A test searches the whole database
  afterwards. A year after an event this happens by itself

**Hackathons and contests**

- Teams form with their ticket and a code of six letters, and hand in until a deadline by our clock
- Judges get a link and no account. What they choose stays on the phone until it is saved
- Projects are shared out so that nobody judges a team they know, and nobody has more than one project more than another
- Strict and generous judges are evened out, with the plain average beside it and an explanation in words
- Two people lock the results. A score after that is refused, and written down

**Money and sponsors**

- The budget in parts, with what is paid, approved and left. The database adds up in whole paise, and a test compares 50
  budgets made by chance with an independent count
- Anybody in the team asks, and finance decides. More than what is left needs a written reason, also when two people
  approve at the same moment
- A photo of a receipt fills in the form. The model only copies what is printed, and a person looks at each field
- The assistant knows the budget. If it says an amount that is not in there, code corrects it in the same answer
- Each sponsor can have a page with what was promised to them, what is done, and photos of it. They see no other sponsor

![The budget of an event in three parts, one of them over what was planned](docs/images/budget.png)

**The day of the event**

- A board with what is on, what is next and who is here, large enough to read from across the hall
- A watch officer finds problems before anybody asks: a session without a room, a speaker who is not here yet, a “no”
  on the phone, a door that went silent. These are rules in code, so the same day always gives the same list
- Volunteers report what is broken in a few seconds. Who takes a problem is shown to everybody
- “How is it going?” The assistant knows the same list

**Running an event**

- Organisations with six roles, invitations, and events in their own time zone
- A new event can begin with the plan of a hackathon, a conference, a college fest or a workshop, or as a copy of last
  year’s without its people
- A list of what is left to do, which looks at what is there instead of being ticked off
- A schedule in which no room and no speaker is ever booked twice, not even when two people save at the same moment
- When something is late, it works out up to three complete ways out: with the fewest changes, with the shortest delay,
  or with everybody in their room. Each says how many people have chosen what would move. 500 days made by chance never
  end in a clash
- A board with the rooms side by side. Sessions are dragged to another time or room, with the mouse, a finger or the
  keyboard, and it says at once what is in the way
- A history of the schedule: compare any version, and go back to it
- Import of people and schedules from CSV or Excel, with a check of every row before anything is saved, and an undo
- A public page for each event

![A talk is dragged to another hall, and the board says what is in the way](docs/images/board.png)

**Safety**

- The agent has two kinds of tools: read, and propose. There is no third kind, so nothing that somebody says or
  writes can make it act by itself
- A person approves exactly the content they saw. If one letter changes afterwards, it is not carried out
- A stop switch ends everything that is running within five seconds
- An audit log that only grows, with a daily hash that shows if somebody changed it
- No organisation can see, or even detect, the data of another one

## How it works

```
browser ── text ──────────────> API ──> agent ──> read tools ─────> facts from the database
        ── voice (WebSocket) ─>          │
        <── live steps (SSE) ──          └──────> propose tools ──> proposal
                                                                      │ a person approves
                                                                      v
                                          worker (BullMQ) ──> change + audit entry, in one transaction
```

- **Code does numbers, the model does language.** The model says “30 minutes later”. Code works out the times in the
  time zone of the event.
- **Voice is built for speed.** Hearing, thinking and speaking overlap: the first sentence is spoken while the second
  is still being written. Who speaks is decided by our own detection, so interrupting works the same with every
  provider. What was not heard is not remembered as said.
- **Work survives crashes.** A test kills the worker in the middle of a message to 200 people. Nobody gets it twice.

More about it: [agents and voice](docs/plan/06-agents-and-voice.md) · [the stack and why](docs/plan/00-STACK.md) ·
[the API](contracts/openapi.json)

## Built with

TypeScript everywhere · React 19, Vite, TanStack Query, Tailwind CSS · Node.js 26, Express 5, Zod · MongoDB, Redis,
BullMQ · WebSocket, Server-Sent Events, Web Audio · Model Context Protocol · Vitest, Playwright, axe

## Try it in two minutes

You need [Node.js](https://nodejs.org/) 26, [pnpm](https://pnpm.io/) 12 and Docker. No sign-in service is needed.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm demo
```

Open http://localhost:5273 and sign in as `demo@example.test`. An event is ready to play with. Put a key of OpenAI
into `apps/api/.env` as `AI_API_KEY`, and the assistant answers and can be talked to. Without a key everything else
works, and the assistant says that it is not connected.

## Tests

```bash
pnpm verify              # types, lint, tests and build
pnpm --filter web e2e    # whole journeys in a real browser (Edge on Windows), also by voice
```

They need the two databases from Docker (`docker compose up -d --wait`), but no keys and no internet. Accessibility
is checked in every journey, on a laptop and on a phone.

How good the assistant is, is measured with 132 questions in English, Hindi and both mixed: clear and unclear wishes,
questions with and without an answer, and attacks. This one needs a key and costs a few cents:

```bash
pnpm --filter api evals              # add: -- --times 3, to count only what works every time
```

## Where it stands

Everything above works and is tested. The models and voices are tested with stand-ins that follow the documentation of
each provider; scores with real ones will be added here. Emails go out through [Resend](https://resend.com/) and calls are made by [Twilio](https://www.twilio.com/) when its keys are set. Payments go through [Razorpay](https://razorpay.com/). None of the three has been tried with a real account yet. [PROGRESS.md](docs/plan/PROGRESS.md) has the details.

<details>
<summary><strong>Run it with real accounts, and put it online</strong></summary>

Sign-in needs a free [Clerk](https://clerk.com/) application with email sign-in.

```bash
docker compose up -d --wait
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

To send emails, add the key of a [Resend](https://resend.com/) account, an address of a domain that is verified there,
and the secret of a webhook to `/api/v1/webhooks/resend`. Without them, messages can be prepared but not approved.

For phone calls, add the account of [Twilio](https://www.twilio.com/) and one of its numbers. The API has to be online then,
because Twilio connects the sound of each call to it. Calls to India have to come from a number of another country.

For tickets that cost something, add the keys of [Razorpay](https://razorpay.com/). Begin with the test keys, with which no
money moves. Talk to an accountant about GST and invoices before you take real money.

Put the two Clerk keys into `apps/api/.env`, and the publishable key into `apps/web/.env` as well. Then start
`pnpm dev` and open http://localhost:5273.

Online, `render.yaml` describes the API on Render, and `apps/web/vercel.json` the website on Vercel (choose `apps/web`
as its root directory). The database is MongoDB Atlas, in the same region as the API. After a deploy that changes a
model, run `pnpm --filter api db:sync-indexes` with the address of that database.

Background jobs run inside the API while `RUN_WORKER_IN_PROCESS` is `true`. For more load, set it to `false` and start
`pnpm --filter api start:worker` as a second server. `pnpm --filter api stop-switch on` stops all actions for
everybody, and `pnpm --filter api check-audit` finds out whether somebody changed the audit log.

After a change to a route, `pnpm --filter api contract` writes the description of the API again. CI refuses a change
that would break existing clients.

</details>

## Folders

```
apps/api          the API and its worker: agents/, voice/, mcp/, jobs/, modules/
apps/web          the website
packages/shared   schemas, permissions and time zones, used by both
contracts         the description of the API, made from its routes
docs/plan         the plan, the decisions and the progress
```
