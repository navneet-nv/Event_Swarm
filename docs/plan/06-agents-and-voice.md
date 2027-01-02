# Agents and voice

EL Swarm is a vertical AI agent for events: it knows one event, answers questions about it, and prepares
changes that a person approves. People can type to it or talk to it. This file says how, and comes before the
order in `PROGRESS.md`: the agent and voice tasks are built first, because they are the heart of the product.

## The path of one sentence

```
browser                     API                                                     outside
microphone ─ PCM16 ─┐
                    ├─ WebSocket ─> speech to text ─> agent ─> text to speech ─┐    Deepgram, Sarvam
loudspeaker <───────┘   (JSON)                          │                      │    ElevenLabs
text box ─────────────── SSE  <── run events <──────────┤ <── model ───────────┘    OpenAI, Gemini, ...
                                                        │
                                     read tools ────────┤   facts from the database
                                     propose tools ─────┘   a proposal that a person approves
```

Voice and text use the same agent, the same tools and the same limits. Voice only adds ears and a mouth.

## Rules

1. **Two kinds of tools.** A read tool returns facts. A propose tool creates a proposal. There is no third kind,
   so nothing that somebody says or writes can make the agent act by itself.
2. **The server knows who and where.** Organisation, event and person come from the session, never from the
   model. A tool has no parameter for them.
3. **Keys belong to the operator.** Every provider is behind a small interface and is chosen in the environment.
   Without a key the feature says that it is not connected.
4. **Everything can be looked up.** A run keeps its events with increasing numbers: what was said, which tools
   were used, what came back, how long it took.
5. **People can always interrupt.** Speaking while the agent speaks stops it at once. What was not heard is not
   remembered as said.
6. **Numbers and times come from code.** The model may repeat them, not work them out.

## Steps

| Step | What | Plan |
|---|---|---|
| A1 | Models behind one interface, tools, runs with limits, live events, chat, inbox for approvals | S3-T01, T04, T05, T13, S4-T03 |
| A2 | Voice in the browser: WebSocket, speech providers, interruption, latency | new |
| A3 | A helpline for each event that organisers set up without code, for visitors, with sources | S3-T10, S4-T13 |
| A4 | An MCP server, so that other AI apps can ask and propose | S3-T12 |
| A5 | Evaluation cases in English, Hindi and both mixed, and attacks | S3-T03, T11 |
| A6 | Phone calls, each one or each list approved by a person | S4-T08 |

Done so far: A1 to A4, A6, messages by email, and the cases of A5. None has spoken with a real model or voice yet, only with
stand-ins that follow the documentation of each provider.

## Phone calls

- **Approved one by one.** A proposal names at most thirty people and the exact first words. It can be practised in
  the browser first: the same agent, the same voice, and nothing is saved.
- **The opening is not left to a model.** Code builds it: who calls, that it is an AI, and the approved text. It is
  always spoken to its end. Everything after that can be interrupted.
- **One tool.** `finish_call` writes down yes, no or something else with one sentence, and hangs up. The agent knows
  the name of the person, the sessions they are in, and nothing else.
- **States.** waiting, dialing, ringing, talking, done. Each step is saved before the service is asked. If we do not
  know whether the phone rang, the call is `unknown` and is not made again by itself.
- **The line.** The service opens a WebSocket to a signed address that is good for one call. Sound comes as mu-law at
  8,000 samples per second. Before our voice is made that small, a filter takes out the tones that a phone cannot
  carry. Marks tell what was really played, so an interrupted sentence counts only as far as it was heard.
- **Limits.** Only between 9:00 and 21:00 at the event, five minutes at most, twenty seconds of silence, three calls
  at once. The stop switch hangs up. "No more calls" is kept for ever. What was said is deleted after 30 days.
- **Another service** is one file in `apps/api/src/phone`.
- **Calls to the helpline.** An organiser puts one signed address into the settings of their own number. We answer with
  the address of a line that is good for two minutes, and then it is the same talk as in the browser, except that we
  speak first. The number of the caller is never read, so it cannot be kept.

## The helpline for visitors

- **The same engine, another agent.** Visitors get tools, a prompt and a daily allowance of their own. The context
  of a visitor leaves out drafts, so no tool can show one.
- **No account.** A visit is a signed pass in the browser tab, good for twelve hours. We do not know who somebody
  is, visitors cannot read each other's answers, and their questions delete themselves after 30 days.
- **Sources.** The model puts the number of an article behind a sentence. Code takes the numbers out while the text
  is written, and shows the titles below. A number that no article has is dropped.
- **Search.** By words (BM25, with Hindi) and by meaning (embeddings) at once. The two rankings are put together by
  place. An event has a few hundred pieces at most, so this runs in the API and needs no search server.
- **Learning.** What it does not know goes on a list, where the same question counts up. The answer of a person
  becomes an article.

## How a talk works

- **Messages.** JSON over one WebSocket, with 16-bit sound at 24,000 samples per second as Base64. All of them are in
  `packages/shared/src/schemas/voice.ts`. A browser cannot send its sign-in with a WebSocket, so it first gets a
  signed address that is good for one minute.
- **Who speaks.** `voice/vad.ts` decides that from the loudness, compared with the quietest moment of the last two
  seconds. Recognisers can do this too, but each in its own way and some not at all. With our own, interrupting
  works the same with every provider.
- **Speed.** Ears, agent and mouth work at the same time. The first sentence is spoken while the model still writes
  the second. Each answer reports three times: when the question was understood, when the first word was written and
  when the first sound was ready.
- **Interrupting.** When somebody speaks, the model, the voice and the loudspeaker stop at once. The browser reports
  how much it has played, so the conversation only remembers what was really heard.
- **Providers.** `voice/speech.ts` has two small interfaces. A new provider is one file in `voice/providers`.
