import { isClosed, positionOf } from '../core/board/engine.ts';
import type { GuideId } from '../core/guide.ts';
import { assistantView } from './assistant-waiting.ts';
import { hasOwnBoards } from './boards.ts';
import { agentTookATask } from './phone-offer.ts';
import type { Project } from './project.ts';

// What the person's own history says they have already done, for each moment of the on-screen guide.
// A moment the person has lived is never explained to them: the guide reads this once, when it first
// looks at a computer that has projects in use, and takes those moments as seen (`known`, never
// shown). Each reading is a fact of the records, never a guess: it says «yes» only for something that
// happened, and «no» for everything else, so a person never loses a moment for what they did not do.
// One entry per moment (the list is src/core/guide.ts); the first project that says yes is enough.

const exists = (project: Project, sql: string): boolean =>
  project.db.prepare(sql).get() !== undefined;

// The person answered or decided something on an item: a move of theirs, or an answer to a question.
const decided = (project: Project): boolean =>
  exists(
    project,
    `SELECT 1 FROM events WHERE actor_kind = 'human'
       AND type IN ('transitioned', 'question_answered') LIMIT 1`,
  );

// The person approved or sent back a review: a move of theirs out of a step's review.
function reviewed(project: Project): boolean {
  const rows = project.db
    .prepare(`SELECT data FROM events WHERE type = 'transitioned' AND actor_kind = 'human'`)
    .iterate() as Iterable<{ data: string }>;
  for (const { data } of rows) {
    try {
      const from = (JSON.parse(data) as { from?: unknown }).from;
      if (typeof from !== 'string') continue;
      const position = positionOf(from);
      if (!isClosed(position) && position.phase === 'review') return true;
    } catch {
      // An event whose data cannot be read says nothing.
    }
  }
  return false;
}

export const KNOWN: Readonly<Record<GuideId, (project: Project) => boolean>> = {
  // They have had an assistant here: it spoke in the conversation, or one is connected now.
  start: (project) =>
    exists(project, `SELECT 1 FROM conversation_messages WHERE author = 'assistant' LIMIT 1`) ||
    assistantView(project.db) !== undefined,
  // They have written to it.
  talk: (project) =>
    exists(project, `SELECT 1 FROM conversation_messages WHERE author = 'person' LIMIT 1`),
  // An agent has worked in a project of theirs.
  agents: (project) =>
    exists(project, `SELECT 1 FROM events WHERE type = 'claimed' AND actor_kind = 'agent' LIMIT 1`),
  // They have a board of their own.
  board: (project) => hasOwnBoards(project),
  // An agent has taken a task of their boards.
  task: (project) => agentTookATask(project),
  toca: decided,
  review: reviewed,
};
