# Agents

Notes for any agent working in this repository. Project commands are in `package.json`
(`npm run check` is the full gate; targeted tests: `npx vitest run <files> --maxWorkers=2`).

## Invariants

A change that touches an invariant runs its guard test. A new invariant gets a row and a test.

The owner's rule: what Otea shows must be true. One inconsistency (a «no agents» while two agents
show) costs the trust of the whole product, so a fact has one source and every surface reads it.
`docs/internal/shown-facts.md` lists every fact the desk and the phone derive from state, where it is
computed and what reads it.

| Invariant | Guard test |
|---|---|
| What waits for the person is one rule (`src/core/waiting.ts`: your turn, or stuck, plus what is no item). A decision is one thing the person must decide and counts once: the assistant's card that acts on an item waiting for them (send it back, drop it: `message.action`) IS that item's decision, shown on the item's row; a question that asks something else about it (a choice, a date) is a decision of its own, its row naming the item (`coversItem`). `otea pending`, the projects overview, the notifier, the desk's rail, tab bar, title, Te toca, Hablar's strip and the tray all give the number the rule gives | `src/app/shown-facts.test.ts`, `ui/src/shown-facts.test.tsx` |
| An item is «being worked by X» only while X's session is alive (the judgement the CLI makes when another agent claims: `sessionEnded`). When the holder's harness is gone the server presents no lease and an expired one marked `gone` (`src/app/items.ts`), so Stuck counts it at once (or, with another agent waiting, it is back in the queue) and every row says who left and when, never «is on it»; the stored lease stays for exclusivity | `src/cli/worker-gone.test.ts` (a real killed process), `ui/src/views/toca/holder-left.test.ts` |
| An item the person marked as waiting on someone else (`item.waitingOn`) is no wait of theirs: `waitsForPerson` leaves it out of every count and Te toca lists it apart, with who and since when; agents read it in `otea show` and `otea pending` | `src/app/shown-facts.test.ts`, `src/app/waiting-on.test.ts`, `ui/src/shown-facts.test.tsx` |
| The sections of Te toca add up to its number; a report from an agent and a board with no agent are not «Questions for you» | `ui/src/shown-facts.test.tsx` |
| The assistant's state and what waits for it are one object (`assistantView`, read once by the desk as `app.assistant`); a new session may take the role exactly when it reads offline; what waits is said by what each is (messages, notes, reports), never as messages | `src/app/shown-facts.test.ts`, `ui/src/shown-facts.test.tsx` |
| What the assistant asks the person is pending's `assistant` entries read by the one rule that counts Te toca (`askedOf`, `ui/src/orb/orb-state.ts`); the assistant's living mark says only a state read from the desk's data (offline, message, acting, thinking, listening), and a chip over a message says exactly the `context` it sends | `ui/src/orb/orb-state.test.ts`, `ui/src/shown-facts.test.tsx`, `ui/src/assistant/view-context.test.tsx` |
| «Agents» are the agents that take items: the pill, its menu and the notices count the same ones; the assistant has its own place | `ui/src/shown-facts.test.tsx` |
| The round of an item is one reading (`roundOf` in `ui/src/rounds.ts`: the server's `item.round` on a board, else one plus every send-back with notes); Te toca, the board's rows and Triage's card call it, none has its own formula | `ui/src/shown-facts.test.tsx` |
| The number on «Lo que salió» (notes that ask the person) is pending's (`bandejaAsking(app.pending)`), read with the rest of pending, never counted from the Bandeja's own list | `ui/src/shown-facts.test.tsx`, `ui/src/views/hablar/Bandeja.test.tsx` |
| The day's recap never says less than it said (the feed keeps the whole day) | `ui/src/views/toca/today-busy-day.test.ts` |
| The words of the person and of the agents (a title, a field, a note, a doubt) leave Otea as they came in, on every surface: the MCP tools put only Otea's own sentences in the tools' words (`wait { turn }`), never a title that holds `--since` (`wordsToKeep`, `src/mcp/words.ts`); the CLI and the desk never rewrite them | `src/mcp/text-passes-through.test.ts` |
| Every Aprobar (the item page, the phone's dock, Review one by one, the desk's reader and the phone's reader) says the same advice from one source (`reviewNotices`, `ui/src/views/detail/review-notices.ts`): all of it, each agent's latest (`advicesAfterHandoff`, `src/core/board/advice.ts`), the assistant's first; no agent's words take another's place, and an agent that is neither the assistant nor the one that delivered the item is marked «unverified» | `ui/src/views/detail/review-notices.test.tsx`, `src/app/advice.test.ts` |
| A review round that only merges main into what the person approved is one reading (`mergeRoundIn`, `src/core/board/merge-round.ts`; `item.mergeRound` on the server): Your turn, Talk's chip, `otea pending`, the card and the page say so, and «only the merge changed» and «they approved the rest» are said only of a round Otea checked at the handoff, never on the agent's word: an unchecked one says it came back after another change landed and that Otea did not check what else changed | `src/app/merge-round.test.ts`, `src/cli/merge-unchecked.test.ts`, `ui/src/views/toca/merge-review.test.ts` |
| What Otea writes on its own is signed `otea`, never as the person: no event or record of Otea's own code carries `kind: 'human'` | `src/app/otea-acts.test.ts`, `src/app/board-migration.test.ts` |
