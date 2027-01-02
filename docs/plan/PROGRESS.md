# Progress

Update this at the end of each task, including anything left open.

## Stage 2: Platform

- [x] S2-T01 · Create the new structure · done
- [x] S2-T02 · Database and migrations · done for organisations, events, rooms, sessions and the audit log. Other tables come with their tasks
- [x] S2-T03 · Keep organisations apart · done
- [ ] S2-T04 · Sign-in. Clerk is connected and tested with a stand-in. **Open:** real Clerk keys, two-factor for owner and finance
- [x] S2-T05 · Organisations, roles and invitations · done. Invitations are links to copy until email exists (S4-T07). **Open:** deleting an account has to hand over or close organisations first
- [x] S2-T06 · Events, rooms, sessions and people · done. The fuzz test is our own (`tests/contract.test.ts`), because Schemathesis needs Python
- [x] S2-T07 · Approvals and the audit log · done, with three kinds of action: changes to a schedule, messages and phone calls. Other kinds come with their tasks. **Open:** the daily hash of the audit log is in the database and in the server log; give it a storage of its own in S5-T01
- [x] S2-T08 · Background jobs that survive a crash · done. Emails go through Resend (S4-T07), which is tested with a stand-in. The queue for AI waits for Stage 3
- [x] S2-T09 · Files · done. Without a ClamAV server (`CLAMAV_ADDRESS`) files are not scanned for viruses, and each file says so. Reading PDF text comes with S3-T10
- [x] S2-T10 · Import people and schedules · done. The columns are guessed by rules; a model can suggest them from Stage 3. Sessions are imported as drafts. Free text is not read yet
- [ ] S2-T11 · Copy v1 data across. Does not apply: see 00-STACK.md
- [ ] S2-T12 · See what is happening. The log has the same ID from a click to the job that does the work, and no personal data. Error reports go to Sentry when `SENTRY_DSN` is set. **Open:** timings of each step (OpenTelemetry), and a staging environment, which needs accounts
- [ ] Gate 2

## Stage 3: Agents

Built in the order of [06-agents-and-voice.md](06-agents-and-voice.md): the assistant first, then voice.

- [x] S3-T01 · One place for models · done for any service with an OpenAI-compatible API, with a second one as a backup and a limit of tokens per day. **Open:** limits in money with a warning at 80%, the weekly look at shutdown lists
- [ ] S3-T02 · See every step. Organisers can look at each talk with the helpline: steps, sources, the time to the first word, and how many questions it answers by itself. Every run keeps its model and the version of its prompt. **Open:** traces in Langfuse, costs in money
- [ ] S3-T03 · Tests for AI quality. 132 cases with a score for each group (`pnpm --filter api evals`). **Open:** the first scores with a real model, a comparison of two, and a run in CI, which needs a key there
- [x] S3-T04 · Tools · done for the schedule, for messages and for calls. Tools for budget and documents come with those parts
- [ ] S3-T05 · The planner. One agent with tools and limits instead of a fixed plan; runs, conversations and cancelling work. **Open:** the scores, which need S3-T03
- [x] S3-T06 · Scheduling with a solver · done with a search of our own instead of OR-Tools, which has no version for Node. 150 sessions in 12 rooms take about 12 ms. The assistant names the ways and a person chooses. Breaks that cannot move are named with the question. **Open:** hours in which a speaker can come, equipment, sessions that must come after others, explanations by a real model
- [x] S3-T07 · Communications · done for email: the assistant writes to the people of chosen sessions, and code checks each time and room in the text. WhatsApp comes with S4-T08. **Open:** the scores with a real model
- [ ] S3-T08 · Content
- [x] S3-T09 · Budget and logistics · done: sums by the database, the assistant with a check of every amount it says, and receipts read from a photo that a person compares before anything is saved. Readiness is the checklist of S4-T02 and the board of the day. **Open:** reading a receipt with a real model, questions about money in the quality tests
- [x] S3-T10 · Q&A with sources · done as the helpline of an event, by text and voice. Articles are written in the app and found by words and by meaning. **Open:** reading PDF files, a check against bots (Turnstile needs a key), the scores with a real model
- [ ] S3-T11 · Safety
- [x] S3-T12 · Open it to other AI apps · done for the version of 2026-07-28 and for older clients. People make a key for each app and can take it back. **Open:** sign-in with OAuth instead of a key, which Clerk offers
- [x] S3-T13 · Live progress · done
- [ ] S3-T14 · The watch officer. Twelve kinds of problems found by rules in code, each told once, with who looks after it and a sentence for the assistant. **Open:** writing to the next person when nobody reacts, rules for equipment, shifts and the budget, which do not exist yet
- [ ] Gate 3

