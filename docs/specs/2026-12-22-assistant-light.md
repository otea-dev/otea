# The light listener: a helper answers each message

Consumo 4. Follows `2026-12-20-assistant-without-the-day.md` and `2026-12-20-keeping-the-assistant-light.md`
(both on `feat/cost-bench`): 57 % of the assistant's cost is reading its own context again, and a fresh
helper per message took eight model turns before the first word, most of them reading Otea.

## The arm chosen

Arm C of that study (a helper for each message, the listener never reads it), with its two faults taken
out: the helper reads Otea with **one** command, and that command also is its instructions, so the
listener carries no helper text. Automatic, no notices, no session opened or cleared by Otea, nothing tied
to one harness.

## What stays in the listening session

- The assistant's text, as before (one sentence more).
- For each message of the person's: the wake of a few lines (the helper's task), the call that starts the
  helper, the helper's one-line end, and the next wait. It never has the message, the answer or what was
  read to answer it.
- Everything else the wait returns (a note, an escalation, an item in review, landed, a board with work
  and nobody listening, the older conversation to sort) is the listener's, as before: it launches the
  agents, which a helper cannot.

`otea wait --assistant --helpers` asks for this. The flag is the listener's own claim that its harness can
start a helper and wait for it; without it the wait is byte for byte what it was.

## What the helper gets, in one command

`otea attend <message> --as <assistant>`: short rules for answering; the new messages whole, with their
files and the ten messages before them (the assistant's own words included); the topics, the last turns
of the one the words are about; the state of the items named and of that topic's open items; what waits,
when the words ask; and how an item of each board is made (the create command with its required fields).
It answers with `otea say --reply-to`, ends with one line, and that line carries what only the listener can
do.

## First word

Four model turns (read the wake, start the helper; `attend`, `say`) against two or three for a listener
that answers itself. The person waits longer. The saving is in the units of a long day, not in time.

## How the invariants hold

| Invariant | How |
|---|---|
| Never lost | The hand-off marks the message heard, not read: `attend` marks it read, once its words are written out. A hand-off nobody read is not repeated: the next wait gives the words whole to the listener. Read and unanswered is the existing owed rule: brought back to the next wait, handed over once more, and the last time given to the listener whole |
| Never answered twice | The helper runs in the foreground, so no wait runs while it works. `attend` of an answered message says so and prints nothing of it. Unread messages that came before `attend` ran go to that same helper |
| A second message meanwhile | It stays unread. It is read by the running helper if it had not run `attend` yet, else the next wait hands it over, with the first and its answer in the talk the new helper reads |
| The proven session alone | A helper's commands run under the listener's harness, which is what the session guard already accepts. `attend` is added to the assistant's acts: another session is refused |
| `reply-to` and settling | Unchanged: the helper answers with `say --reply-to`; what it read with `attend` counts as read by the assistant, as with a wake |
| A project with no board of its own | Nothing is handed over: the onboarding is an interview the listener holds |

No new state in the database and no migration.

## Limits

- A harness that starts the helper in the background, against the wake's words, can start a second wait
  while the helper works: after `attend` the message is read and unanswered, so it would be handed over
  again and could be answered twice. Otea cannot see whether a helper still runs.
- A helper knows only what Otea holds and `attend` prints. A preference said long ago, in no topic the
  words match, is not there.
- The listener's session still grows, more slowly, and everything that is not a message of the person's
  (reviews, escalations) is still read by it.
