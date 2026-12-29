import { isClosed, positionOf } from '../core/board/engine.ts';
import { sendsBack } from '../core/board/history.ts';
import { stepIndex } from '../core/board/model.ts';
import { GUIDE_SINCE, type GuideId } from '../core/guide.ts';
import { listBoards } from '../store/boards.ts';
import { assistantView } from './assistant-waiting.ts';
import { hasOwnBoards } from './boards.ts';
import { liveBoardOf } from './next.ts';
import { agentTookATask } from './phone-offer.ts';
import type { Project } from './project.ts';
import { WAITING_ON } from './waiting-mark.ts';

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

// An item the person sent back that came back: their move out of a review into a step to be done
// again, with words or comments, and after it an agent's move on the same item (the next round).
function cameBack(project: Project): boolean {
  const rows = project.db
    .prepare(
      `SELECT e.item_id, e.actor_kind, e.data, i.collection FROM events e
       JOIN items i ON i.id = e.item_id
       WHERE e.type = 'transitioned' AND e.actor_kind IN ('human', 'agent')
       ORDER BY e.item_id, e.id`,
    )
    .iterate() as Iterable<{
    item_id: string;
    actor_kind: string;
    data: string;
    collection: string;
  }>;
  const boards = new Map<string, (state: string) => number>();
  let item = '';
  let sentBack = false;
  for (const row of rows) {
    if (row.item_id !== item) {
      item = row.item_id;
      sentBack = false;
    }
    if (row.actor_kind === 'agent') {
      if (sentBack) return true;
      continue;
    }
    let rank = boards.get(row.collection);
    if (rank === undefined) {
      rank = rankOn(project, row.collection);
      boards.set(row.collection, rank);
    }
    try {
      if (sendsBack(JSON.parse(row.data) as Record<string, unknown>, rank)) sentBack = true;
    } catch {
      // An event whose data cannot be read says nothing.
    }
  }
  return false;
}

// Where a state stands on the collection's board, its steps in order and each one's work before its
// review; -1 with no board or no such step.
function rankOn(project: Project, collection: string): (state: string) => number {
  const def = liveBoardOf(project, collection)?.def;
  return (state) => {
    const position = positionOf(state);
    if (!def || isClosed(position)) return -1;
    const step = stepIndex(def, position.step);
    return step < 0 ? -1 : step * 2 + (position.phase === 'doing' ? 0 : 1);
  };
}

// More than one board of their own, an archived one included: they have made another for other work.
function severalBoards(project: Project): boolean {
  return (
    listBoards(project.db, { archived: true }).filter(
      (row) => !row.builtin && row.collection !== null,
    ).length > 1
  );
}

// They published a change to a board of their own (a version after the first, not Otea's own): they
// have been in the editor, so its first visit is not explained to them.
const editedABoard = (project: Project): boolean =>
  exists(
    project,
    `SELECT 1 FROM board_versions WHERE version > 1 AND published_by != 'otea' LIMIT 1`,
  );

// The project has a record made before Otea had guides (core/guide.ts GUIDE_SINCE): its person used
// Otea then. A fact of the dates, never a guess from what version runs.
export const usedBeforeGuide = (project: Project): boolean =>
  project.db
    .prepare(
      `SELECT 1 FROM events WHERE at < ? UNION ALL
       SELECT 1 FROM conversation_messages WHERE at < ? LIMIT 1`,
    )
    .get(GUIDE_SINCE, GUIDE_SINCE) !== undefined;

export const KNOWN: Readonly<Record<GuideId, (project: Project) => boolean>> = {
  // They have had an assistant here: it spoke in the conversation, or one is connected now.
  start: (project) =>
    exists(project, `SELECT 1 FROM conversation_messages WHERE author = 'assistant' LIMIT 1`) ||
    assistantView(project.db) !== undefined,
  // They have written to it.
  talk: (project) =>
    exists(project, `SELECT 1 FROM conversation_messages WHERE author = 'person' LIMIT 1`),
  // Nothing in the records says whether they chose a language or closed the old card about it: that
  // is the device's, and the desk says it when it knows.
  language: () => false,
  // An agent has worked in a project of theirs.
  agents: (project) =>
    exists(project, `SELECT 1 FROM events WHERE type = 'claimed' AND actor_kind = 'agent' LIMIT 1`),
  // They have a board of their own.
  board: (project) => hasOwnBoards(project),
  // An agent has taken a task of their boards.
  task: (project) => agentTookATask(project),
  toca: decided,
  review: reviewed,
  // They answered the offer (yes or «not now»), or chose who does it in Settings. A project made
  // with Otea doing it from the start says `otea` chose, which is nothing they did.
  paperwork: (project) =>
    exists(
      project,
      `SELECT 1 FROM paperwork
       WHERE dismissed_at IS NOT NULL OR (set_by IS NOT NULL AND set_by <> 'otea') LIMIT 1`,
    ),
  // An item they sent back came back.
  round2: cameBack,
  // They took up an item that gave no sign again (Retomar) or gave it to another agent (Reasignar).
  quiet: (project) =>
    exists(
      project,
      `SELECT 1 FROM events WHERE type = 'released' AND actor_kind = 'human'
         AND json_extract(data, '$.cause') IN ('restart', 'reassign') LIMIT 1`,
    ),
  // They marked something as waiting on someone else.
  waiting: (project) =>
    exists(
      project,
      `SELECT 1 FROM events WHERE type = '${WAITING_ON}' AND actor_kind = 'human' LIMIT 1`,
    ),
  // They have made more than one board.
  nofit: severalBoards,
  // Nothing in the records says the window of the app was ever closed: the app says it when it
  // happens, and no history is read for it.
  tray: () => false,
  // Told once for each project, never for the computer: the server says nothing of a project whose
  // person has chosen a time, or never (server.ts).
  space: () => false,
  'editor-route': editedABoard,
  'editor-card': editedABoard,
  'editor-reads': editedABoard,
  editor: editedABoard,
  // Nothing in the records says whether they pressed the lanes' button: that is the device's.
  lanes: () => false,
  // The tabs are new: nothing in the records says the person saw them.
  rounds: () => false,
  // They have chosen how the assistant connects (either way), or had it connected directly: there
  // is nothing to tell them of the choice.
  direct: (project) => exists(project, 'SELECT 1 FROM assistant_link LIMIT 1'),
  // The switch of the turns is the computer's, in no project's records: the server says it known
  // when the person touches it (server/computer-api.ts).
  turns: () => false,
  // Nothing in the records says they opened the resources page: the desk says it when they do.
  meter: () => false,
  // A report sent is in no project's records, and «Mis reportes» is the service's list: the desk
  // says it when it has that list or has just sent one.
  report: () => false,
  // Which views they opened is in no project's records: the desk says it when they open that one.
  everywhere: () => false,
  // Nothing records that they read one: the desk says it once, on the first item that has one.
  progress: () => false,
};
