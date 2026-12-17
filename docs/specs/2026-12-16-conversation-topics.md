# Conversation topics (B10), delta spec, 2026-12-16

## Goal
The person has one endless conversation with their assistant and can see it by topic: what was talked about, where each topic stands, open one and read only its messages with the time of each, and continue or cite it months later. The assistant groups as it answers; the person corrects it and that is final.

## Non-goals
Several chats, a topic to choose before writing, agents recording topics with commands of their own (removed in ea66e048, not to come back), a summary written by the assistant, the preferences of B4.

## Constraints (locked)
- One conversation. A topic is only how its turns are grouped. The unit is the turn (a person's message with its replies, or a piece of the assistant's news): `root`. A turn stands in one topic or more, or in none.
- How a turn gets its topic, the first that applies: the person said it (written in an open topic, or `#`); it cites a message of a topic; the assistant says it in the same `say` (`--topic <id>` or `--new-topic "<name>"`, repeatable); the one item it is about, when a topic holds that item; else none. A turn that names several items joins nothing by itself: in the trial that welded unrelated matters.
- What the person sets (a turn's topic, a name, a join) is never changed by the assistant, and the refusal says so. The assistant may rename only names it gave.
- Where a topic stands is read, never written: from the state of its items (waits for you, an agent works on it, done), else its last message, always with its date. In the trial 9 of 17 written lines were false by the end.
- The assistant gets the short list with the message (id, name, where it stands, items, last date): items not closed or touched in 48 h, the 8 most recent, and the ones whose words or items match; at most 12 topics and 1,400 characters. Told to reuse, and to create only if the person would not look for it under an older name; names say the matter, 2 to 5 words, in the person's language. A near-equal new name is answered with the one that exists.
- A message sent in a topic, or that cites, carries that context to the assistant (the topic's last messages, at most 3,000 characters), so it needs no other read.
- Every act of the person has an undo. Words are never rewritten. A count has one source (AGENTS.md invariants, `docs/internal/shown-facts.md`).
- The look and the behaviour are the approved mock, with the changes above.

## Context
`src/store/conversation.ts`, `src/app/conversation.ts` (`sayAsAssistant`, `readAsAssistant`), `src/app/assistant.ts` (wait), `src/core/agent-prompts.ts`, `src/cli/commands.ts` (`say`, `conversation`), `src/mcp`, `src/server/server.ts` (`/api/conversation*`); `ui/src/views/hablar/{HablarView,Side,Turns,Composer}.tsx`, `ui/src/conversation.ts`, `ui/src/assistant/AssistantHost.tsx`.

## Milestones
- **M1, the facts.** Before: turns have a kind and links. After: topics are stored (next migration; tables with names the removed ones did not use), assigned by the rule, listed and read by the API, corrected by the person (rename, move, stand also in, join, undo) and said by the assistant in `say`, with the short list in `conversation` and in the wait's answer. Existing turns: those about exactly one item that another turn is also about are grouped under that item's title; the rest stay with no topic. Criterion: tests through CLI and API replay a day (a topic said, one created, a near-equal name, a cite, a news by its item, a turn in two, the person's move kept against the assistant, a join and its undo, an upgrade from 0.11.0). Rollback: the tables are additive; with no topic the desk reads as today.
- **M2, the desk and the phone.** Before: Historial lists a card per message. After: the mock: the list of topics (waits for you, in progress, others; the line of when it was talked about; search in names and words), a topic open in the place of the conversation, the message's topic in the thread, `#` and «Retomar un tema», cite, rename, move, join, undo. Notes keeps its place over the list as one line that opens. Criterion: surface tests, and real-browser captures at 1280, 1440, 390 and 320, light and dark, read by the orchestrator.
- **M3, proof with the real conversation.** A copy of the owner's conversation on a throwaway home: the older turns sorted by an assistant in one pass the person asks for («Ordenar lo anterior»), 1,000 turns for speed (the list under 100 ms), docs with their Spanish twins. Criterion: the owner looks at their own topics and says how many they would move.

## End-to-end check
A real assistant session on a throwaway desk: three messages on two matters, interleaved; the Historial shows two topics with the right messages; the person continues the first and the assistant answers with its context.

## Open decisions (default taken)
- Notes: one line over the topics that opens in place.
- Pedido and Consulta: a small mark inside the topic; the filter goes, search stays.
- Mechanical news («launched an agent»): in the topic, folded with others in a row.
- Deleting a topic: none; joining or moving empties it, and an empty topic disappears.

## As built in M1
- Tables `talk_topics`, `talk_topic_turns`, `talk_topic_acts` and the column `conversation_messages.cites` (migration 71). The removed side topics' names (`topics`, `topic_turns`, `topic_links`, `topics_switch`, `otea topic`, the `topic_*` tools) are not used.
- One reading, `readTopics` (`src/app/topics.ts`), gives every surface a topic's name, turns, messages, items, days, last date, `totals` (each turn once) and `standing`, a key with its facts: `waits`, `working`, `queued`, `waiting_on`, `done`, `said`.
- The assistant says topics only in `say` (`--topic`, `--new-topic`, `--topic-name`) and reads one with `otea conversation --topic <id>`. The person's acts are the desk's signed-in routes: `POST /api/conversation/messages` (`topic`, `cites`), `POST /api/conversation/messages/:id/topic` (move, or also), `POST /api/conversation/topics/:id/name`, `POST /api/conversation/topics/:id/join`, `POST /api/conversation/topic-acts/:act/undo`; reads are `GET /api/conversation/topics[?search=]` and `GET /api/conversation/topics/:id`.
- Review round: the assistant may rename any name but the person's (a name Otea gave from an item's title at the upgrade is nobody's choice; once renamed it is the assistant's). A name the person types for a new topic always makes their topic unless it is the same name (case and spacing aside), and the answer says `reused`. «Fase 1» and «Fase 2» are two names: near-equal is for accents, capitals, plurals, small words and one slip in a long word (6 letters or more).
