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
export const PAPERWORK_PROPOSAL = "Let Otea do the project's paperwork?";

export function isPaperwork(value: unknown): value is Paperwork {
  return value === 'agent' || value === 'otea';
}

type Row = {
  mode: string;
  dismissed_at: string | null;
  set_by: string | null;
  set_at: string | null;
};

const rowOf = (ctx: Context): Row | undefined =>
  ctx.db.prepare('SELECT mode, dismissed_at, set_by, set_at FROM paperwork WHERE id = 1').get() as
    | Row
    | undefined;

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
};

export function paperworkView(ctx: Context): PaperworkView {
  const row = rowOf(ctx);
  return {
    mode: paperworkOf(ctx),
    ...(row?.set_at ? { setAt: row.set_at } : {}),
    dismissed: row?.dismissed_at != null,
    proposal: proposalOpen(ctx),
  };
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
