import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { isClosed, NOTE_REF, positionOf } from '../../../../src/core/board/engine.ts';
import { DONE, SAME, stepById } from '../../../../src/core/board/model.ts';
import { waitsOf } from '../../actions.ts';
import { clockOf } from '../../activity.ts';
import { expectHandIn, type NoteAnchorInput, refusalOf, showsHandIn } from '../../api.ts';
import { typeOfItem, useApp } from '../../app/context.tsx';
import { boardOfCollection, boardsOf, useBoards } from '../../board-studio/home/boards-store.ts';
import { boardSpeech } from '../../board-words.ts';
import { AskedAbout } from '../../components/Asked.tsx';
import { Decisions } from '../../components/Decisions.tsx';
import { EvidenceList } from '../../components/EvidenceList.tsx';
import { DeskReader } from '../../components/evidence/DeskReader.tsx';
import { EvidenceGaps } from '../../components/evidence/EvidenceGaps.tsx';
import { EvidenceModule } from '../../components/evidence/EvidenceModule.tsx';
import { EvidenceViewer, type ReaderNote } from '../../components/evidence/EvidenceViewer.tsx';
import {
  type FileMark,
  ItemEvidence,
  ItemMarks,
  ItemReview,
} from '../../components/evidence/item-evidence.ts';
import { READ_AT, type ReaderPick } from '../../components/evidence/reader-pick.ts';
import { noteAnchor } from '../../components/evidence/video-moment.ts';
import { RemoveFile } from '../../components/RemoveFile.tsx';
import { PhoneReview } from '../../components/review/phone/PhoneReview.tsx';
import { useUnsentIn } from '../../components/review/unsent.ts';
import { agoText } from '../../derive/when.ts';
import { blindPartsOf, latestFirst } from '../../evidence.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { TypeIcon } from '../../icons/TypeIcon.tsx';
import { detailBlocks, slotData } from '../../item-types.ts';
import { announce, cleared, GhostButton, Icon, StepPill, Swap, toast } from '../../kit/index.ts';
import { laneOf } from '../../lanes/geometry.ts';
import { lookOf } from '../../lanes/looks.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';
import {
  answerSaid,
  answerWords,
  assistantHereNow,
  goneHolder,
  speakingOf,
  unheard,
  unheardLead,
  whoStarts,
  workingAgents,
} from '../../listening.ts';
import { hushLine, noticeLine, withSession } from '../../notice.ts';
import { ItemTypeScope, stateWord, stateWordIn, typeWord } from '../../preset-words.ts';
import { usePlainReview } from '../../review-detail.ts';
import { roundsOf } from '../../rounds.ts';
import { studioHash } from '../../selection.ts';
import type { Evidence, ItemView, RelatedItem } from '../../types.ts';
import { useStudioBoard } from '../board/studio-board.tsx';
import { FromBandeja } from '../hablar/FromBandeja.tsx';
import { FromTurns } from '../hablar/FromTurns.tsx';
import { RulesReceived, receivedSummary, useItemRules } from '../rules/ItemRules.tsx';
import { Acts, actsModeOf } from './Acts.tsx';
import {
  BranchLine,
  branchNoticeCount,
  DraftInstructions,
  DraftLine,
  type DropChoice,
  DropDialog,
  HandChecklist,
  LinksSection,
  PartOfLine,
  PartsSection,
  RequestChangedLine,
  RoundNotes,
  WaitChecklist,
} from './BoardSections.tsx';
import { Body, bodySections, Note, Plain } from './Body.tsx';
import {
  approvalRefusal,
  backOf,
  boardItemOf,
  branchStrip,
  deliverLabel,
  evidenceGaps,
  handRefusal,
  handRows,
  holdApproval,
  type ItemBoardBlock,
  linksOf,
  noRemoteOf,
  nothingLandedOf,
  ownStepOf,
  railStep,
  roundStartOf,
  selectOnFold,
  sheetLook,
  shortGroupCaution,
  stepRounds,
  waitBlock,
  waitRows,
} from './board-item.ts';
import { cautionKeyOf, useCaution } from './caution.ts';
import { Details, detailCells, Value } from './Details.tsx';
import { useDrift } from './drift.ts';
import { boardFactsOf, factsOf, standAgentOf, standOf } from './facts.ts';
import { pressInView, shortTitle, toastOf } from './frame.ts';
import { History } from './History.tsx';
import { historyOf, withoutSaidAbove } from './history.ts';
import { useItemMotion } from './item-motion.ts';
import { landsAfterText } from './lands-after.ts';
import { useLocalBehind } from './local-behind.ts';
import { mergeOnlyText, useMergeOnly } from './merge-only.ts';
import { useMergedOutside } from './merged-outside.ts';
import { draftWaitsOf, type MoveChoice, planMoves } from './moves.ts';
import { NotesForm } from './NotesForm.tsx';
import { AnchorPicker, clearOfToast, NotesSection, RoundNotesLine } from './NotesThread.tsx';
import { draftKeyOf, draftStore, keepDraft } from './note-draft.ts';
import {
  anchorPieces,
  notedOn,
  notesCount,
  quietMinutes,
  roundNotesOf,
  threadOf,
} from './notes.ts';
import { useOpened } from './opened.ts';
import { useOverlaps } from './overlaps.ts';
import { CompareView, PhoneItem, Quote, type WorkedSec } from './PhoneItem.tsx';
import { ProofChecklist } from './ProofChecklist.tsx';
import {
  deliveredOf,
  distinctFiles,
  phoneRounds,
  readerOf,
  requestLine,
  unopenedOf,
} from './phone-review.ts';
import { pickOf, pickWays } from './pick.ts';
import { ResponsiveCard } from './ResponsiveCard.tsx';
import { Route } from './Route.tsx';
import { useReviewNotices } from './review-notices.ts';
import { useRoundSame } from './round-same.ts';
import { routeIndex, routeSteps } from './route.ts';
import { useUnseen } from './use-unseen.ts';
import { v2Caution, v2Reason } from './v2/caution.ts';
import { DeliverySection } from './v2/Delivery.tsx';
import { BlockedBand, Clamp, type Fold, ItemDesk } from './v2/Desk.tsx';
import { deliveryOf, personsFiles } from './v2/parts.ts';
import { AwayMoves, awayFrom, RoundsBar, roundInFront, useRoundPick } from './v2/Rounds.tsx';

// The item's sheet content (SPEC §10.3): the bar, the headline and standfirst, the route, the moves,
// Details, the body and History, laid out stacked or, from a 1240 px sheet, in two columns.

export type SheetNav = { prev: boolean; next: boolean };

const NO_MARKS: ReadonlyMap<number, FileMark> = new Map();

// A file of no kind the phone's review draws, read as everywhere on the phone.
const renderPhoneFile = (file: Evidence) => <EvidenceViewer evidence={file} phone />;

type ItemSheetProps = {
  item: ItemView;
  full: boolean;
  nav: SheetNav;
  onNav: (dir: -1 | 1) => void;
  onFull: () => void;
  onClose: () => void;
};

const quietFor = (iso: string | undefined, now: number): string | null => {
  if (!iso) return null;
  const m = Math.max(1, Math.round((now - Date.parse(iso)) / 60_000));
  return m < 60
    ? t('when.minutes', { minutes: m })
    : t('when.hours', { hours: Math.round(m / 60) });
};

const dipWhen = (iso: string, now: number): string => {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(Date.parse(iso)) === day(now)) return t('sheet.when.today');
  if (day(Date.parse(iso)) === day(now - 86_400_000)) return t('sheet.when.yesterday');
  const lang = document.documentElement.lang || undefined;
  const within = now - Date.parse(iso) < 6 * 86_400_000;
  const fmt = new Intl.DateTimeFormat(
    lang,
    within ? { weekday: 'long' } : { day: 'numeric', month: 'short' },
  );
  return t('sheet.when.on', { day: fmt.format(Date.parse(iso)) });
};

// Where a note goes: to the agent by its name, or "al agente" when none holds the step yet. On an
// item an agent set aside, the note takes it up again (P7-R3-1), and says so (P5-R3-11).
export function leaveSays(agent: string | null, aside = false): ReactNode {
  if (aside)
    return agent
      ? tx('notes.leaveSaysAside', { agent: <b>{agent}</b> })
      : t('notes.leaveSaysAsideAny');
  return agent ? tx('notes.leaveSays', { agent: <b>{agent}</b> }) : t('notes.leaveSaysAny');
}

// Why the item was dropped: what the move that closed it said, when it said anything.
function dropReason(item: ItemView): string | undefined {
  const closing = item.events.findLast(
    (e) => e.type === 'transitioned' && e.data.to === item.state,
  );
  const reason = typeof closing?.data.reason === 'string' ? closing.data.reason.trim() : '';
  return reason || undefined;
}

