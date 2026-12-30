# Agents

Notes for any agent working in this repository. Project commands are in `package.json`
(`npm run check` is the full gate; targeted tests: `npx vitest run <files> --maxWorkers=2`).

## Docs and their Spanish twins

`docs/<page>.es.md` is the Spanish text of `docs/<page>.md` (first line: the fingerprint of the English it follows).
A change to an English doc should update its twin (`npm --prefix site run docs:es` lists what is behind;
`-- --stamp <page>` after updating it), but is never blocked by it: a twin that is behind (its fingerprint is old) only
warns in the PR, structure and anchors included, and fails on the release PR. A twin whose fingerprint is current
must follow its English page (headings, code blocks, tables, images, links, anchors) or CI fails. See
`docs/development.md`, «The Spanish docs».

## Invariants

The owner's rule: what Otea shows must be true. One inconsistency (a «no agents» while two agents
show) costs the trust of the whole product, so a fact has one source and every surface reads it.
`docs/internal/shown-facts.md` lists every fact the desk and the phone derive from state, where it is
computed and what reads it.

**Before changing something an area below covers, read that area's file and run the guard tests of
the rows you touch.** A change often falls in several areas (a subject, a surface and a command):
read each. A new invariant gets a row, with its test, in its area's file; a new area gets a line
here. `src/agents-docs.test.ts` checks this index and keeps this file short.

### What the person sees and does

- [Waiting and counts](docs/internal/invariants/waiting.md): what waits for the person, any number or badge of it, Te toca and All projects, `otea pending`, waiting on someone else, the return card, recap, notifications and escalations, updates by time alone. `src/core/waiting.ts`, `src/app/pending.ts`.
- [Review: the decision](docs/internal/invariants/review-decision.md): Aprobar and Devolver (their text, presses, bar), advice and notices beside them, the desk's review, merge-only rounds, what a merge also carries, where the message to the person goes. `review-notices.ts`, `DecisionBar.tsx`.
- [Review: files and rounds](docs/internal/invariants/review-files.md): item rounds, what is new or unseen, attached files and their facts, captures, diffs, marks on pictures, the viewer, a failing view, rereading an item page. `ui/src/components/review/`, `src/core/pairing.ts`.
- [Diagrams](docs/internal/invariants/diagrams.md): reading and attaching a `.diagram.json`, its changes between rounds, looks and colours, arrows shaped by hand, stories. `src/core/diagram*.ts`, `ui/src/diagram-live/`.
- [Conversation and topics](docs/internal/invariants/conversation.md): the thread, «working on it» progress, topics (name, join, move, standing, older ones), lanes, scroll bar, the assistant's Markdown, links and pictures. `ui/src/views/hablar/`, `src/app/topics.ts`.
- [The assistant on the desk](docs/internal/invariants/assistant-desk.md): its state and name, offline, the orb and floating button, agents pill, who starts a worker, connect steps, the quota line. `ui/src/orb/`, `ui/src/listening.ts`, `ui/src/assistant/`.
- [First open and guide](docs/internal/invariants/onboarding.md): a project with no boards, the first board, a board draft arriving, the on-screen guide and its moments. `src/app/first-open.ts`, `ui/src/guide/`.
- [Phone and devices](docs/internal/invariants/phone.md): pairing offers, what a paired phone may publish or undo on a board, the installed PWA and its updates, unsent text and files a device keeps. `src/app/phone-*.ts`, `ui/src/board-review/`, `ui/src/offline/`.
- [Dictation](docs/internal/invariants/voice.md): microphone, voice models, audio privacy. `ui/src/voice/`, `src/app/voice-*.ts`.
- [The person's rules](docs/internal/invariants/rules.md): writing rules, which go with a task, what an assistant session is given, clash reviews, comment log, what surfaces say of a rule. `src/app/rules*.ts`, `ui/src/views/rules/`.

### Agents, commands and git

- [Agents and sessions](docs/internal/invariants/agents.md): claim and lease, holder alive, gone, stuck or quiet, `heartbeat`, progress notes, session guard, most agents at once, the name `otea`. `src/app/items.ts`, `src/cli/session-guard.ts`.
- [Waits and wakes](docs/internal/invariants/waits-wakes.md): `otea wait` (one item or board), `--wait`, what wakes the assistant or a worker, what it was already told, how fast. `src/app/assistant.ts`, `src/app/item-wait.ts`, `src/cli/wake-carry.ts`.
- [Questions and answers](docs/internal/invariants/questions.md): `otea ask`, how an answer reaches its asker or frees the item, `say --reply-to`, decisions shown as the person's. `src/app/answer-unread.ts`, `src/core/board/questions.ts`.
- [Agent text and handoff](docs/internal/invariants/agent-text.md): `otea handoff` and its options (commit, push, attach), the worker's and the assistant's prompt text, `otea next`, what a worker is handed, words kept as typed through CLI and MCP. `src/cli/handoff-one.ts`, `src/core/worker-text.ts`, `src/core/agent-prompts.ts`.
- [Git, gates and landing](docs/internal/invariants/landing.md): the pre-push check, protected branches, `handoff --no-changes`, git that does not answer, landing by Otea, who does the chores (paperwork). `src/app/gates.ts`, `src/app/landing.ts`, `src/cli/gitrepo.ts`.
- [Copies, files and disk](docs/internal/invariants/copies-files.md): worktree copies, tidying a closed item, leftover copies, stored files, uploads, freeing disk. `src/app/copy.ts`, `src/app/tidy.ts`.
- [Checks and turns](docs/internal/invariants/checks-turns.md): commands Otea runs at a handoff and their limits, the Width Lens report, turns for heavy tasks. `src/app/checks*.ts`, `src/app/turns*.ts`.
- [The direct assistant](docs/internal/invariants/assistant-direct.md): the assistant Otea itself runs, harness detection, versions and permissions, its turns, summaries, `@otea start`. `src/harness/`, `src/app/assistant-link.ts`, `src/server/turn-words.ts`.

### The computer and the app

- [Access and data](docs/internal/invariants/access-data.md): sign-in, keys and browser sessions, who may run a command (person or agent, a new command or MCP tool), deleting a project, reports, fault logs, tests never using the real Otea home. `src/cli/person-only.ts`, `src/app/trash.ts`.
- [Desktop app and updates](docs/internal/invariants/desktop-updates.md): update notices («What is new»), installing and restarting, the terminal's `otea`, npm update notice, AppImage menu entry, firewall, any new CLI option that takes a value. `desktop/src/`, `src/server/npm-update.ts`, `src/cli/value-options.ts`.
