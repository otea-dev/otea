import { guardedBranch } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import type { Context } from './context.ts';
import { liveBoards } from './next.ts';

// Who does a project's paperwork: the agent (as before: it makes its own copy, runs its own checks,
// pushes and lands) or Otea (it makes each agent's copy, runs the checks the person accepted and
// lands what the person approves). A project that had work when this came changes only when the
// person says so, with one tap; until then every command behaves as it did. A project made after
// starts with Otea. Set by the person alone, on the desk or at their terminal: an agent that could
// set it would hand itself what only the person decides.

export type Paperwork = 'agent' | 'otea';

// The one pending entry of the offer, and the words the assistant reads (the desk says it in its own).
export const PAPERWORK_REF = 'paperwork';
export const PAPERWORK_PROPOSAL =
  "Let Otea set up each agent's copy, run the tests and add what you approve to the project?";

export function isPaperwork(value: unknown): value is Paperwork {
  return value === 'agent' || value === 'otea';
}

// What a project made now is told before anything runs, in `otea init` and `otea start`, and once on
// the desk (`firstNote`): Otea sets up each agent's copy, runs the tests the person accepts and adds
// what they approve to the project, and how to change it. In the words of a person who never saw Otea.
export const PAPERWORK_TOLD =
  "In this project Otea sets up each agent's copy of the project, runs the tests you accept when work is handed in, and adds what you approve to the project (and sends it to your online repository, if you have one). No test runs until you accept some. To have each agent do it instead: the desk's Settings, «Copies, tests and adding changes».";

type Row = {
  mode: string;
  dismissed_at: string | null;
  set_by: string | null;
  set_at: string | null;
  told_at: string | null;
};

const rowOf = (ctx: Context): Row | undefined =>
  ctx.db
    .prepare('SELECT mode, dismissed_at, set_by, set_at, told_at FROM paperwork WHERE id = 1')
    .get() as Row | undefined;

// With no row the project is one from before the setting: the agent's, as it was.
export function paperworkOf(ctx: Context): Paperwork {
  const mode = rowOf(ctx)?.mode;
  return isPaperwork(mode) ? mode : 'agent';
}

export type PaperworkView = {
  mode: Paperwork;
  // When and by whom it was set (undefined: never set, the project's first state).
  setAt?: string;
  // The person said «not now» to the proposal.
  dismissed: boolean;
  // The proposal waits for the person's answer (see `proposalOpen`).
  proposal: boolean;
  // A project made with Otea doing all this, which the person was not yet told of on the desk. No
  // count, badge or row of Your turn: a note that says what is so, once.
  firstNote: boolean;
};

export function paperworkView(ctx: Context): PaperworkView {
  const row = rowOf(ctx);
  return {
    mode: paperworkOf(ctx),
    ...(row?.set_at ? { setAt: row.set_at } : {}),
    dismissed: row?.dismissed_at != null,
    proposal: proposalOpen(ctx),
    // The project was made so (its row says Otea set it) and nobody has said it was understood.
    firstNote: row?.mode === 'otea' && row.set_by === 'otea' && row.told_at == null,
  };
}

// The person has read what a project made now does: the note is not made again.
export function tellPaperwork(
  ctx: Context,
  by: Actor,
  now: () => string = () => new Date().toISOString(),
): PaperworkView {
  assertPerson(by);
  ctx.db.prepare('UPDATE paperwork SET told_at = COALESCE(told_at, ?) WHERE id = 1').run(now());
  return paperworkView(ctx);
}

// The project has a board that protects a branch: the paperwork (a copy, checks, a landing) means
// something only where code lands.
export function landsCode(ctx: Context): boolean {
  return liveBoards(ctx).some(({ def }) => guardedBranch(def) !== undefined);
}

// Whether Otea offers to do the paperwork: it does not yet, the person did not say «not now», and
// the project has a board whose work lands in a branch. The one reading the desk's row, `otea pending`
// and the setting read.
export function proposalOpen(ctx: Context): boolean {
  const row = rowOf(ctx);
  // Only a project the upgrade marked (it had work: its row says `agent`) is offered anything.
  if (row?.mode !== 'agent' || row.dismissed_at != null) return false;
  return landsCode(ctx);
}

function assertPerson(by: Actor): void {
  if (by.kind !== 'human')
    throw new OteaError(
      'forbidden',
      "Who does the project's paperwork is the person's to say, on the desk or in their terminal: an agent cannot change it",
    );
}

// The person's answer. `otea` and `agent` set it; a project already set that way is unchanged.
export function setPaperwork(
  ctx: Context,
  mode: unknown,
  by: Actor,
  now: () => string = () => new Date().toISOString(),
): PaperworkView {
  assertPerson(by);
  if (!isPaperwork(mode))
    throw new OteaError('invalid_fields', 'The paperwork is done by "otea" or by the "agent"');
  const at = now();
  // Saying «agent» is an answer like «not now»: the offer never comes back by itself.
  const declined = mode === 'agent' ? at : null;
  ctx.db
    .prepare(
      `INSERT INTO paperwork (id, mode, set_by, set_at, dismissed_at) VALUES (1, :mode, :by, :at, :declined)
       ON CONFLICT (id) DO UPDATE SET mode = :mode, set_by = :by, set_at = :at,
         dismissed_at = COALESCE(:declined, dismissed_at)`,
    )
    .run({ mode, by: by.name, at, declined });
  return paperworkView(ctx);
}

// «Not now»: the proposal is not made again; the setting stays where the person can change it.
export function dismissProposal(
  ctx: Context,
  by: Actor,
  now: () => string = () => new Date().toISOString(),
): PaperworkView {
  assertPerson(by);
  ctx.db
    .prepare(
      `INSERT INTO paperwork (id, mode, dismissed_at) VALUES (1, :mode, :at)
       ON CONFLICT (id) DO UPDATE SET dismissed_at = :at`,
    )
    .run({ mode: paperworkOf(ctx), at: now() });
  return paperworkView(ctx);
}
