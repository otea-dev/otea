# The assistant's connection: Otea holds the session

## Goal

The person writes in the Assistant view and the assistant answers there at once, word by word, with no
terminal open: Otea starts the agent they already have (Claude Code, Codex, Antigravity, OpenCode or any
other that speaks ACP), hands it each message and shows its answer, its model, effort, permissions and plan
quota. This is the way Otea offers first. Today's way (paste a text in a terminal) stays whole as the other
choice, with a switch in Settings, and is offered whenever the first is not supported or fails.

Measured on a trial, under the same conditions for both ways: about half the spend of today's way, 11 to 19 %
less wait, no difference in quality.

## Non-goals

- Workers and the refiner: they go on as today (the assistant launches them from its own session).
- A copy of the harness's own screen, its slash commands or its history.
- Otea signing anybody in: no login screen, no credential read, kept or shown.
- Showing a quota the harness does not give.

## Constraints (decided; do not ask again)

- **Two modes, one post.** `direct` and `manual`, per project. The person chooses; nothing starts a process on
  their plan before they did. A project that has an assistant today stays `manual` until they switch.
- **One interface, no branch by harness** outside its connector. What a harness has (models, efforts,
  permission modes, quota) is what it says it has; menus are drawn from that.
- The installed, unmodified program of the person, with their own sign-in and settings. Never a bundled one.
- **Truth first**: a state shown is a state known. A failure says why, in plain words, with what to do.
- What the person chose (harness, command, permission) is kept on this computer too: a project's database, which can
  come with a repository, starts nothing by itself and is never taken looser than that.
- A request for permission is one of the things that wait for the person, answered only where its command is whole.
- A message is never lost: until an answer is recorded it is owed, and either mode delivers it.
- Permissions default to the harness's automatic mode where it has one; else it asks. `full` only from the
  computer's signed-in desk, and so are mode and harness. Model, effort, a permission short of `full` and
  answering a request: the phone too. An agent with no permission modes follows its own settings, and Otea says
  so before it is connected.
- What a project makes an agent run as it opens (its hooks, its servers of tools) is named before connecting.
- The way back is always there: by hand from the desk at any moment, whatever state the program is in, with the
  conversation, the half answer and the messages owed kept.
- Parallel agents: the assistant decides how many; the person may set a maximum (1 to 9, or none), which Otea
  enforces when an agent claims.
- Markdown in answers: tables, lists, code, pictures of the project and `mermaid`; no HTML of the model's.
- Tests and runs use an Otea home of their own. Never the person's `~/.otea`: this branch migrates it.

## Context

`src/app/assistant.ts` (state, `assistantWake`), `src/cli/wake-carry.ts` (what a wake carries),
`src/app/conversation.ts` (`sayAsAssistant`), `src/cli/session-guard.ts` and `owner.ts` (whose command it is),
`src/app/presence.ts` (`noteHarness`), `src/server/stream.ts`, `src/server/server.ts` (routes, `assertConfigurable`),
`src/app/run-tree.ts` (ending a tree), `src/app/agent-prompts.ts`, `ui/src/views/hablar/*`,
`ui/src/components/{ConnectSteps,ProjectSettings,AssistantAgentsSetting}.tsx`, `ui/src/shell/{Rail,Topbar}.tsx`.
Contract: `src/core/assistant-link.ts`.

## How it works

1. **Connectors** (`src/harness/`): `claude` (stream-json), `codex` (`app-server`), `acp`. Each: start (new or
   resumed session), send (text, images), stop, set model / effort / permissions, usage, answer a request, close.
   Events: words, tool begun and done, request, turn done (with why it failed), ended. A silence limit ends a turn
   that gives no sign; a program that cannot be spoken to is `failed`, never a wait with no end.
