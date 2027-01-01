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
