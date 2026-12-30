import type { Linked, Missing } from '../../src/core/board/engine.ts';
import type { RefusalDetails } from '../../src/core/refusal.ts';
import { freshWords } from './fresh-words.ts';
import { language, listOf, listOr, quoted, t } from './i18n/i18n.ts';

// A refusal from the server in the language on screen, worded from its code and details. The
// server's message is English, for agents and the CLI: it is shown only for a refusal this UI does
// not know (a code or a kind newer than it).

const NOTE = 'note';
const PARTS = 'wait:parts';
const BLOCKERS = 'wait:blockers';

// "TAR-6 («Implementar»)"; with the board, "ERR-4 («Errores», «Arreglar»)": the board's words are
// quoted, so they read as its own inside the desk's sentence.
function named(open: readonly Linked[], board = false): string {
  return listOf(
    open.map(({ id, board: on, step, unmerged }) => {
      const at = step ? quoted(step) : unmerged ? t('link.unmerged') : '';
      const where = [board ? quoted(on) : '', at].filter(Boolean).join(', ');
      return where ? `${id} (${where})` : id;
    }),
  );
}

function blockersWhy(wait: Missing): string {
  const open = wait.open ?? [];
  // Done blockers whose branch is not merged yet still hold it: merge order.
  const unmerged = open.length > 0 && open.every((linked) => linked.unmerged);
  const key = unmerged ? 'refusal.why.blockersUnmerged' : 'refusal.why.blockers';
  return t(key, { list: named(open, true), count: open.length });
}

function partsWhy(wait: Missing): string {
  const open = wait.open ?? [];
  const total = wait.total ?? open.length;
  const list = named(open);
  // Parts Done but not merged yet still hold their parent: merge order.
  if (open.length > 0 && open.every((linked) => linked.unmerged))
    return t('refusal.why.partsUnmerged', { list, count: open.length });
  if (total === 1 && open.length === 1) return t('refusal.why.part', { list });
  if (open.length === total) return t('refusal.why.allParts', { list, count: total });
  return t('refusal.why.someParts', { list, count: open.length, total });
}

// What a handoff lacks leads; when only its waits hold it, those.
function handoffWhy(missing: readonly Missing[]): string {
  const note = missing.some(({ ref }) => ref === NOTE);
  const parts = missing.filter(({ reason, ref }) => reason !== 'open' && ref !== NOTE);
  if (parts.length > 0 || note) {
    const what = parts.map(({ name, reason, fresh, points, group }) => {
      const said =
        reason === 'group' && group
          ? t('refusal.why.group', {
              min: group.min,
              list: listOr(group.parts.map(quoted)),
              fresh: freshWords(group.fresh, group.parts),
              count: group.have,
            })
          : reason === 'missing' && fresh
            ? t('refusal.why.fresh')
            : reason === 'not_new'
              ? t('refusal.why.fresh')
              : reason === 'unchecked'
                ? t('refusal.why.unchecked')
                : reason === 'unproved'
                  ? t('refusal.why.unproved', { list: listOf((points ?? []).map(quoted)) })
                  : '';
      return said ? `${quoted(name)} (${said})` : quoted(name);
    });
    if (note) what.push(t('refusal.why.note'));
    return t('refusal.why.missing', { list: listOf(what), count: what.length });
  }
  return missing
    .flatMap((wait) =>
      wait.ref === PARTS ? [partsWhy(wait)] : wait.ref === BLOCKERS ? [blockersWhy(wait)] : [],
    )
    .join('; ');
}

// A part that holds an approval may have been reopened or never finished: it is said as what it is
// now, still not finished.
function approvalWhy(missing: readonly Missing[]): string {
  return missing
    .flatMap((wait) => {
      if (wait.ref === PARTS) return [partsWhy(wait)];
      if (wait.ref === BLOCKERS) return [blockersWhy(wait)];
      return [];
    })
    .join('; ');
}

// Why Aprobar waits, said before it is tried (Triaje): the waits an approval would be refused for.
export function approvalWaitWords(missing: readonly Missing[]): string {
  return t('triage.cantApprove', { why: approvalWhy(missing) });
}

const DROP_WHY = {
  not_open: 'refusal.drop.notOpen',
  reason_required: 'refusal.drop.reason',
  not_droppable: 'refusal.drop.notDroppable',
} as const;

const UNDO_WHY = {
  not_moved: 'refusal.undo.notMoved',
  already_undone: 'refusal.undo.alreadyUndone',
  not_yours: 'refusal.undo.notYours',
  not_from: 'refusal.undo.notFrom',
  too_old: 'refusal.undo.tooOld',
} as const;

const RELEASE_WHY = {
  not_release: 'refusal.undo.notRelease',
  not_yours: 'refusal.undo.notYourRelease',
  too_old: 'refusal.undo.releaseTooOld',
  lost: 'refusal.undo.leaseLost',
} as const;