2. **Holder** (`src/server/assistant-host.ts`), one per project in `direct`, inside the server:
   - starts the program when the person connects it, and then at need (a page of the project opens, a message,
     something for the assistant), in the project's folder; it greets once a page looks; after 30 min with nothing to do and no page open it closes it and keeps the session's
     id (`resting`); the next need resumes it. One that dies in use is started again once; a second time within
     5 min is `failed`.
   - takes the post as the project's assistant and notes the program as its bound session, so the commands it runs
     are the assistant's; the state everybody reads (`assistantStatus`) says listening, at work or offline from it.
   - takes each wake (`assistantWake` + `carryWake`), makes it a turn in words for a held session (no `otea wait`,
     no `otea say`), and records the answer with `sayAsAssistant`, acknowledging as the CLI does.
   - what the assistant says on its own (a background agent ended) is recorded as news.
   - stopped by the person: what it had written is kept, marked as stopped.
3. **Its text**: the assistant's own, with the rules of how the two talk replaced. Lines that begin with `@otea `
   at the end of an answer are for Otea and never shown: `links`, `request`/`consultation`, `topic`, `option`,
   `nothing` (say nothing). `otea wait --assistant` and answering with `otea say --reply-to` from a held session are
   refused with one sentence that says why; cards with `otea say` go on.
4. **Live words** (`GET /api/assistant/live`, SSE with content): a page that arrives in the middle gets what was
   written so far. Nothing of it is stored; the record is the message.
5. **Falling back**: `failed` keeps the messages owed. The page says what happened and offers trying again or
   connecting by hand, which switches to `manual`.
6. **The contract check**: see M4.

## Milestones

| | Criterion | Check |
|---|---|---|
| M1 connectors | The three connectors in TypeScript against fake programs: talk, pieces, tools, yes, no, stop, resume, model, effort, permissions, usage, every way of breaking (no start, silent, dies, unknown shapes) | `npx vitest run src/harness --maxWorkers=2` |
| M2 holder | A message posted over HTTP is answered through a fake program and recorded once; owed after a crash; the post, the bound session, resting, resuming, a second server, the switch both ways, permissions, the maximum of agents | `npx vitest run src/server/assistant-host.test.ts src/app/assistant-link.test.ts --maxWorkers=2` |
| M3 desk and phone | The screens over the real routes: title, box, streamed Markdown answer, request card, quota line, agents pill and maximum, Settings section with the switch and the check, connect steps with the direct way first, failure with its two ways out, at 320 to 3840 px, light and dark | ui tests, `node scripts/toast-check/link-talk-check.mjs`, `link-shell-check.mjs` |
| M4 contract | `npm run check:harness` runs the same steps against each program installed, with a local false model where the program lets us (no account, no cost), and says what works, what is missing and what broke; a scheduled workflow does it with the newest published versions; the product runs the quick part when it connects and when the version changed, and says it in Settings | `npm run check:harness` |
| M5 whole | A real Claude Code answers a real message on a test home through the desk; docs (EN and ES), `AGENTS.md` rows, «Otea never launches an agent» corrected wherever it is said | `npm run check` |

Order: M1; then M2, M3 and M4 at once over the contract file; then M5. Each closes with a fresh review.

**Before / after.** Before: Otea starts no agent, and the assistant reaches it only through the CLI. After: it
starts one program per project that asked for it. **Rollback:** `manual` is the old path untouched; the new tables
are read by nothing else.

## End-to-end check

`node scripts/harness/e2e.mjs`: a real server on a home of its own, a fake program, a message by HTTP, words over the
live stream, the answer recorded, a request answered, the program killed, the message owed, the switch to manual and
`otea wait --assistant` returning it.

## Open decisions (default taken)

- **What Otea starts of others** (settled): the program the person installed, unmodified, signed in by them, and only
  after they choose it. `manual` stays whole, so it is the way back if a harness ever stops allowing it.
- **Codex** is untested with a real account: its row says so («sin probar con una cuenta») until somebody does.
- **Default for a new project**: the direct way is offered first and takes one tap; it is never on by itself.
