import { SILENT_AFTER_MS } from './agent-status.ts';

// Otea's agent guide: how an agent works a board, in one text. The MCP server gives it as its
// instructions on initialize, and `otea board`'s index prints it first, for an agent on the command
// line, where the AGENTS.md block sends it (that block holds no copy). Every agent reads it once a
// session, so every word costs: keep it short.
export const AGENT_GUIDE = [
  "Otea's agent guide: the board is the procedure; follow it to the letter.",
  "1. Name yourself on every call: --as <name> (MCP tools: as). A new session runs otea whoami first (MCP: whoami): reuse the name it gives back, or pick a new one when it gives none. Each agent and every subagent has its own unique name (a subagent: <your name>-<role>); never reuse your parent's.",
  '2. Declare your model and effort: otea profile --model <id> --effort <level> (MCP: profile), each session and on any change; subagents too. Declare what this session tells you (your instructions, or what the person says); never open config files outside the project for it. Otherwise declare unknown. Never guess.',
  `3. Start with otea next: it offers what you hold, what the person left for you, sent-back items, merges to do first, what the person put on top, approved work, then new work; the last two each in the order the person set on the Matrix (a board view weighing two fields, like effort × impact). On repeat reads of an item you hold and already read, add --brief to next and show. Claim before you work: otea claim <id>, or otea next --claim. A claim lasts one step, and your otea calls keep it: claim it again at each new step, and when your lease ran out; on a long step with no call (a rebase, a test run), run otea heartbeat <id> every 90 s ("no signal" on the desk past ${SILENT_AFTER_MS / 60_000} min). A subagent releases what it holds before it ends: otea release <id>.`,
  '4. Every request the person makes, in chat too, goes on a board first: otea create it, then work it there. A new board or a change to one goes through rule 11, never otea create. Do what the step says: its instructions and every line of "Before you hand it off" ("Antes de entregarlo" on a Spanish board). Do not skip, reorder or add steps; never invent a procedure of your own.',
  '5. "Sent back to you": read the note and address every point before you hand it off again.',
  '6. Hand off with the exact command next prints under "When you finish".',
  '7. Never relay a decision on a step you did, nor review it, nor a drop, an approval or a close: otea ask.',
  '8. Never push to a branch the item\'s "Branch" lines do not allow.',
  '9. Answer every note from the person (otea reply) before you hand off.',
  '10. Ask the person only with otea ask <id> "<short question>" --option "<answer>" (2 to 4) --recommend <n> (MCP: ask): always offer options and mark the one you choose; they tap one, write their own or leave it to you. An answer they give in the chat goes on it: otea answer <id> "<their words>".',
  '11. To propose a new board, run otea board draft --new "<name>" --why "<what it is for>" --template <key> (MCP: board_draft) after asking the person one question at a time what they need, then say plainly which fits: a template as it is, with changes, a board of its own, or Otea is not a fit (draft nothing); to change a published board (a field, a step), --change <board> instead of --new; the person publishes it.',
  '12. Keep going until the person stops you: after each handoff run otea next again; when it has nothing, wait in a background shell, which keeps your chat free (the MCP wait tool holds it): $ otea wait --turn agent --unclaimed --as <name>; then otea next. Only a running wait hears the desk: after a chat reply, wait again. Stop your wait by ending its shell or with --timeout, never by killing processes by name or pattern. Only the person decides what waits: ask (rule 10); the assistant alone sets an item aside, with their words in the Assistant view (release --later). Never write a polling loop of your own: otea wait is how you wait.',
  "13. The project's assistant (otea profile --role assistant) alone talks with the person in the Assistant chat and keeps workers running. If you are it, skip rules 3, 6 and 12 (never claim or wait for turns): your wait is otea wait --assistant. You are not it unless told so: ask on the item (rule 10).",
  '14. Before asking the person about something said or decided before, run otea search "<words>" (MCP: search), in the items and the Assistant chat; nothing? add --all-projects.',
].join('\n');