export function ItemSheet({ item, full, nav, onNav, onFull, onClose }: ItemSheetProps) {
  const app = useApp();
  // What only code readers use (branch, diff, checks) folds behind «Detalles técnicos»: always on
  // the phone, and on the desk when the person chose it in Preferencias.
  const plain = usePlainReview(app.phone);
  // The board this item is on, when Studio shapes it: Editar tablero opens its editor.
  const summaries = boardsOf(useBoards(app.version));
  const board = boardOfCollection(summaries, item.collection);
  const type = typeOfItem(item, app.collectionOf);
  const word = (s: string) => stateWord(type, s);
  const now = app.now;
  // On a published board the step engine says whose turn it is, the step's round and the route.
  const live = useStudioBoard(item.collection, item.archived?.id)?.live;
  const received = useItemRules(item.id);
  const rulesSection = received.length
    ? {
        key: 'given-rules',
        title: t('rules.received'),
        summary: receivedSummary(received),
        node: (
          <RulesReceived
            received={received}
            stepName={(step) => (live ? stepById(live, step)?.name : undefined) ?? step}
          />
        ),
      }
    : null;
  const look = sheetLook(lookOf(item, now), live !== undefined);
  const onBoard = useMemo(
    () =>
      live
        ? boardItemOf(
            live,
            item,
            {
              done: boardSpeech(live).done,
              dip: (n, at) => t('sheet.dip', { count: n, when: at ? dipWhen(at, now) : '' }),
              redone: (n) => t('sheet.dipRedone', { count: n }),
              reopen: (at) => t('sheet.reopenDip', { when: at ? dipWhen(at, now) : '' }),
              bounce: (_n, cause) =>
                t(
                  cause === 'request'
                    ? 'sheet.dipBouncedRequest'
                    : cause === 'note'
                      ? 'sheet.dipBouncedNote'
                      : cause === 'requestNote'
                        ? 'sheet.dipBouncedRequestNote'
                        : 'sheet.dipBounced',
                ),
              merge: () => t('sheet.dipMerge'),
            },
            item.bounced,
          )
        : null,
    [live, item, now],
  );
  // Your own step (Propuesta, Triar): yours to fill and hand off, not a review.
  const ownStep = live ? ownStepOf(live, item) : undefined;
  // What the server read of the item on its board; once closed, who did its work and approved it.
  const closedBy = (item as ItemView & { board?: ItemBoardBlock }).board?.closedBy;
  const facts = useMemo(() => {
    const read = factsOf(item, type, now);
    const on = onBoard ? boardFactsOf(read, item, onBoard, ownStep !== undefined) : read;
    // A closed item was done by the agent that handed its work off, never by its reviewer.
    if (closedBy?.doneByPerson) return { ...on, agent: null, handed: null };
    return closedBy?.doer ? { ...on, agent: closedBy.doer } : on;
  }, [item, type, now, onBoard, ownStep, closedBy]);
  // A question waits for you, whatever step it was asked in.
  const lane = facts.question ? 'you' : (onBoard?.route.lane ?? laneOf(item.turn));
  // ---- what a Studio board adds: parts, links, waits, branch, rounds, motives (board-item.ts) ----
  const block = (item as ItemView & { board?: ItemBoardBlock }).board;
  const planned = planMoves(item.transitions, {
    own: facts.own,
    word,
    waits: waitsOf(item),
    draftWaits: draftWaitsOf(block),
    unlanded: item.landing === true || item.landingBy !== undefined,
  });
  const nameOf = (r: RelatedItem) => {
    const types = app.collectionOf(r.collection)?.types ?? [];
    const said = stateWordIn(types, r.closes === 'done' ? 'done' : r.state);
    const step = said === 'done' ? t('bs.done') : said;
    return { board: r.collection, step };
  };
  const links = live ? linksOf({ relations: item.relations, board: block }, nameOf) : null;
  const position = positionOf(item.state);
  const stepId = isClosed(position) ? null : position.step;
  const waits = live && links && stepId ? waitRows(live, stepId, links) : [];
  const strip = live
    ? branchStrip(live, item.state, item.fields, {
        merged: !!block?.merged,
        local: noRemoteOf(item),
        nothing: nothingLandedOf(item),
        // Said of Otea only while it has not given up: once it could not, an agent lands it.
        byOtea:
          item.landsBy === 'otea' &&
          item.landingBy?.by !== 'agent' &&
          item.landingBy?.by !== 'person',
        person: item.landingBy?.by === 'person',
      })
    : null;
  // While the person reviews it: what a clone without Otea's hook pushed since the handoff.
  const drift = useDrift(item.id, strip?.key === 'frozen', item.updatedAt);
  // In its land step: whether git shows it merged outside Otea already (P1-R3-9).
  const outside = useMergedOutside(item.id, strip?.key === 'landing', item.updatedAt);
  // Done: whether what landed is on the remote's base and the local one is behind it.
  const behind = useLocalBehind(
    item.id,
    isClosed(position) && position.closed === DONE && !nothingLandedOf(item),
    item.updatedAt,
  );
  // While the person reviews it: what is said beside Aprobar, from one source for every page that
  // offers it: the attached diff is not what lands (another tip, P1-R3-1; other files, P1-F2) and
  // what the assistant or the delivering agent advised (D-00b356).
  const notices = useReviewNotices(item, strip?.key === 'frozen', app.now);
  // And whether this round holds the same files as the one it answers (P5-F2).
  const sameRead = useRoundSame(item.id, strip?.key === 'frozen', item.updatedAt);
  // And which other open items change the same files, so one of them meets a conflict.
  const overlaps = useOverlaps(item.id, strip?.key === 'frozen');
  // And whether this round only merges main into what was approved: the review is that merge.
  const merge = useMergeOnly(item.id, strip?.key === 'frozen');
  const split = live?.split;
  const childSummary =
    split && split.board !== SAME ? summaries.find((b) => b.id === split.board) : undefined;
  const childCollection = split
    ? split.board === SAME
      ? item.collection
      : (childSummary?.collection ?? null)
    : null;
  const childItem = split
    ? split.board === SAME
      ? (live?.item ?? '')
      : (childSummary?.item ?? '')
    : '';
  const partsName =
    split && split.board !== SAME
      ? (links?.partsBoard ?? childSummary?.name ?? t('bi.parts.title'))
      : t('bi.parts.title');
  const roundsStep = live && stepId ? stepById(live, stepId) : undefined;
  // Every step it went through with its rounds, the step it is on last.
  const journey = live ? stepRounds(live, item.state, item.events) : [];
  // The step whose rounds the compare rail under Rondas shows: the one unfolded last there, else
  // the step it is on; named in the rail's title when the item went through several.
  const [chosen, setChosen] = useState<{ item: string; step?: string }>({ item: item.id });
  const chosenStep = chosen.item === item.id ? chosen.step : undefined;
  const rail = railStep(journey, chosenStep);
  const railName = journey.length > 1 ? journey.find(({ step }) => step === rail)?.name : undefined;
  const onFold = (step: string, opening: boolean) => {
    const next = selectOnFold(chosenStep, step, opening);
    setChosen(next === undefined ? { item: item.id } : { item: item.id, step: next });
  };
  const block0 = (item as ItemView & { board?: ItemBoardBlock }).board;
  const missing = block0?.missing ?? [];
  // On your own step the primary hands it off, named by the step ("Triar"), asking for the note when the step does;
  // while what the step waits for is open it stays off and says what it waits for.
  const held = waitBlock(waits);
  const deliver =
    ownStep && planned.primary
      ? {
          ...planned.primary,
          label: deliverLabel(ownStep, live ? { def: live, fields: item.fields } : undefined),
          deliver: true,
          ...(held ? { blocked: held } : {}),
          move: {
            ...planned.primary.move,
            reasonRequired:
              planned.primary.move.reasonRequired || missing.some(({ ref }) => ref === 'note'),
          },
        }
      : holdApproval(planned.primary, waits);
  const plan = live
    ? {
        ...planned,
        primary: deliver,
        quiet: planned.quiet.map((c) => {
          const to = positionOf(c.move.to);
          if (c.kind !== 'sendback' || isClosed(to) || to.step === stepId) return c;
          return {
            ...c,
            label: t('bi.backTo', { step: stepById(live, to.step)?.name ?? to.step }),
          };
        }),
      }
    : planned;
  const motives = plan.close.some((c) => c.move.to.startsWith('dropped__'));
  const dropChoices: DropChoice[] = plan.close
    .filter((c) => !motives || c.move.to !== 'dropped')
    .map((c) => ({ to: c.move.to, name: word(c.move.to) }));
  // The discard's dialog, with the hand-in on screen when it was opened: its reason takes a while.
  const [dropping, setDropping] = useState(false);
  const droppingOn = useRef<string | undefined>(undefined);
  const openDrop = () => {
    droppingOn.current = item.handIn;
    setDropping(true);
  };
  // Where the decision is kept at the foot of the sheet (see `d-decide`).
  const [dock, setDock] = useState<HTMLElement | null>(null);
  // The dialog closes itself once this answers; a refusal keeps it open (DropDialog).
  const drop = (choice: DropChoice, reason: string) =>
    app.move(item.id, choice.to, reason, t('bi.drop.done'), undefined, droppingOn.current);
  // Out of the dialog to what is new: the page from its head.
  const seeNew = () =>
    requestAnimationFrame(() =>
      (root.current ?? phoneRoot.current)?.firstElementChild?.scrollIntoView?.({ block: 'start' }),
    );
  // The part a refused move of your own step lacks, for its row to open and take the focus.
  const [lacked, setLacked] = useState<{ item: string; ref: string; n: number }>();
  const refuse = (c: MoveChoice) => {
    if (c.kind === 'approve') return approvalRefusal(item.id, waits);
    if (c.kind !== 'own' || !ownStep) return null;
    const no = handRefusal(item.id, missing);
    const row = no ? hand.find((r) => !r.ok && r.required && r.ref !== NOTE_REF) : undefined;
    if (row) setLacked((was) => ({ item: item.id, ref: row.ref, n: (was?.n ?? 0) + 1 }));
    return no;
  };
  const filled = (ref: string) => {
    const value = item.fields[ref];
    const held = Array.isArray(value)
      ? value.length > 0
      : value != null && String(value).trim() !== '';
    return held || item.evidence.some(({ module, size }) => module === ref && size !== 0);
  };
  // A file the step still asks for is missing in the checklist as it is on its card: one reading
  // (evidenceGaps), with the round's own files where the part asks for fresh ones.
  const lacking = live ? [...missing, ...evidenceGaps(live, item).required] : missing;
  const hand =
    live && ownStep ? handRows(live, ownStep, lacking, item.fields, filled, block0?.waived) : [];

  // ---- notes to the agent while it does its step (the notes mock) ----
  const thread = useMemo(() => threadOf(block, item.events), [block, item.events]);
  const agentStep =
    live && roundsStep && !ownStep && !isClosed(position) && position.phase === 'doing'
      ? roundsStep
      : undefined;
  const round = onBoard?.round ?? 0;
  const roundNotes = agentStep ? roundNotesOf(thread, agentStep.id, round) : [];
  // The round each step has got to: a review comment shows only in the round it went to (P5-8).
  const reachedOf = (s: string) =>
    Math.max(
      s === stepId ? round : 0,
      ...(journey.find((j) => j.step === s)?.rounds.map((r) => r.round) ?? [0]),
    );
  // While you review a step: comments on what was handed, which go with a send-back.
  const reviewing =
    live &&
    roundsStep &&
    !isClosed(position) &&
    position.phase === 'review' &&
    roundsStep.reviewer === 'you' &&
    app.session.canWrite
      ? roundsStep
      : undefined;
  const reviewComments = reviewing
    ? thread.filter((n) => n.review && n.step === reviewing.id && n.round === round)
    : [];
  const { unanswered } = notesCount(roundNotes);
  const worker = block?.worker;
  const noteTo = worker?.name ?? facts.agent;
  // What the agent has to hand, read only: its parts, then the wait for your notes' answers.
  const agentHand =
    live && agentStep
      ? handRows(live, agentStep, lacking, item.fields, filled, block0?.waived)
      : [];
  const deliverable = agentHand.filter((r) => r.required && r.ref !== NOTE_REF);
  const had = { done: deliverable.filter((r) => r.ok).length, of: deliverable.length };
  const pieces = useMemo(
    () => (live && agentStep ? anchorPieces(item.evidence, roundStartOf(live, item)) : []),
    [live, agentStep, item],
  );
  const noted = useMemo(() => notedOn(thread), [thread]);
  // While the agent's question waits for you, you answer it rather than leave a note.
  const canNote = !!agentStep && app.session.canWrite && !item.asks;
  // Whether this step takes notes at all, whatever the connection: the phone's review keeps one
  // written offline in its queue.
  const reviewStep =
    !item.asks &&
    !!roundsStep &&
    !isClosed(position) &&
    position.phase === 'review' &&
    roundsStep.reviewer === 'you';
  const noteStep = !item.asks && (!!agentStep || reviewStep);
  const mode = actsModeOf({
    look,
    canWrite: app.session.canWrite,
    question: facts.question,
    plan,
    asks: !!item.asks,
    aside: !!item.setAside,
    offline: app.sync?.offline === true,
  });
  // Reviewing an item that carries options, you pick one as you approve: the ways on are named for
  // the pick, and the moves keep the rest (the send-backs, the closes).
  const options = reviewing && live && stepId ? pickOf(live, item, block?.chosen) : undefined;
  const ways =
    options && live && stepId && mode === 'moves' ? pickWays(plan, live, stepId, word) : null;
  const picking =
    options && ways && ways.ways.length > 0 ? { pick: options, ways: ways.ways } : undefined;
  const actsMode = picking ? 'pick' : mode;
  const actsPlan = picking && ways ? ways.rest : plan;
  // A draft that arrived and waits to be read: the bar's main button opens it in Studio, where it is
  // published. It decides nothing here.
  const draft = block?.request;
  const reviewDraft =
    item.turn === 'human' &&
    draft?.arrived &&
    !draft.published &&
    actsMode === 'moves' &&
    !actsPlan.primary &&
    app.session.canConfigure &&
    !app.phone
      ? studioHash({ kind: 'board', board: draft.board })
      : undefined;
  const steps = onBoard ? onBoard.route.steps : type ? routeSteps(type) : [];
  const ci = onBoard ? onBoard.route.ci : type ? routeIndex(type, item.state, facts.visited) : 0;
  // Its holder is no longer connected, and the lease alone keeps it (P7-R3-10).
  const gone = look === 'working' ? goneHolder(item, app.agents, now) : null;
  const stand = standOf({
    look,
    agent: standAgentOf(facts, onBoard !== null && item.turn === 'agent', !!closedBy?.doer),
    round: facts.round,
    question: facts.question,
    own: facts.own,
    quiet:
      look === 'stuck'
        ? withSession(quietFor(item.expiredLease?.expiresAt, now), item.expiredLease?.session)
        : null,
    notice: noticeLine(item),
    hush: hushLine(item, now),
    left: facts.left,
    goneAt: item.expiredLease?.gone ? clockOf(Date.parse(item.expiredLease.expiresAt)) : undefined,
    why: look === 'dropped' ? dropReason(item) : undefined,
    archived: item.archived?.board,
    reopened: onBoard?.reopened?.why,
    byYou: !!closedBy?.doneByPerson,
    aside: item.setAside?.by,
    landing: item.landing,
    landingBy: item.landingBy,
    heldInMain: item.heldInMain,
    waits: item.landsAfter?.overlap ? item.landsAfter.first : undefined,
    merging: item.merging?.after,
    bounced: item.bounced ? item.bounced.reason : undefined,
    bouncedCause: item.bounced?.cause,
    changedAfterApproval: item.changedAfterApproval !== undefined,
    asksOn: item.holderAsks,
    askedFor: item.asks?.for,
    gone: gone
      ? { agent: gone.name, ended: gone.ended === true, quiet: quietFor(gone.lastSeen, now) }
      : undefined,
  });
  const standWords = tx(
    stand.key as 'sheet.stand.handedRound',
    {
      agent: <b>{stand.agent}</b>,
      round: stand.round ?? 0,
      ...(stand.time ? { time: stand.time } : {}),
      ...(stand.notice ? { notice: stand.notice } : {}),
      ...(stand.why ? { why: stand.why } : {}),
      ...(stand.board ? { board: stand.board } : {}),
      ...(stand.item ? { item: <b>{stand.item}</b> } : {}),
    } as never,
  );
  // An item nobody will bring an agent to says so in its header too, not only below (P8-R2-7).
  const silentHere = unheard(item, app.agents, now);
  // Where an answer is for one agent, the sentence speaks of that one, and where none is known to
  // have it, of none (B19).
  const heardFrom = speakingOf(app.agents, item.answerFor);
  const said = answerSaid(app.agents, item);
  const standText = silentHere ? (
    <>
      {standWords}{' '}
      {said
        ? answerWords(said)
        : unheardLead(
            workingAgents(heardFrom, app.all, now, item.collection),
            heardFrom,
            item.id,
            assistantHereNow(app),
            // At the maximum no board is named to open an agent on.
            whoStarts(app) === 'full' ? undefined : item.collection,
          )}
    </>
  ) : (
    standWords
  );
  const pathIndex = (state: string) => (type ? routeIndex(type, state, facts.visited) : -1);
  const presetDips = facts.sentBack.map((r, i) => ({
    at: pathIndex(r.state),
    label: t('sheet.dip', {
      count: facts.sentBack.slice(0, i + 1).filter((x) => x.state === r.state).length,
      when: dipWhen(r.at, now),
    }),
  }));

  // The notes form, drawn from the button that asked for it.
  const [notes, setNotes] = useState<{
    choice: MoveChoice;
    button: HTMLButtonElement;
    open: boolean;
    below: number | null;
    // The hand-in on screen at the press: what goes with the words, however long they take.
    on: string | undefined;
  } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const phoneRoot = useRef<HTMLDivElement>(null);
  useItemMotion(item, app.sync?.offline === true, () => root.current ?? phoneRoot.current);
  const openNotes = (choice: MoveChoice, button: HTMLButtonElement) => {
    if (notes?.open && notes.choice.move.to === choice.move.to) {
      // A second press of the button that opened the box is no way to close it (Cancelar and Escape
      // are): the person pressing again expects the act, and it only took the box away. It takes them
      // to the words, where the button that does it stands.
      root.current?.querySelector<HTMLTextAreaElement>('.notes textarea')?.focus();
      return;
    }
    const below = root.current?.querySelector('.d-details')?.getBoundingClientRect().top ?? null;
    setNotes({ choice, button, open: true, below: notes ? null : below, on: item.handIn });
  };
  // The note to the agent at work, drawn from «Dejar una nota» as the notes form is.
  const [noting, setNoting] = useState<{
    button: HTMLButtonElement;
    open: boolean;
    below: number | null;
  } | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const toggleNote = (button: HTMLButtonElement) => {
    if (noting?.open) {
      setNoting({ ...noting, open: false });
      return;
    }
    const below = root.current?.querySelector('.d-details')?.getBoundingClientRect().top ?? null;
    setAnchor(null);
    setNoting({ button, open: true, below: noting ? null : below });
  };
  // True once the note went; on a failure the box it was typed in keeps it.
  const postNote = (text: string, on?: NoteAnchorInput): Promise<boolean> =>
    app.note(item.id, text, on).then(
      () => {
        // The note now stands in the thread, in sight: only a reader of the screen is told.
        // To the agent by its name, or «al agente» while none has taken the step yet.
        announce(
          reviewing
            ? t('notes.review.saved', { title: shortTitle(item.title) })
            : noteTo
              ? t('notes.sent', { agent: noteTo, title: shortTitle(item.title) })
              : t('notes.sentAny', { title: shortTitle(item.title) }),
        );
        cleared(`note:${item.id}`);
        requestAnimationFrame(() => root.current && clearOfToast(root.current));
        return true;
      },
      (why) => {
        // A change proposed on a diagram is asked from the review, which says why itself.
        if ((on?.place as { kind?: unknown } | undefined)?.kind === 'proposal') throw why;
        toast({ msg: t('notes.failed'), id: item.id, fail: `note:${item.id}` });
        return false;
      },
    );
  const sendNote = (text: string) => {
    if (!noting) return;
    // On a recording, the moment its player is at goes with the note. The form closes once it went.
    void postNote(text, noteAnchor(anchor)).then((went) => {
      if (went) setNoting((n) => (n ? { ...n, open: false } : n));
    });
  };
  // The reader's note: what it sends, and the notes already left on its files, drawn where they are;
  // the comments of the review still open can be changed or taken back before they go (P5-3).
  const notChanged = () => {
    toast({ msg: t('notes.failed'), id: item.id, fail: `note:${item.id}` });
    return false;
  };
  const readerNote: ReaderNote | undefined =
    canNote || reviewing
      ? {
          onSend: (text, on) => postNote(text, on),
          left: thread,
          pending: (n) =>
            !!reviewing && n.review !== undefined && n.step === reviewing.id && n.round === round,
          onEdit: (n, text) => app.editNote(item.id, n, text).then(() => true, notChanged),
          onWithdraw: (n) => app.withdrawNote(item.id, n).then(() => true, notChanged),
          onChange: (n, proposal) => app.changeProposal(item.id, n, proposal).then(() => true),
          ...(canNote ? { agent: { name: noteTo ?? null } } : {}),
        }
      : undefined;
  const quiet = canNote ? quietMinutes(worker, now) : null;
  const who = noteTo ?? t('notes.anyAgent');
  // After the note: the agent has gone quiet, or how many deliverables were in and when it reads.
  const noteSays =
    quiet !== null
      ? t('notes.quiet', { agent: who, minutes: quiet })
      : [had.of > 0 ? t('notes.had', { done: had.done, count: had.of }) : null, t('notes.nextBeat')]
          .filter(Boolean)
          .join(' · ');
  const leave = canNote
    ? {
        open: !!noting?.open,
        says: leaveSays(noteTo ?? null, !!item.setAside),
        onToggle: toggleNote,
      }
    : undefined;
  const send = (text: string) => {
    if (!notes) return;
    const c = notes.choice;
    const kind = c.deliver ? 'deliver' : c.move.closes === 'done' ? 'close' : c.kind;
    setNotes({ ...notes, open: false });
    app
      .move(
        item.id,
        c.move.to,
        text,
        toastOf(kind, item.title, word(c.move.to)),
        undefined,
        notes.on,
      )
      .catch((error: unknown) => {
        // The words were taken out of the box when they were sent: a move that did not go keeps
        // them, as a capture does after a failed save, and the person is told it did not go
        // (rc18 t05 F3).
        const kept = text.trim() !== '';
        if (kept) keepDraft(draftStore(), draftKeyOf(item.id, c.move.to), text);
        toast({
          msg: kept
            ? `${refusalOf(error, t('sheet.refused'))} ${t('sheet.noteKept')}`
            : refusalOf(error, t('sheet.refused')),
          id: item.id,
          fail: `move:${item.id}`,
        });
      });
  };

  // ---- the reader: the round's files one at a time, opened from the evidence (review mock) ----
  // Closed, both the desk and the phone read the step of the last round handed off (see PhoneItem).
  const readerStep = stepId;
  const readerRounds = useMemo(() => {
    const on = live ? { def: live, ...(readerStep ? { step: readerStep } : {}) } : undefined;
    const read = roundsOf(item.events, item.evidence, type?.states ?? [], on);
    return phoneRounds(read, item.turn === 'human');
  }, [item.events, item.evidence, item.turn, type, live, readerStep]);
  // The round each file was handed in, for the modules that say it (P5-5).
  const roundOf = useMemo(
    () => new Map(readerRounds.flatMap((r) => r.evidence.map((e) => [e.id, r.n] as const))),
    [readerRounds],
  );
  const handed = useMemo(
    () => readerOf(readerRounds, item.evidence, blindPartsOf(type)),
    [readerRounds, item.evidence, type],
  );
  // After a send-back, while the newest round waits for your verdict: what you asked stands beside
  // what the agent answered, this round's files are marked against the round before (fileMarks, the
  // phone's judgement), the files of the rounds before fold, and no note is said twice.
  const newestRound = readerRounds[0];
  const inRound =
    item.turn === 'human' &&
    !facts.question &&
    readerRounds.length > 1 &&
    newestRound?.tag === 'yours';
  // What stands at the top of the page, as bodySections draws it (the same two conditions): what
  // you asked, when the send-back had words, and what the agent said, unless it asked a question.
  // Rounds and History leave out those words and only those, whatever the send-back said.
  const above = inRound
    ? [
        facts.mine && item.turn === 'human' ? facts.mine.reason : '',
        facts.handed && !facts.question ? facts.handed.note || facts.handed.reason : '',
      ]
        .map((text) => text.trim())
        .filter(Boolean)
    : [];
  const roundView = (() => {
    if (!inRound || !newestRound) return undefined;
    const current = new Set(newestRound.evidence.map(({ id }) => id));
    const here = new Set(newestRound.evidence.flatMap(({ sha256 }) => (sha256 ? [sha256] : [])));
    // Every other file folds: the earlier rounds', another step's, the ones you attached. The ones
    // whose bytes this round holds already are not counted twice.
    const others = distinctFiles(
      item.evidence.filter(({ id, sha256 }) => !current.has(id) && !(sha256 && here.has(sha256))),
    );
    const fresh = distinctFiles(newestRound.evidence);
    return { n: newestRound.n, current, fresh, others, all: fresh + others, above };
  })();
  // A round that holds the same work as the one it answers, and how many files it adds: asked only
  // for a capture, it says so, and it is no warning (D-16f2be).
  const same = sameRead
    ? {
        ...sameRead,
        fresh: [...handed.marks.values()].filter((mark) => mark !== 'same').length,
      }
    : null;
  // While the agent works, the reader reads this round's files, the ones a note can be on.
  const reader = useMemo(
    () => (agentStep ? readerOf([], pieces) : handed),
    [agentStep, pieces, handed],
  );
  // What the reader opens: this round's files first, then every other file of the item, so a note's
  // cite or a proof chip that names a file of an earlier round, of another step or one you attached
  // opens that file and never another. Aprobar's count (`unseen`) is still this round's alone: it is
  // what the approval is made on (the branch's tip), and it counted the newest round's before too.
  const readable = useMemo(() => {
    const held = new Set(reader.files.map(({ id }) => id));
    return [...reader.files, ...latestFirst(item.evidence.filter(({ id }) => !held.has(id)))];
  }, [reader.files, item.evidence]);
  const movedAt = item.events.flatMap((e) => (e.type === 'transitioned' ? [e.at] : []));
  const review = { note: reviewing ? readerNote : undefined, roundOf, movedAt };
  const [reading, setReading] = useState<{ item: string; at: number; open: boolean } | null>(null);
  // The round the person looks at, when it is not the newest one alone (desk and phone).
  const [pick, setPick] = useRoundPick(item, readerRounds[0]?.n);
  const away = awayFrom(readerRounds, pick, item.turn);
  const inFront = roundInFront(readerRounds, pick);
  const actingOn =
    inFront.comparing && inFront.seen === readerRounds[0] && item.turn === 'human'
      ? t('rounds.actsOn', { n: readerRounds[0]?.n ?? 0 })
      : undefined;
  // The files opened in the reader, on this device or another (opened.ts).
  const [seen, markSeen] = useOpened(item.id, app.session.canWrite);
  const readAt = reading?.item === item.id ? reading : null;
  // What this page shows: a move made from it says which hand-off it was looked at.
  useEffect(() => showsHandIn(item.id, item.handIn), [item.id, item.handIn]);
  const [start, setStart] = useState<ReaderPick | undefined>(undefined);
  // Opened to write a note on `start` (a line of the inline diff), not to read it.
  const [write, setWrite] = useState(false);
  const onRead = (id?: number, pick?: ReaderPick, writing = false) => {
    const at = id === undefined ? 0 : readable.findIndex((e) => e.id === id);
    // A file the item does not hold opens nothing: never another one in its place.
    if (at < 0) return;
    setStart(pick);
    setWrite(writing);
    setReading({ item: item.id, at, open: true });
  };
  // A note's cite on a line or a node opens the reader there; a line of the inline diff opens it
  // to write a note on that line, the focus in the note's box.
  useEffect(() => {
    const open = (e: Event) => {
      const {
        evidence,
        pick,
        write: writing,
      } = (e as CustomEvent<{ evidence: number; pick: ReaderPick; write?: boolean }>).detail;
      if (readable.some(({ id }) => id === evidence)) onRead(evidence, pick, writing === true);
    };
    window.addEventListener(READ_AT, open);
    return () => window.removeEventListener(READ_AT, open);
  });
  const closeReader = () => setReading((r) => (r ? { ...r, open: false } : r));
  // The last file taken off leaves nothing to read: the reader stays closed when another one comes.
  const nothingToRead = readable.length === 0;
  useEffect(() => {
    if (nothingToRead) setReading(null);
  }, [nothingToRead]);
  // A move made from inside the reader is the page's own: the reader closes, then the move's button
  // below is pressed, so a refusal or the notes form shows where it always does.
  const pressMove = (to: string) => {
    closeReader();
    let tries = 0;
    const press = () => {
      if (document.querySelector('.rd-dialog, .rvp') && tries++ < 90) {
        requestAnimationFrame(press);
        return;
      }
      // The decision stands once, in the bar at the pane's foot (the page's own row where it has
      // none; the phone's dock).
      const find = (from: ParentNode | null | undefined) =>
        from?.querySelector<HTMLButtonElement>(`[data-move="${CSS.escape(to)}"]`);
      const button =
        find(dock) ??
        find(root.current) ??
        (app.phone ? find(document.querySelector('.p-dock')) : null);
      if (button) pressInView(button);
      // The button the page was to press is not there: said, never a press that did nothing.
      else toast({ msg: t('sheet.refused'), id: item.id, fail: `move:${item.id}` });
    };
    requestAnimationFrame(press);
  };
  const choices = plan.primary ? [plan.primary, ...plan.quiet] : plan.quiet;
  const approveChoice = choices.find((c) => c.kind === 'approve' && !c.blocked);
  // Aprobar stands on the page, held or not: a question or a stuck item offers none.
  const approving = mode === 'moves' && choices.some((c) => c.kind === 'approve');
  const backChoice = plan.quiet.find((c) => c.kind === 'sendback' && !c.blocked);
  const backs = plan.quiet.filter((c) => c.kind === 'sendback' && !c.blocked);
  const severalBacks = backs.length > 1;
  const deciding = mode === 'moves' && app.session.canWrite && !!(approveChoice || backChoice);
  // What the decision bar counts, once, for the desk's bar and the phone's: the files of the round not
  // seen, as the server reads the hand-in (the review and `otea show` say the same count), the parts
  // the step requires that nothing was attached to, and the notes left that go with no send-back.
  // Only where the hand-in cannot be read, the files not opened here. A pick approves too: each of
  // its ways is weighed as Aprobar is.
  const weighs = (!!approveChoice && deciding) || (!!picking && app.session.canWrite);
  const counted = useUnseen(
    item.id,
    weighs,
    `${item.updatedAt}:${item.evidence.map((e) => e.id).join(',')}:${seen.size}:${!!readAt?.open}`,
  );
  const unseen = weighs ? (counted ?? unopenedOf(reader.files, seen)) : null;
  const barUnseen = unseen
    ? {
        n: unseen.unopened,
        total: unseen.total,
        ...(counted?.unshown ? { unshown: counted.unshown } : {}),
      }
    : undefined;
  // An approval asks while it does not know: not read, and nothing not opened here to ask about.
  const unread = weighs && counted === undefined && !unseen?.unopened;
  const barRequired = live ? evidenceGaps(live, item).required.length : 0;
  // What a review marked «needs a change», and what it holds that no send took, is held back here
  // too, with the review closed.
  const flagged = weighs ? (counted?.flagged ?? 0) : 0;
  const unsent = useUnsentIn(app.project?.id, item.id);
  const askingLine =
    v2Reason({
      unseen: barUnseen,
      unread,
      flagged,
      required: barRequired,
      notes: reviewComments.length,
      ...unsent,
    }) ?? undefined;
  // Approving a delivery whose "at least N of" group is short asks once (a second press approves).
  // Asked here, for the page and for the reader (useCaution): a file attached meanwhile asks again.
  // It also asks for what was not seen, a required part missing and the notes not sent, never as a
  // block (v2Caution).
  const cautionOf = (c: MoveChoice) => {
    if (!live || c.kind !== 'approve') return null;
    const group = shortGroupCaution(evidenceGaps(live, item).groups, c.label);
    return v2Caution({
      group,
      unseen: barUnseen,
      unread,
      flagged,
      required: barRequired,
      notes: reviewComments.length,
      ...unsent,
      action: c.label,
    });
  };
  const careful = useCaution(cautionKeyOf(item), cautionOf);
  // What the review cannot tell by itself, of the page's question: the step's own requirements. The
  // files not seen, what is flagged and the notes it counts and says itself.
  const stepAsk = (c: MoveChoice) =>
    live
      ? v2Caution({
          group: shortGroupCaution(evidenceGaps(live, item).groups, c.label),
          required: barRequired,
          action: c.label,
        })
      : null;
  const decide = deciding
    ? {
        notice: reviewComments.length
          ? t('notes.review.notice', { count: reviewComments.length })
          : undefined,
        back: !backChoice
          ? undefined
          : {
              // Where no round of review is open, the desk's review sends the words written in it
              // as the reason of the move (your own step), with the step it goes back to.
              ...(readerNote ? {} : { asReason: true as const }),
              ...(reviewing ? {} : { to: backChoice.move.to }),
              ...(severalBacks
                ? // Which step it goes back to is the person's choice: on the page, or in the
                  // desk's review among its targets.
                  {
                    label: backChoice.label,
                    onClick: () => pressMove(backChoice.move.to),
                    targets: backs.map((c) => ({ to: c.move.to, label: c.label })),
                  }
                : // Sent from the review itself, with the comments already left.
                  { label: t('notes.back.sendPlain'), direct: true as const }),
            },
        // A group short asks once, here, with the reader open; the second press closes it and goes.
        approve: approveChoice
          ? {
              label: approveChoice.label,
              ask: stepAsk(approveChoice) ?? undefined,
              // The review asked, the page's question with its own: the page's button, pressed
              // for it, goes through.
              confirm: (handoff?: string) => {
                careful.letThrough(approveChoice.move.to, handoff !== undefined);
                // The move says which hand-off was looked at, and is refused if it is another.
                if (handoff !== undefined) expectHandIn(item.id, approveChoice.move.to, handoff);
                pressMove(approveChoice.move.to);
              },
            }
          : undefined,
        warn: careful.line || undefined,
        notices: notices.map(({ text }) => text),
        extra: merge ? mergeOnlyText(merge) : undefined,
      }
    : undefined;
  // What holds Aprobar back (a link, a part still open) is said in the review too, its button off.
  const heldBack =
    mode === 'moves' && app.session.canWrite && !approveChoice
      ? choices.find((c) => c.kind === 'approve' && c.blocked)
      : undefined;
  // With an earlier round in front the reader decides nothing either.
  const reviewDecide = away
    ? undefined
    : heldBack
      ? {
          ...decide,
          // Its button is off: there is nothing to confirm.
          approve: { label: heldBack.label, blocked: heldBack.blocked, confirm: () => undefined },
        }
      : decide;
  // What Aprobar says in one line under the moves, never holding it: the review comments that would
  // stay as notes of this round. What was not seen is the bar's alone to say.
  const stayingLine =
    deciding && reviewComments.length
      ? t('notes.review.notice', { count: reviewComments.length })
      : undefined;
  const canRead = app.session.canWrite && readable.length > 0;

  const cells = detailCells({
    item,
    type,
    facts,
    own: facts.own && look === 'yours',
    now,
    board: live
      ? {
          reviewer: roundsStep ? roundsStep.reviewer : 'none',
          ...(closedBy ? { reviewedBy: closedBy.reviewer ?? null } : {}),
          ...(closedBy?.reviewerRelayedBy ? { relayedBy: closedBy.reviewerRelayedBy } : {}),
        }
      : undefined,
    agents: app.agents,
    types: app.collectionOf(item.collection)?.types.length,
  });
  const canWrite = app.session.canWrite;
  const proofSections = (block?.checklists ?? []).map((list) => ({
    key: `bi:proof:${list.part}`,
    node: (
      <ProofChecklist
        list={list}
        short={(block?.missing ?? []).some(({ ref }) => ref === list.part)}
        onRead={
          canRead
            ? (id: number, line?: number) => onRead(id, line ? { line } : undefined)
            : undefined
        }
      />
    ),
  }));
  const boardSections =
    live && links
      ? [
          ...proofSections,
          // Its parts are shown whatever its step: `otea create --parent` splits any item. Only a
          // board that splits offers to make another.
          ...((split && childCollection) || links.parts.length
            ? [
                {
                  key: 'bi:parts',
                  node: (
                    <PartsSection
                      item={item}
                      links={links}
                      boardName={partsName}
                      childItem={childItem}
                      childCollection={childCollection}
                      canWrite={canWrite}
                      now={now}
                    />
                  ),
                },
              ]
            : []),
          {
            key: 'bi:links',
            node: (
              <LinksSection
                item={item}
                links={links}
                canWrite={canWrite}
                now={now}
                boardOf={(x) => x.collection}
              />
            ),
          },
        ]
      : [];
  const only = journey.length === 1 ? journey[0]?.rounds : undefined;
  const hasNotes =
    journey.length > 1 ||
    thread.length > 0 ||
    (!!only && (only.length > 1 || (only[0]?.notes.length ?? 0) > 0));
  const sections = bodySections({
    item,
    type,
    facts,
    canWrite,
    now,
    plain,
    onRead: canRead ? onRead : undefined,
    round: roundView,
    board: live
      ? {
          options: new Set(
            Object.values(live.parts)
              .filter((p) => p.show === 'options')
              .map((p) => p.id),
          ),
          chosen: block?.chosen,
          picking: !!picking,
          rounds: journey.length ? (
            <RoundNotes
              steps={journey}
              rail={rail}
              onFold={onFold}
              above={above}
              notes={(step, r) => (
                <RoundNotesLine
                  notes={roundNotesOf(thread, step, r, reachedOf)}
                  at={{ step, round: r }}
                  live={!!agentStep && step === agentStep.id && r === round}
                  evidence={item.evidence}
                  now={now}
                />
              )}
            />
          ) : null,
          // Where the board's layout places no Rondas, they come after the fields only when
          // there is something to say or a review to say it to.
          roundsAfter: hasNotes || (!!roundsStep && roundsStep.reviewer !== 'none'),
          sections: boardSections,
          steps: rail ? { def: live, step: rail } : { def: live },
          railName,
          noted,
          gaps: evidenceGaps(live, item),
        }
      : undefined,
  });
  // While the agent works, the round's thread comes first: it is all you can do there.
  if (agentStep && roundNotes.length)
    sections.unshift({
      key: 'notes',
      node: (
        <NotesSection
          notes={roundNotes}
          evidence={item.evidence}
          now={now}
          agent={noteTo}
          at={{ step: agentStep.id, round }}
        />
      ),
    });
  const aboveIds = new Set(
    item.events
      .filter(
        (e) => e.type === 'transitioned' && (e.at === facts.handed?.at || e.at === facts.mine?.at),
      )
      .map(({ id }) => id),
  );
  const lines = withoutSaidAbove(historyOf(item.events, type, word, now, live), {
    ids: aboveIds,
    texts: above,
  });
  const stateShown = word(item.state);
  const yours = item.turn === 'human';
  const route =
    steps.length > 0 ? (
      <Route
        id={item.id}
        steps={steps}
        words={
          onBoard
            ? onBoard.route.words
            : // A dropped item of a board: its reviews are visits, unnamed, as on the board's route.
              steps.map((s) => (live && s.name.endsWith('__review') ? '' : word(s.name)))
        }
        ci={ci}
        lane={lane}
        look={look}
        dips={onBoard ? onBoard.route.dips : presetDips}
        phone={app.phone}
      />
    ) : null;

  // A round that only merges main in, in Otea's words and with what the merge changed by hand: said in
  // the delivery's head and reachable from the decision bar, which counts it with the notices.
  const mergeNode = merge ? (
    <>
      <span>{mergeOnlyText(merge)}</span>
      {merge.diff === '' ? null : (
        <details>
          <summary>{t('bi.branch.mergeOnlyDiff')}</summary>
          <pre className="mono">{merge.diff}</pre>
        </details>
      )}
    </>
  ) : undefined;

  if (app.phone) {
    // On the phone: what was delivered first, the rounds in one line, the moves docked. What
    // was asked is the item's fields; the rounds, the evidence and the board's sections are
    // drawn by the delivery. Its links are added and taken out there too; its parts are read.
    // On a board only the creation form's fields are what was asked: the rest (the findings, the
    // options, the sources an agent filled in) are its work, drawn as the desk draws them and not
    // kept in the closed «Lo pedido» (field study 3: a decision showed none of what was researched).
    const asked = new Set(live?.form.map(({ ref }) => ref));
    const fieldKey = (key: string) => key.slice(2);
    const request = sections.filter(
      ({ key }) => key.startsWith('f:') && (!live || asked.has(fieldKey(key))),
    );
    const longWork = live
      ? sections.filter(({ key }) => key.startsWith('f:') && !asked.has(fieldKey(key)))
      : [];
    // The short ones (a link, a number) are cells of the details, as on the desk; the branch's own go
    // to its fold.
    const blocks = detailBlocks(type, item.fields);
    const shortWork: WorkedSec[] = live
      ? [...blocks.primary, ...(blocks.sections ?? []).flatMap((s) => s.blocks), ...blocks.side]
          .flatMap((b) => (b.kind === 'fields' ? b.values : []))
          .filter(
            (v) => v.field.module !== 'markdown' && v.value !== '' && !asked.has(v.field.name),
          )
          .map((v) => ({
            key: `f:${v.field.name}`,
            // What the agent read is there to be opened before deciding: a link stays on the page.
            ...(/^https?:\/\//.test(v.value) ? {} : { short: true as const }),
            ref: v.field.name,
            node: (
              <Plain k={`f:${v.field.name}`} label={v.label} className="d-sec field">
                <div {...slotData(v.at)}>
                  <Value placed={v} />
                </div>
              </Plain>
            ),
          }))
      : [];
    const worked: WorkedSec[] = [
      ...longWork.map((s) => ({ ...s, ref: fieldKey(s.key) })),
      ...shortWork,
    ];
    const firstField = request[0]?.key.slice(2);
    return (
      <ItemTypeScope type={type}>
        <ItemEvidence.Provider value={item.evidence}>
          <ItemReview.Provider value={review}>
            <PhoneItem
              rootRef={phoneRoot}
              item={item}
              type={type}
              board={
                live
                  ? // Closed, the rounds read are the last handed off (P5-F11): the step the history
                    // opens on can be one that never handed anything, and showed no evidence.
                    { def: live, step: stepId }
                  : undefined
              }
              look={look}
              facts={facts}
              plan={actsPlan}
              mode={actsMode}
              pick={picking}
              word={word}
              stand={standText}
              route={route}
              checks={
                <>
                  {/* Its branch and where it stands: «fusionada» once merged, as on the desk (WF-3). */}
                  <RequestChangedLine changed={item.requestChanged} />
                  {hand.length ? (
                    <HandChecklist
                      item={item}
                      rows={hand}
                      canWrite={app.session.canWrite}
                      ask={lacked?.item === item.id ? lacked : undefined}
                    />
                  ) : null}
                  {agentStep && !facts.question ? (
                    <HandChecklist
                      forAgent
                      item={item}
                      rows={agentHand}
                      canWrite={false}
                      canWaive={app.session.canWrite}
                      notes={roundNotes.length ? { unanswered } : undefined}
                    />
                  ) : null}
                  {proofSections.map(({ key, node }) => (
                    <div key={key}>{node}</div>
                  ))}
                </>
              }
              from={
                <>
                  <FromTurns turns={item.fromMessages} />
                  <AskedAbout item={item.id} />
                  <FromBandeja from={item.fromBandeja} />
                </>
              }
              more={[
                ...(sections.some(({ key }) => key.startsWith('r:'))
                  ? [
                      {
                        key: 'rounds',
                        title: t('iv2.f.rounds'),
                        node: (
                          <Body
                            id={item.id}
                            sections={sections.filter(({ key }) => key.startsWith('r:'))}
                          />
                        ),
                      },
                    ]
                  : []),
                ...(rulesSection ? [rulesSection] : []),
                {
                  key: 'history',
                  title: t('iv2.f.history'),
                  summary: t('iv2.f.historyCount', { count: lines.length }),
                  node: (
                    <History
                      id={item.id}
                      lines={lines}
                      events={item.events}
                      offline={app.sync?.offline === true}
                    />
                  ),
                },
              ]}
              technical={
                strip || behind ? (
                  <BranchLine
                    strip={strip}
                    behind={behind}
                    drift={drift}
                    outside={outside}
                    same={same}
                    item={item.id}
                    overlaps={overlaps}
                    merge={merge}
                    waits={landsAfterText(item.landsAfter)}
                  />
                ) : undefined
              }
              notices={notices}
              technicalNotices={branchNoticeCount({
                behind,
                drift,
                same,
                merge,
                waits: landsAfterText(item.landsAfter),
                overlaps,
              })}
              details={<Details cells={cells} k={`${item.state}:${item.updatedAt}`} />}
              detailsSummary={[facts.agent, typeWord(type, item.type), item.collection]
                .filter(Boolean)
                .join(' · ')}
              worked={worked}
              request={request.length ? <Body id={item.id} sections={request} /> : null}
              requestSummary={firstField ? requestLine(String(item.fields[firstField] ?? '')) : ''}
              blocked={live ? <BlockedBand rows={waits} now={now} approving={approving} /> : null}
              onRead={onRead}
              draft={
                draft ? (
                  <DraftLine request={draft} turn={item.turn} canConfigure={false} onPhone />
                ) : null
              }
              inFront={pick}
              onInFront={setPick}
              bar={{
                gone: block?.draftGone,
                unseen: barUnseen,
                required: barRequired,
                notes: reviewComments.length,
                asking: askingLine,
                extra: mergeNode,
              }}
              links={
                links &&
                (app.session.canWrite ||
                  links.parts.length ||
                  links.blockers.length ||
                  links.blocking.length ||
                  links.related.length) ? (
                  <>
                    {live ? <WaitChecklist rows={waits} child={partsName} now={now} /> : null}
                    {links.parts.length ? (
                      <PartsSection
                        item={item}
                        links={links}
                        boardName={partsName}
                        childItem={childItem}
                        childCollection={childCollection}
                        canWrite={false}
                        now={now}
                      />
                    ) : null}
                    <LinksSection
                      phone
                      item={item}
                      links={links}
                      canWrite={app.session.canWrite}
                      now={now}
                      boardOf={(x) => x.collection}
                    />
                  </>
                ) : null
              }
              linksSummary={
                links
                  ? [
                      ...links.parts,
                      ...links.blockers,
                      ...links.blocking,
                      ...links.related.flatMap((g) => g.items),
                    ]
                      .map((x) => x.id)
                      .join(' · ')
                  : ''
              }
              onDrop={live && dropChoices.length ? openDrop : undefined}
              refuse={live ? refuse : undefined}
              careful={careful}
              back={live ? (to: string) => backOf(live, item, to) : undefined}
              onClose={onClose}
              notes={
                live
                  ? {
                      of: (n) => roundNotesOf(thread, stepId, n, reachedOf),
                      ...(stepId ? { step: stepId } : {}),
                      noted,
                      ...(canNote && agentStep
                        ? {
                            leave: {
                              round,
                              to: noteTo,
                              step: agentStep.name,
                              pieces,
                              says:
                                quiet !== null || had.of === 0
                                  ? noteSays
                                  : t('notes.had', { done: had.done, count: had.of }),
                              warn: quiet !== null,
                              send: (text: string, on: number | null) =>
                                postNote(text, noteAnchor(on)),
                              sendOn: (text, on) => postNote(text, on),
                            },
                          }
                        : reviewing
                          ? {
                              // While you review: a comment on a file goes with a send-back, or
                              // stays a note of this round if you approve (the desk's rule).
                              review: {
                                commented: reviewComments.length > 0,
                                count: reviewComments.length,
                              },
                            }
                          : {}),
                    }
                  : undefined
              }
            />
            {live ? (
              <DropDialog
                open={dropping}
                item={item}
                choices={dropChoices}
                branch={strip?.value || undefined}
                onClose={() => setDropping(false)}
                onDrop={drop}
                onSeeNew={seeNew}
              />
            ) : null}
            {readable.length > 0 ? (
              // The page's files open here: the phone's review, over the same files, decision and
              // notes as the desk's.
              <PhoneReview
                key={item.id}
                open={!!readAt?.open}
                onClose={closeReader}
                files={readable}
                at={readAt?.at ?? 0}
                onAt={(at) => setReading({ item: item.id, at, open: true })}
                decide={reviewDecide}
                judges={!away && app.sync?.offline === true && reviewStep}
                note={readerNote}
                canNote={app.canCapture && noteStep}
                offline={app.sync?.offline === true}
                project={app.project?.id}
                renderFile={renderPhoneFile}
                onSeen={markSeen}
                start={start}
                write={write}
              />
            ) : null}
          </ItemReview.Provider>
        </ItemEvidence.Provider>
      </ItemTypeScope>
    );
  }

  // The pieces the desk draws: the moves, the reader, the note forms, the branch and the draft's line.
  // An earlier round in front: in place of the moves, which round that is and the way back.
  const awayEl = away ? <AwayMoves away={away} dock={dock} onSee={() => setPick(null)} /> : null;
  const actsEl =
    awayEl && (actsMode === 'moves' || actsMode === 'pick') ? (
      awayEl
    ) : (
      <Acts
        acting={actingOn}
        onDrop={live && dropChoices.length ? openDrop : undefined}
        refuse={live ? refuse : undefined}
        ask={live ? careful.press : undefined}
        warning={careful.line}
        back={live ? (to: string) => backOf(live, item, to) : undefined}
        item={item}
        type={type}
        facts={facts}
        didIt={
          stand.key === 'sheet.stand.doneByYou'
            ? null
            : stand.key === 'sheet.stand.doneBy'
              ? stand.agent
              : undefined
        }
        look={look}
        plan={actsPlan}
        mode={actsMode}
        pick={picking}
        word={word}
        notesOpen={notes?.open ? notes.choice : null}
        onNotes={openNotes}
        note={leave}
        staying={stayingLine}
        notices={notices}
        unseen={barUnseen}
        barExtra={mergeNode}
        barNotes={reviewComments.length}
        required={barRequired}
        askingLine={askingLine}
        settle={careful.clear}
        reviewDraft={reviewDraft}
        gone={block?.draftGone}
        dock={dock}
      />
    );
  const readerEl = canRead ? (
    <DeskReader
      open={!!readAt?.open}
      onClose={closeReader}
      evidence={readable}
      at={readAt?.at ?? 0}
      onAt={(at) => setReading({ item: item.id, at, open: true })}
      decide={reviewDecide}
      onSeen={markSeen}
      start={start}
      write={write}
      note={readerNote}
    />
  ) : null;
  const notesSlot = (
    <div className="notes-slot">
      {noting ? (
        <NotesForm
          key="note"
          open={noting.open}
          // Kept while it is typed, until it goes: a failure's toast goes when they leave
          // the page, the words do not.
          draft={draftKeyOf(item.id, 'note')}
          agent={noteTo}
          why={null}
          button={noting.button}
          belowTop={noting.below}
          words={{
            title: t('notes.form.title'),
            aside: t('notes.form.for', { agent: who }),
            placeholder: t('notes.form.placeholder'),
            aria: t('notes.form.aria', { agent: who }),
            send: t('notes.form.send'),
          }}
          extra={
            pieces.length ? (
              <div className="nt-anchor" data-i>
                <div className="nt-apick-l">
                  <b>{t('notes.anchor.label')}</b>
                  <span>{t('notes.anchor.gloss', { n: round })}</span>
                </div>
                <AnchorPicker pieces={pieces} picked={anchor} onPick={setAnchor} />
              </div>
            ) : null
          }
          says={quiet !== null ? <span className="nt-quiet">{noteSays}</span> : noteSays}
          onSend={sendNote}
          onCancel={() => setNoting({ ...noting, open: false })}
          onGone={() => setNoting((n) => (n && !n.open ? null : n))}
        />
      ) : null}
      {notes ? (
        <NotesForm
          key={notes.choice.move.to}
          open={notes.open}
          item={item.id}
          agent={facts.agent}
          why={notes.choice.kind === 'sendback' ? null : word(notes.choice.move.to)}
          optional={
            notes.choice.kind === 'sendback' && reviewComments.length
              ? t('notes.review.optional')
              : undefined
          }
          lead={
            notes.choice.kind === 'sendback'
              ? reviewComments.length
                ? t('notes.back.lead', { count: reviewComments.length })
                : t('notes.back.leadNone')
              : undefined
          }
          sendLabel={
            notes.choice.kind === 'sendback'
              ? reviewComments.length
                ? t('notes.back.send', { count: reviewComments.length })
                : t('notes.back.sendPlain')
              : undefined
          }
          button={notes.button}
          belowTop={notes.below}
          draft={draftKeyOf(item.id, notes.choice.move.to)}
          onSend={send}
          onCancel={() => setNotes({ ...notes, open: false })}
          onGone={() => setNotes((n) => (n && !n.open ? null : n))}
        />
      ) : null}
    </div>
  );
  const branchProps = {
    strip,
    behind,
    drift,
    outside,
    same,
    item: item.id,
    overlaps,
    merge,
    waits: landsAfterText(item.landsAfter),
  };
  const draftEl = draft && !draft.published ? <DraftInstructions request={draft} /> : null;
  const marksOn = inRound ? handed.marks : NO_MARKS;
  // What the person must do leads when it is a question, a stuck item or one set aside; the thread
  // and the checklists stand under it.
  const leadsWithActs = actsMode === 'qa' || actsMode === 'stuck' || actsMode === 'aside';
  const dropEl = live ? (
    <DropDialog
      open={dropping}
      item={item}
      choices={dropChoices}
      branch={strip?.value || undefined}
      onClose={() => setDropping(false)}
      onDrop={drop}
      onSeeNew={seeNew}
    />
  ) : null;
  const grid = (
    <ItemDesk
      rootRef={root}
      head={
        <>
          <h1 className="headline" data-c>
            {item.title}
          </h1>
          {draft ? (
            <DraftLine
              request={draft}
              turn={item.turn}
              canConfigure={!!app.session.canConfigure && !app.phone}
              inBar={!!reviewDraft}
            />
          ) : null}
          {links ? <PartOfLine parent={links.parent} /> : null}
          <FromTurns turns={item.fromMessages} />
          <AskedAbout item={item.id} />
          <FromBandeja from={item.fromBandeja} />
          <div data-c>
            <Swap
              k={`${stand.key}:${stand.agent ?? ''}:${stand.round ?? ''}:${stand.time ?? ''}:${silentHere}`}
              as="p"
              className="standfirst"
              dy={4}
            >
              {standText}
            </Swap>
          </div>
          {route}
        </>
      }
      blocked={live ? <BlockedBand rows={waits} now={now} approving={approving} /> : null}
      decisionFirst={actsMode !== 'moves' && actsMode !== 'pick'}
      asked={(() => {
        const askedParts = new Set(live?.form.map(({ ref }) => ref));
        const isAsk = (key: string) =>
          key.startsWith('f:') && (!live || askedParts.has(key.slice(2)));
        const mine = sections.filter(({ key }) =>
          ['mine', 'answers', 'asked', 'answer'].includes(key),
        );
        const fields = sections.filter(({ key }) => isAsk(key));
        const shownFields = fields.slice(0, 2);
        const restFields = fields.slice(2);
        if (!mine.length && !fields.length) return null;
        return (
          <section className="iv2-asked" data-key="asked" aria-labelledby="iv2-asked-h">
            <header className="iv2-sec-head">
              <h2 id="iv2-asked-h">{t('iv2.asked')}</h2>
            </header>
            {mine.length ? (
              <div className="iv2-notes">
                {mine.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
              </div>
            ) : null}
            {shownFields.length ? (
              <div className="iv2-req">
                {shownFields.map(({ key, node }) => (
                  <Clamp key={key}>{node}</Clamp>
                ))}
              </div>
            ) : null}
            {/* The answer just given stands in its card above (bodySections): said once. */}
            <Decisions
              events={item.events}
              now={now}
              said={item.turn !== 'human' ? facts.answered?.asked?.question : undefined}
            />
            {restFields.length ? (
              <details className="iv2-fold iv2-rest">
                <summary>
                  <span>{t('iv2.f.moreRequest')}</span>
                </summary>
                <div className="iv2-fold-body">
                  {restFields.map(({ key, node }) => (
                    <div key={key}>{node}</div>
                  ))}
                </div>
              </details>
            ) : null}
          </section>
        );
      })()}
      delivery={(() => {
        const asked = new Set(live?.form.map(({ ref }) => ref));
        // The one reading of what was delivered, the phone's too.
        const { delivered } = personsFiles(type, item.evidence);
        const split = deliveredOf(readerRounds, delivered, item.turn, !!facts.question);
        const delivery = deliveryOf({
          item,
          type,
          current: split?.current,
          gaps: live ? evidenceGaps(live, item) : undefined,
        });
        const total = split ? split.all : distinctFiles(delivered);
        const lead = sections.find(({ key }) => key === 'say');
        // Closed, what the agent said as it handed in still leads what was delivered, as on the phone.
        const last = item.turn === 'none' && !lead ? readerRounds[0] : undefined;
        const work = sections.filter(
          ({ key }) => live && key.startsWith('f:') && !asked.has(key.slice(2)),
        );
        const earlierNodes = [...delivery.parts, ...delivery.earlierOnly].flatMap((part) =>
          part.before.length > 0
            ? [
                <EvidenceModule
                  key={`e:${part.key}`}
                  slot={slotData(undefined)}
                  entry={part.entry}
                  evidence={part.before}
                  canWrite={canWrite}
                  {...(noted ? { noted } : {})}
                  onRead={undefined}
                />,
              ]
            : [],
        );
        if (delivery.looseBefore.length)
          earlierNodes.push(
            <EvidenceList key="loose-before" evidence={delivery.looseBefore} canWrite={canWrite} />,
          );
        const [newest] = readerRounds;
        const { seen: front, prior, comparing } = inFront;
        const past = !comparing && front !== newest ? front : undefined;
        const tabs =
          readerRounds.length > 1 ? (
            <RoundsBar
              rounds={readerRounds}
              pick={pick}
              onPick={setPick}
              phone={false}
              back={!(away && (actsMode === 'moves' || actsMode === 'pick'))}
              now={app.now}
            />
          ) : null;
        // The comparison stands inside the delivery's own section: the line of the rounds is never
        // drawn anew, so the focus stays on it and what it says is heard.
        let compared: ReactNode;
        if (comparing && front && prior) {
          const current = front === newest;
          compared = (
            <>
              {/* What bears on approving stays where it can be approved. */}
              {current && mergeNode ? (
                <div className="iv2-merge bstrip drift merge" role="status">
                  {mergeNode}
                </div>
              ) : null}
              <CompareView older={prior} newer={front} current={current} onRead={onRead} headed />
              {current ? (
                <>
                  {proofSections.map(({ key, node }) => (
                    <div key={key}>{node}</div>
                  ))}
                  {item.responsive ? (
                    <ResponsiveCard item={item.id} responsive={item.responsive} />
                  ) : null}
                  {/* No card of a part is drawn here: the required ones still empty are said. */}
                  {live ? <EvidenceGaps gaps={evidenceGaps(live, item)} required /> : null}
                </>
              ) : null}
            </>
          );
        }
        // An earlier round, as the phone shows it: what was handed in then, its files and your note.
        if (past) {
          const all = deliveryOf({ item: { ...item, evidence: past.evidence }, type });
          // Only the parts that round brought something to.
          const then = { ...all, parts: all.parts.filter((part) => part.here.length > 0) };
          return (
            <DeliverySection
              id={item.id}
              tabs={tabs}
              delivery={then}
              marks={NO_MARKS}
              past={past.n}
              round={past.n}
              total={distinctFiles(past.evidence)}
              fresh={distinctFiles(past.evidence)}
              inRound={false}
              gaps={undefined}
              folded={[]}
              canWrite={canWrite}
              onRead={canRead ? (id?: number) => onRead(id ?? past.evidence[0]?.id) : undefined}
              noted={noted}
              lead={
                past.note ? (
                  <Note
                    k="say"
                    label={t('sheet.says', { agent: past.by })}
                    aside={agoText(past.at, now)}
                    text={past.note}
                  />
                ) : undefined
              }
              canAttach={false}
              others={0}
              loose={
                then.loose.length ? (
                  <EvidenceList evidence={then.loose} canWrite={canWrite} />
                ) : null
              }
              yours={null}
              earlier={null}
              extra={
                <>
                  {past.asked ? (
                    <div className="iv2-round-note">
                      <h3>{t('phone.r.asked', { n: past.asked.n })}</h3>
                      <Quote text={past.asked.text} />
                    </div>
                  ) : null}
                  {/* Said once: not again where the top of the page says it already. */}
                  {past.reason && !above.includes(past.reason.trim()) ? (
                    <div className="iv2-round-note">
                      <h3>{t('phone.r.yourNote')}</h3>
                      <Quote text={past.reason} />
                    </div>
                  ) : null}
                  {stepId ? (
                    <div className="bi-rounds">
                      <RoundNotesLine
                        notes={roundNotesOf(thread, stepId, past.n, reachedOf)}
                        at={{ step: stepId, round: past.n }}
                        live={false}
                        evidence={item.evidence}
                        now={now}
                      />
                    </div>
                  ) : null}
                </>
              }
            />
          );
        }
        return (
          <DeliverySection
            tabs={tabs}
            compared={compared}
            id={item.id}
            delivery={delivery}
            marks={split?.reviewing ? handed.marks : NO_MARKS}
            past={split && !split.reviewing ? split.n : undefined}
            // The round named is one that was handed in, never the one still under way.
            round={split ? split.n : readerRounds[0]?.n === round ? round : null}
            total={total}
            fresh={split ? split.fresh : total}
            inRound={!!split && split.others > 0}
            gaps={live ? evidenceGaps(live, item) : undefined}
            folded={[]}
            canWrite={canWrite}
            onRead={canRead ? onRead : undefined}
            noted={noted}
            lead={
              lead?.node ??
              (last?.note ? (
                <Note
                  k="say"
                  label={t('sheet.says', { agent: last.by })}
                  aside={agoText(last.at, now)}
                  text={last.note}
                />
              ) : undefined)
            }
            merge={mergeNode}
            canAttach={item.turn !== 'none'}
            others={split?.others ?? 0}
            inCard={item.responsive?.current === true}
            written={work.length > 0}
            holder={item.lease?.holder}
            loose={
              delivery.loose.length ? (
                <EvidenceList evidence={delivery.loose} canWrite={canWrite} />
              ) : null
            }
            yours={
              <EvidenceList
                evidence={delivery.yours}
                canWrite={canWrite}
                act={(file) => <RemoveFile id={item.id} file={file} />}
              />
            }
            earlier={earlierNodes.length ? earlierNodes : null}
            extra={
              <>
                {work.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
                {proofSections.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
                {item.responsive ? (
                  <ResponsiveCard item={item.id} responsive={item.responsive} />
                ) : null}
              </>
            }
          />
        );
      })()}
      decision={
        <section className="iv2-decision" data-key="decision" data-mode={actsMode}>
          {actsMode === 'moves' || actsMode === 'pick' ? (
            <header className="iv2-sec-head">
              <h2>{t('iv2.decision')}</h2>
            </header>
          ) : null}
          {/* A question to answer leads; the thread and the checklists stand under it. */}
          {leadsWithActs ? actsEl : null}
          {sections
            .filter(({ key }) => key === 'notes' || key === 'progress')
            .map(({ key, node }) => (
              <div key={key}>{node}</div>
            ))}
          {hand.length ? (
            <HandChecklist
              item={item}
              rows={hand}
              canWrite={canWrite}
              ask={lacked?.item === item.id ? lacked : undefined}
            />
          ) : null}
          {agentStep && !facts.question ? (
            <HandChecklist
              item={item}
              rows={agentHand}
              canWrite={false}
              canWaive={canWrite}
              forAgent
              notes={roundNotes.length ? { unanswered } : undefined}
            />
          ) : null}
          {leadsWithActs ? null : actsEl}
          {readerEl}
          {notesSlot}
          <RequestChangedLine changed={item.requestChanged} />
          {draftEl}
        </section>
      }
      folds={(() => {
        const out: Fold[] = [];
        const count = branchNoticeCount({
          behind,
          drift,
          same,
          merge: null,
          waits: landsAfterText(item.landsAfter),
          overlaps,
        });
        if (strip || behind)
          out.push({
            key: 'integration',
            title: t('iv2.f.integration'),
            summary: [strip?.value, count > 0 ? t('iv2.f.integrationNotices', { count }) : null]
              .filter(Boolean)
              .join(' · '),
            warn: count > 0,
            node: <BranchLine {...branchProps} merge={null} plain={false} />,
          });
        out.push({
          key: 'data',
          title: t('iv2.f.data'),
          summary: [facts.agent, typeWord(type, item.type), item.collection]
            .filter(Boolean)
            .join(' · '),
          node: <Details cells={cells} k={`${item.state}:${item.updatedAt}`} />,
        });
        const roundSecs = sections.filter(({ key }) => key.startsWith('r:'));
        if (roundSecs.length)
          out.push({
            key: 'rounds',
            title: t('iv2.f.rounds'),
            summary: round > 0 ? t('sheet.round', { n: round }) : undefined,
            // The on-screen guide lights the line of the rounds; with one hand-in of this step and rounds of
            // others, the closed fold that holds them.
            guide:
              readerRounds.length < 2 && journey.some(({ rounds }) => rounds.length > 1)
                ? 'compare'
                : undefined,
            node: (
              <>
                {roundSecs.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
              </>
            ),
          });
        const linkSecs = sections.filter(({ key }) => key === 'bi:links' || key === 'bi:parts');
        if (live && (linkSecs.length || waits.length))
          out.push({
            key: 'links',
            title: t('iv2.f.links'),
            summary: links
              ? [
                  ...links.parts,
                  ...links.blockers,
                  ...links.blocking,
                  ...links.related.flatMap((g) => g.items),
                ]
                  .map((x) => x.id)
                  .join(' · ')
              : undefined,
            node: (
              <>
                <WaitChecklist rows={waits} child={partsName} now={now} />
                {linkSecs.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
              </>
            ),
          });
        const structure = sections.find(({ key }) => key === 'structure');
        if (structure)
          out.push({ key: 'structure', title: t('detail.structure'), node: structure.node });
        // Whatever a section holds that no place above claimed stays here, so nothing is lost.
        const claimed = [
          'say',
          'mine',
          'answers',
          'asked',
          'answer',
          'notes',
          'progress',
          'evidence',
          'structure',
        ];
        const prefixes = ['f:', 'r:', 'bi:proof:'];
        const rest = sections.filter(
          ({ key }) =>
            !claimed.includes(key) &&
            !prefixes.some((p) => key.startsWith(p)) &&
            key !== 'bi:links' &&
            key !== 'bi:parts',
        );
        if (rest.length)
          out.push({
            key: 'rest',
            title: t('iv2.moreInfo'),
            node: (
              <>
                {rest.map(({ key, node }) => (
                  <div key={key}>{node}</div>
                ))}
              </>
            ),
          });
        if (rulesSection) out.push(rulesSection);
        out.push({
          key: 'history',
          title: t('iv2.f.history'),
          summary: t('iv2.f.historyCount', { count: lines.length }),
          node: (
            <History
              id={item.id}
              lines={lines}
              events={item.events}
              offline={app.sync?.offline === true}
            />
          ),
        });
        return out;
      })()}
    />
  );

  return (
    <ItemTypeScope type={type}>
      <ItemEvidence.Provider value={item.evidence}>
        <ItemReview.Provider value={review}>
          {/* The bar stands outside the grid: a sticky box in a grid cell cannot leave its cell, and
              this one stays at the top of the pane while the page scrolls under it. */}
          <div className="sheet-bar" data-c>
            <Swap k={`${item.state}:${item.turn}:${look}`} as="div" className="crumb" dy={3}>
              <NodeGlyph look={look} size={14} />
              <span className="id">{item.id}</span>
              <StepPill
                {...(yours
                  ? { tone: 'you' as const }
                  : item.turn === 'none'
                    ? { tone: 'none' as const }
                    : {})}
              >
                {stateShown}
              </StepPill>
              {yours ? <span className="turn">{t('sheet.yourTurn')}</span> : null}
              <span
                className="ttag"
                title={t('sheet.typeBoard', {
                  type: typeWord(type, item.type),
                  board: item.collection,
                })}
              >
                <TypeIcon name={type?.icon} size={13} />
                {t('sheet.typeBoard', {
                  type: typeWord(type, item.type),
                  board: item.collection,
                })}
              </span>
            </Swap>
            <div className="bar-r">
              {app.session.canConfigure && !app.phone && board ? (
                <a
                  className="ghost-btn cz"
                  href={studioHash({ kind: 'board', board: board.id })}
                  aria-label={t('bs.home.editBoard')}
                >
                  <Icon name="sliders" />
                  <span className="wl">{t('bs.home.editBoard')}</span>
                </a>
              ) : null}
              <GhostButton
                data-nav="-1"
                aria-label={t('sheet.prev')}
                disabled={!nav.prev}
                onClick={() => onNav(-1)}
              >
                ‹<span className="wl"> {t('sheet.prev')}</span>
              </GhostButton>
              <GhostButton
                data-nav="1"
                aria-label={t('sheet.next')}
                disabled={!nav.next}
                onClick={() => onNav(1)}
              >
                <span className="wl">{t('sheet.next')} </span>›
              </GhostButton>
              <i className="vr" />
              <GhostButton
                className="ampliar"
                onClick={onFull}
                aria-pressed={full}
                aria-label={t('sheet.expand')}
              >
                <Swap k={full ? 'r' : 'a'} className="swp" dy={3} outT={200} inT={300}>
                  <span className="wl">{full ? t('sheet.reduce') : t('sheet.expand')}</span>
                </Swap>
                <Icon name={full ? 'red' : 'amp'} />
              </GhostButton>
              <GhostButton className="closeb" onClick={onClose}>
                {app.phone ? t('sheet.back') : t('sheet.close')}
              </GhostButton>
            </div>
          </div>
          <ItemMarks.Provider value={marksOn}>{grid}</ItemMarks.Provider>
          {dropEl}
          {/* The decision, kept at the foot of the window while the person reads below it
              (D-fbb310): Acts draws it here once its own moves scrolled out of sight. Outside the
              grid, whose areas would bound where it sticks. */}
          <div className="d-decide" ref={setDock} />
        </ItemReview.Provider>
      </ItemEvidence.Provider>
    </ItemTypeScope>
  );
}