const HERE_WHY = {
  not_doing: 'refusal.notDoing',
  not_review: 'refusal.notReview',
  unknown_step: 'refusal.unknownStep',
} as const;

const NOTE_WHY = {
  not_person: 'refusal.note.notPerson',
  not_agent: 'refusal.note.notAgent',
  empty: 'refusal.note.empty',
  not_working: 'refusal.note.notWorking',
  not_reviewing: 'refusal.note.notReviewing',
  went: 'refusal.note.went',
  anchor: 'refusal.note.anchor',
  moved: 'refusal.note.moved',
} as const;

const MOVE_WHY = {
  no_move: 'refusal.move.none',
  reason_required: 'refusal.move.reason',
  not_allowed: 'refusal.move.notAllowed',
} as const;

function fieldName(field: { key: string; labels?: Record<string, string> }): string {
  return field.labels?.[language()] ?? field.key;
}

function dropWhy(details: Extract<RefusalDetails, { kind: 'drop' }>): string | undefined {
  if (details.why === 'motive_required')
    return t('refusal.drop.motive', { motives: listOr(details.motives) });
  if (details.why === 'not_relayable')
    return t('refusal.drop.notRelayable', { board: details.board });
  const key = DROP_WHY[details.why];
  return key && t(key);
}

// The words for a refusal's details; undefined for a kind this UI does not know.
function said(details: RefusalDetails): string | undefined {
  switch (details.kind) {
    case 'item_missing':
      return t('refusal.itemMissing', { item: details.item });
    case 'handoff':
      return t('refusal.handoff', { item: details.item, why: handoffWhy(details.missing) });
    case 'approval':
      return t('refusal.approval', { item: details.item, why: approvalWhy(details.missing) });
    case 'drop': {
      const why = dropWhy(details);
      return why && t('refusal.drop', { item: details.item, why });
    }
    case 'handed_again':
      return t('refusal.handedAgain', { item: details.item });
    case 'moved_since':
      return t('refusal.movedSince', { item: details.item });
    case 'changed_file':
      return t('refusal.changedFile', { item: details.item, files: details.files.join(', ') });
    case 'card_moved':
      return t('refusal.cardMoved', { item: details.item });
    case 'send_back_reason':
      return t('refusal.sendBackReason', { item: details.item });
    case 'way_back_reason':
      return t('refusal.wayBackReason', { item: details.item });
    case 'no_way':
      return details.way !== undefined && details.step !== undefined
        ? t('refusal.noWayNamed', { item: details.item, way: details.way, step: details.step })
        : t('refusal.noWay', { item: details.item });
    case 'not_here': {
      const key = HERE_WHY[details.why];
      return key && t(key, { item: details.item });
    }
    case 'not_your_turn': {
      const words = {
        item: details.item,
        who: details.who ?? t('refusal.thePerson'),
        step: details.step ?? t('refusal.thisStep'),
      };
      return details.review ? t('refusal.notYourReview', words) : t('refusal.notYourTurn', words);
    }
    case 'own_step':
      return t('refusal.ownStep', { who: details.who, item: details.item, step: details.step });
    case 'own_review':
      return t('refusal.ownReview', { who: details.who, item: details.item, step: details.step });
    case 'frozen':
      return t('refusal.frozen', {
        item: details.item,
        part: details.part,
        steps: listOr(details.steps),
      });
    case 'later_field':
      return t('refusal.laterField', {
        item: details.item,
        part: details.part,
        step: details.step,
        review: details.review,
      });
    case 'closed':
      return t('refusal.closed', { item: details.item });
    case 'board_unpublished':
      return t('refusal.draftNotPublished', { item: details.item, board: details.board });
    case 'choice':
      return details.why === 'no_pick' ? t('refusal.noPick', { item: details.item }) : undefined;
    case 'undo': {
      const key = UNDO_WHY[details.why];
      return key && t('refusal.undo', { item: details.item, why: t(key) });
    }
    case 'undo_release': {
      const key = RELEASE_WHY[details.why];
      return key && t('refusal.undo', { item: details.item, why: t(key) });
    }
    case 'not_stuck':
      return details.holder === undefined
        ? t('refusal.notStuckFree', { item: details.item })
        : t('refusal.notStuck', { item: details.item, holder: details.holder });
    case 'not_set_aside':
      return t('refusal.notSetAside', { item: details.item });
    case 'agent_name':
      return t('refusal.agentName', { name: details.name });
    case 'move': {
      const key = MOVE_WHY[details.why];
      return key && t(key);
    }
    case 'fields_missing':
      return t('refusal.fieldsMissing', {
        list: listOf(details.fields.map(fieldName)),
        count: details.fields.length,
      });
    case 'links_open': {
      const words = {
        item: details.item,
        list: listOf(details.open),
        count: details.open.length,
        total: details.total,
      };
      return details.links === 'children'
        ? t('refusal.childrenOpen', words)
        : t('refusal.blockersOpen', words);
    }
    case 'self_link':
      return t('refusal.selfLink', { item: details.item });
    case 'already_linked':
      return t('refusal.alreadyLinked');
    case 'parent_exists':
      return t('refusal.parentExists', { item: details.item, parent: details.parent });
    case 'link_cycle':
      return t('refusal.linkCycle');
    case 'parent_closed':
      return t('refusal.parentClosed', { parent: details.parent });
    case 'parent_board':
      return details.board === undefined
        ? t('refusal.parentElsewhere', { item: details.item, parent: details.parent })
        : t('refusal.parentBoard', { parent: details.parent, board: details.board });
    case 'no_link':
      return t('refusal.noLink');
    case 'parent_required':
      return details.item !== undefined && details.parent !== undefined
        ? t('refusal.parentRequired', { item: details.item, parent: details.parent })
        : t('refusal.parentRequiredAny');
    case 'draft_changed':
      return t('refusal.draftChanged');
    case 'stamp_required':
      return t('refusal.stampRequired');
    case 'needs_understanding':
      return t('refusal.needsUnderstanding');
    case 'phone_moves':
      return t('refusal.phoneMoves', { steps: listOf(details.steps) });
    case 'busy':
      return t('refusal.busy');
    case 'publish_undone':
      return t('refusal.publishUndone');
    case 'draft_invalid':
      return t('refusal.draftInvalid');
    case 'draft_uncompilable':
      return details.part === undefined
        ? t('refusal.draftUncompilable')
        : t('refusal.draftBadId', { part: details.part });
    case 'board_changed':
      return details.version === null
        ? t('refusal.boardUnpublished')
        : t('refusal.boardChanged', { version: details.version });
    case 'board_name_taken':
      return t('refusal.boardNameTaken', { name: details.name });
    case 'board_name_empty':
      return t('refusal.boardNameEmpty');
    case 'draft_errors':
      return t('refusal.draftErrors');
    case 'restore_used':
      return t('refusal.restoreUsed');
    case 'restore_step_lost':
      return t('refusal.restoreStepLost', {
        item: details.item,
        step: details.step,
        version: details.version,
      });
    case 'restore_name_taken':
      return t('refusal.restoreNameTaken', { name: details.name });
    case 'desk_only':
      return details.why === undefined ? t('refusal.deskOnly') : t('refusal.deskOnlyBoard');
    case 'registry_busy':
      return t('refusal.registryBusy');
    case 'board_archived':
      return details.item
        ? t('refusal.boardArchived.item', { item: details.item, board: details.board })
        : t('refusal.boardArchived', { board: details.board });
    case 'board_builtin':
      return t('refusal.boardBuiltin', { board: details.board });
    case 'board_split_child':
      return t('refusal.boardSplitChild', { board: details.board, parent: details.parent });
    case 'board_has_items':
      return t('refusal.boardHasItems', { board: details.board, count: details.items });
    case 'board_delete_confirm':
      return t('refusal.boardDeleteConfirm', { board: details.board, count: details.items });
    case 'board_not_archived':
      return t('refusal.boardNotArchived', { board: details.board });
    case 'note':
      return t(NOTE_WHY[details.why], { item: details.item });
    // An answer to a question that is no longer the one that waits (answered, or asked again).
    case 'question':
      return details.why === 'stale' || details.why === 'none_open'
        ? t('refusal.questionChanged')
        : undefined;
    case 'answer':
      return t(ANSWER_WHY[details.why]);
    case 'rule':
      return t(`rules.refused.${details.why}`);
    default:
      return undefined;
  }
}

const ANSWER_WHY = {
  withdrawn: 'refusal.answer.withdrawn',
  answered: 'refusal.answer.answered',
  needs_words: 'refusal.answer.needsWords',
  empty: 'refusal.answer.empty',
  too_long: 'refusal.answer.tooLong',
} as const;

// Refusals that need no details to be said: the request itself was refused.
const BY_CODE = {
  unexpected: 'refusal.unexpected',
  invalid_body: 'refusal.badRequest',
  unsupported_media_type: 'refusal.badRequest',
  forbidden_origin: 'refusal.otherOrigin',
  evidence_too_large: 'refusal.tooLarge',
  board_conflict: 'refusal.draftChanged',
} as const;

// The refusal in the language on screen, or undefined when this UI does not know it.
export function refusalWords(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, details } = error as { code?: unknown; details?: unknown };
  if (typeof details === 'object' && details !== null && 'kind' in details) {
    try {
      return said(details as RefusalDetails) || undefined;
    } catch {
      // Details of a shape this UI does not know: the server's message says it.
      return undefined;
    }
  }
  if (typeof code !== 'string' || !(code in BY_CODE)) return undefined;
  return t(BY_CODE[code as keyof typeof BY_CODE]);
}
