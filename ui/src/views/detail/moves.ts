import { moveBlock, moveVariants, type Waits } from '../../actions.ts';
import { t } from '../../i18n/i18n.ts';
import type { Move } from '../../types.ts';

// The moves of the open item (SPEC §10.3, mock:2689-2702), planned from its transitions, never from
// state names: one primary (Approve, or Mark done on your own step), the quiet moves (Send back…,
// Move to X), and closing as discarded after a rule, named by its state.

export type MoveKind = 'approve' | 'own' | 'sendback' | 'move' | 'discard';

// `deliver`: on a board, your own step's primary hands it off (Entregar) rather than closing it.
export type MoveChoice = {
  move: Move;
  kind: MoveKind;
  label: string;
  blocked?: string;
  deliver?: boolean;
};

export type MovePlan = { primary: MoveChoice | null; quiet: MoveChoice[]; close: MoveChoice[] };

const cap = (s: string) => (s ? s[0]?.toLocaleUpperCase() + s.slice(1) : s);

// Whether the board an agent drafts on this Pedido still waits as a draft (its board block's
// request): publishing it in Studio closes the Pedido.
export function draftWaitsOf(board: { request?: { published?: true } } | undefined): boolean {
  return board?.request !== undefined && !board.request.published;
}

// While that draft waits, closing the Pedido as done is offered nowhere: not on its page, not in
// Triage, which offers the page's moves.
export function heldForDraft(move: Move, draftWaits: boolean | undefined): boolean {
  return draftWaits === true && move.closes === 'done';
}

export function planMoves(
  moves: readonly Move[],
  o: {
    own: boolean;
    word: (state: string) => string;
    waits?: Waits;
    // The board an agent drafts on this Pedido waits as a draft (draftWaitsOf).
    draftWaits?: boolean;
    // The item is approved and was not added to the project yet: closing it as done is no way out of
    // that, and its button says what it does.
    unlanded?: boolean;
  },
): MovePlan {
  const variants = moveVariants(moves, o.waits);
  const backs = moves.filter((m) => m.reasonRequired && m.turn === 'agent' && !m.closes).length;
  const plan: MovePlan = { primary: null, quiet: [], close: [] };
  moves.forEach((move, i) => {
    if (heldForDraft(move, o.draftWaits)) return;
    const blocked = moveBlock(move, o.waits);
    const extra = blocked ? { blocked } : {};
    if (move.closes === 'discarded') {
      plan.close.push({ move, kind: 'discard', label: cap(o.word(move.to)), ...extra });
    } else if (variants[i] === 'primary') {
      plan.primary = {
        move,
        kind: o.own ? 'own' : 'approve',
        label: t(o.own ? 'sheet.move.own' : 'sheet.move.approve'),
      };
    } else if (move.reasonRequired && move.turn === 'agent') {
      plan.quiet.push({
        move,
        kind: 'sendback',
        label:
          backs > 1
            ? t('sheet.move.sendBackTo', { state: o.word(move.to) })
            : t('sheet.move.sendBack'),
        ...extra,
      });
    } else {
      plan.quiet.push({
        move,
        kind: 'move',
        label:
          o.unlanded && move.closes === 'done'
            ? t('sheet.move.closeUnlanded')
            : t('sheet.move.moveTo', { state: o.word(move.to) }),
        ...extra,
      });
    }
  });
  return plan;
}

// The other ways on, offered under Aprobar and Devolver on the phone's page and on a Triage card:
// a move to another step that can be made now, such as «Mover a Hecho» (P7-R2-3, P7-R3-2).
// Discarding stays on the item's page.
export function otherMoves(plan: MovePlan): MoveChoice[] {
  return plan.quiet.filter((c) => c.kind === 'move' && !c.blocked);
}

export type Says = { verb: string; state: string; tail: string };

// Where a move lands on a board: the agent and round it goes to, and, when it goes on to the land step,
// what lands there and how (`byOtea`: Otea lands it, an agent only if Otea cannot).
export type Lands = {
  agent: string | null;
  round: number;
  lands?: string;
  landStep?: string;
  own?: true;
  pushes?: true;
  unmerged?: true;
  unpushed?: string;
  unchanged?: true;
  local?: true;
  byOtea?: true;
};