## Stage 4: Product

- [x] A6 · Phone calls (see [06-agents-and-voice.md](06-agents-and-voice.md)) · done with Twilio, tested with a stand-in that speaks its protocol over real connections. Visitors can also call the helpline, on a number that the organisers bring. **Open:** a real account, other providers for India such as Exotel or Plivo
- [ ] S4-T01 · Design system and app frame. Done: colours for light and dark, a menu beside each page that shows only what a role can use and how many suggestions wait, a front page, shared states for loading and errors, checks with axe in every journey. **Open:** search over everything, Hindi for the texts of the site
- [x] S4-T02 · Create an event · done: four templates, a checklist that follows the real state, a copy of an old event without its people, and one click that publishes all drafts. **Open:** watching three real people do it
- [x] S4-T03 · Schedule board, approvals and chat · done. The board works with the mouse, a finger and the keyboard, shows clashes while something is held, and has an undo. With 150 sessions in 12 rooms one move takes about 10 ms on a laptop (it was 320 ms before the clocks of a time zone were kept). **Open:** typing the number of recipients before a large message
- [ ] S4-T04 · Public event page and registration. The page with text and schedule works. Registration has kinds of tickets with limits, a form that is built without code, places that are held until an address is confirmed, a waiting list in order, and a ticket with a QR code. **Open:** sponsors, share images, teams, promo codes, conditions in the form, a question for the age, and a check against bots (Turnstile needs a key)
- [ ] S4-T05 · Payments. Done with Razorpay, tested with a stand-in: holding a place for 15 minutes, signed news in any order and number, asking by ourselves when news is missing, money that comes too late or twice, refunds in parts with an approval. **Open:** a run with the test keys of a real account (the security rules of the site for their form are not documented, so check those first), a daily comparison of totals, invoices and GST, which need an accountant
- [x] S4-T06 · QR tickets and check-in without internet · done, in another way than planned: the code is 128 random bits instead of a signature, and a phone keeps hashes of all codes. So nothing can be forged, old browsers need no special support, and there is no key to lose. Volunteers get a link instead of an account. **Open:** a trial with real phones at a real door, taking a wrong check-in back, doors with a list of their own
- [ ] S4-T07 · Email that arrives. Sending with Resend instead of SES, one click to leave, news about bounces and complaints, and a stop when more than 4% fail. **Open:** a real account with a domain (SPF, DKIM, DMARC), invitations by email, a second approval for large lists, emails with pictures
- [ ] S4-T08 · WhatsApp
- [ ] S4-T09 · Social publishing
- [x] S4-T10 · Hackathon: teams, projects, judging · done. Projects are shared out by a small algorithm of our own instead of OR-Tools. **Open:** a board for people who look for a team, files with a project, a summary by the AI for judges
- [x] S4-T11 · Sponsors, vendors and spending · done: stages, promises with a date and a photo, a page for each sponsor, and purchases that need a reason when they are over the budget. **Open:** letters to sponsors written by the assistant, comparing offers side by side, matching an order with its delivery and invoice
- [ ] S4-T12 · The event day. The board and reporting problems work. **Open:** shifts of volunteers, a page for each speaker, the emergency message, a summary of the day, a rehearsal with real people
- [ ] S4-T13 · The attendee’s side. The page of a ticket has the code, a schedule of one’s own with a warning about clashes, a calendar address that follows changes, feedback without a name, a certificate that anybody can check, and “my data” to save or delete. Visitors can ask the helpline. **Open:** announcements and a map on that page, feedback for single sessions, themes in the comments by the AI, correcting a name. How soon a calendar program reads the address again is up to that program
- [ ] S4-T14 · Retire v1. Does not apply: see 00-STACK.md
- [ ] Gate 4

## Stage 5: Launch

- [ ] S5-T01 · Production hosting as code
- [ ] S5-T02 · Safe releases
- [ ] S5-T03 · Secrets and keys
- [ ] S5-T04 · Know before users do
- [ ] S5-T05 · Load tests
- [ ] S5-T06 · Caching and limits
- [ ] S5-T07 · Backups and disaster
- [ ] S5-T08 · Security review
- [ ] S5-T09 · Privacy and India’s DPDP Act. People with a ticket can save and delete what is kept about them, and one year after an event it is deleted by itself. **Open:** the list of data and services, the privacy notice, people who are only in the address book, what to do after a leak
- [ ] S5-T10 · Plans, billing and support
- [ ] S5-T11 · Drills and written steps
- [ ] S5-T12 · Go live in steps
- [ ] Gate 5: ready for customers