// The line under the moves: "Approve → fixed · it closes" (the component bolds the arrow and state).
export function moveSaysOf(
  choice: MoveChoice,
  o: {
    agent: string | null;
    round: number;
    word: (state: string) => string;
    // On a board: the agent and round the move lands on (a way back may go to another step).
    // `lands`: it goes on to the land step (an agent merges and pushes, into that base);
    // `unmerged`: it closes as Done with its branch not merged yet.
    back?: ((state: string) => Lands) | undefined;
  },
): Says {
  const { move, kind } = choice;
  const state = o.word(move.to);
  const verb =
    kind === 'approve'
      ? t('sheet.move.approve')
      : kind === 'own'
        ? choice.label
        : kind === 'sendback'
          ? t('sheet.move.sendBackVerb')
          : kind === 'discard'
            ? t('sheet.move.discard')
            : t('sheet.move.move');
  let tail: string;
  if (kind === 'sendback') {
    const lands = o.back?.(move.to) ?? { agent: o.agent, round: o.round + 1 };
    tail = lands.agent
      ? t('sheet.says.back', { agent: lands.agent, round: lands.round })
      : t('sheet.says.backAgent', { round: lands.round });
  } else if (move.closes === 'discarded') tail = t('sheet.says.closesUndone');
  else if (move.closes === 'done' && o.back?.(move.to).unmerged)
    // Done before anything merged (P6-12): say an agent still merges it.
    tail = t('sheet.says.closesUnmerged');
  else if (move.closes || move.turn === 'none') tail = t('sheet.says.closes');
  else if (move.turn === 'agent') {
    // On a board, the agent of the step it lands on (none named when any agent may take it).
    const lands = o.back?.(move.to);
    const who = lands ? lands.agent : o.agent;
    // Before it acts: the land step pushes and merges (P5-15), unless the item brought no code
    // change, which leaves it nothing to push (P2S-R3-3).
    if (lands?.lands !== undefined && kind === 'approve' && lands.unchanged)
      tail = t('sheet.says.unchanged');
    // Where Otea lands it (the project has it do the paperwork): Otea says it, and an agent only if
    // Otea cannot (the landing's own state says when it could not).
    else if (lands?.lands !== undefined && lands.byOtea) {
      const base = lands.lands;
      const step = lands.landStep ?? '';
      if (lands.local)
        tail = lands.own
          ? t('sheet.says.oteaLandsOwnLocal', { base })
          : t('sheet.says.oteaLandsLocal', { base });
      else if (lands.own) tail = t('sheet.says.oteaLandsOwn', { base });
      else if (lands.pushes) tail = t('sheet.says.oteaLandsPush', { base });
      else tail = t('sheet.says.oteaLands', { base, step });
    }
    // A repo with no remote has nothing to push: approving brings it into the person's folder.
    else if (lands?.lands && lands.local)
      tail = lands.own
        ? t('sheet.says.landsOwnLocal', { base: lands.lands })
        : t('sheet.says.landsLocal', { base: lands.lands, step: lands.landStep ?? '' });
    else if (lands?.lands && lands.own) tail = t('sheet.says.landsOwn', { base: lands.lands });
    else if (lands?.lands !== undefined) {
      // A land step that pushes says so: approving lets the agent push (P5-R3-14).
      const step = lands.landStep ?? '';
      if (lands.pushes)
        tail = lands.lands
          ? t('sheet.says.landsPush', { base: lands.lands, step })
          : t('sheet.says.landsAnyPush', { step });
      else
        tail = lands.lands
          ? t('sheet.says.lands', { base: lands.lands, step })
          : t('sheet.says.landsAny', { step });
    } else tail = who ? t('sheet.says.agent', { agent: who }) : t('sheet.says.anAgent');
  } else tail = t('sheet.says.yours');
  // What the person approves was never pushed (P7-8): said before they approve it.
  const unpushed = kind === 'approve' ? o.back?.(move.to).unpushed : undefined;
  if (unpushed) tail = `${tail}; ${t('sheet.says.unpushed', { branch: unpushed })}`;
  if (choice.blocked) tail = choice.blocked;
  return { verb, state, tail };
}
