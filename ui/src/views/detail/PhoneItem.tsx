import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type BoardDefinition, guardedBranch } from '../../../../src/core/board/model.ts';
import { pairRounds } from '../../../../src/core/pairing.ts';
import { waitsForPerson } from '../../../../src/core/waiting.ts';
import { evidenceFileUrl, ofAnOlderRead, refusalOf } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { Decisions } from '../../components/Decisions.tsx';
import { DiagramStory } from '../../components/evidence/DiagramView.tsx';
import { EvidenceGaps } from '../../components/evidence/EvidenceGaps.tsx';
import { EvidenceReader } from '../../components/evidence/EvidenceViewer.tsx';
import { freedWords, isFreed } from '../../components/evidence/Freed.tsx';
import { ItemEvidence, useRoundWords } from '../../components/evidence/item-evidence.ts';
import { Thumb } from '../../components/evidence/Pic.tsx';
import { pickableOn, type ReaderPick } from '../../components/evidence/reader-pick.ts';
import { MarksSeen } from '../../components/mark/MarksSeen.tsx';
import { StoredMark } from '../../components/mark/StoredMark.tsx';
import { NoteText } from '../../components/NoteText.tsx';
import { OptionTrade } from '../../components/OptionsModule.tsx';
import { RemoveFile } from '../../components/RemoveFile.tsx';
import { ViewBoundary } from '../../components/review/views/ViewBoundary.tsx';
import { ShortText } from '../../components/ShortText.tsx';
import { mayTryAgain, TryAgain } from '../../components/TryAgain.tsx';
import { Unheard } from '../../components/Unheard.tsx';
import { agoText } from '../../derive/when.ts';
import { blindPartsOf, diffOrigin } from '../../evidence.ts';
import { useFileUrl } from '../../evidence-files.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { TypeIcon } from '../../icons/TypeIcon.tsx';
import { AgentMark, Button, Icon, StepPill } from '../../kit/index.ts';
import { itemOpened } from '../../kit/pop/toast.tsx';
import { SEND_KEYS, sendsOnCtrlEnter } from '../../kit/send-keys.ts';
import type { Look } from '../../lanes/looks.ts';
import { assistantHereNow, handsToAgent, hearing } from '../../listening.ts';
import { OfflineBar } from '../../offline/OfflineBar.tsx';
import { type DecisionOption, parseOptions } from '../../options.ts';
import { BottomSheet } from '../../phone/BottomSheet.tsx';
import { useKeyboardInset } from '../../phone/CaptureSheet.tsx';
import { useSideWord, valueWord } from '../../preset-words.ts';
import { roundsOf } from '../../rounds.ts';
import { useMedia } from '../../shell/use-media.ts';
import { LANDSCAPE_PHONE } from '../../styles/phone-media.ts';
import type { Evidence, ItemView, TypeView } from '../../types.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { takesWork } from '../board/tray.ts';
import { Acts, type ActsMode } from './Acts.tsx';
import { Body, type Sec } from './Body.tsx';
import { evidenceGaps, type EvidenceGaps as Gaps } from './board-item.ts';
import { CardFiles } from './card-files.ts';
import type { Caution, PressHow } from './caution.ts';
import type { Facts } from './facts.ts';
import { resumedToastOf, toastOf } from './frame.ts';
import { type MoveChoice, type MovePlan, moveSaysOf, otherMoves } from './moves.ts';
import { AnchorPicker, countWords, Thread } from './NotesThread.tsx';
import {
  draftKeyOf,
  draftStore,
  dropDraft,
  keepDraft,
  pickDraftKeyOf,
  readDraft,
} from './note-draft.ts';
import type { ItemNote } from './notes.ts';
import { PhoneAttach } from './PhoneAttach.tsx';
import { PhoneDiffFiles } from './PhoneDiff.tsx';
import { type KeptPick, PickForm, type PickMade } from './PickForm.tsx';
import {
  compareFiles,
  deliveredOf,
  distinctFiles,
  fileMarks,
  type HandedField,
  handedFields,
  notesDock,
  type PhoneRound,
  partNames,
  phoneRounds,
  roundTagWord,
  splitEvidence,
} from './phone-review.ts';
import type { Pick } from './pick.ts';
import { takePick } from './pick-intent.ts';
import { progressAfter } from './progress-after.ts';
import { ResponsiveCard } from './ResponsiveCard.tsx';
import { ReviewNotices } from './ReviewNotices.tsx';
import type { ReviewNotice } from './review-notices.ts';
import { ApproveButton, ASK_MS, BarStatus, useHeldKey } from './v2/DecisionBar.tsx';
import { earlierWords, roundWords, YourFiles } from './v2/Delivery.tsx';
import { deliveryOf, personsFiles } from './v2/parts.ts';
import { awayFrom, type RoundPick } from './v2/Rounds.tsx';
import { WaitingOnBar } from './WaitingOnBar.tsx';

// Reviewing an item on the phone (mobile mock 2, 2b): what was delivered first (the round's note,
// its evidence, what you asked the round before), the rounds of the step as one segment (Ronda N ·
// … · Comparar), the rest folded under Detalles and Lo pedido, and Aprobar and Devolver docked at
// the bottom at 48 px. Devolver… opens a sheet from below with the note focused; it leaves the way
// it came. An item that is not on your turn takes no decision here: the stuck one keeps Retomar and
// Reasignar, one an agent set aside keeps Retomar. Discarding, saying it waits on someone else and
// its links stand quiet at the page's end.

// The notices that stand in the dock, with Aprobar; the rest stand in the page above it.
const inDock = (n: ReviewNotice) => n.key === 'advice' || n.key === 'altered';

// A part of the item an agent filled in, by the board's part id.
// `short`: a one-line field, which the details hold as a cell of theirs.
export type WorkedSec = Sec & { ref: string; short?: true };

type PhoneItemProps = {
  // The page itself, for what moves on it (item-motion.ts).
  rootRef?: Ref<HTMLDivElement> | undefined;
  item: ItemView;
  type: TypeView | undefined;
  // On a Studio board: its definition and the step the item is on (or, closed, none).
  board?: { def: BoardDefinition; step: string | null } | undefined;
  look: Look;
  // The round in front (useRoundPick), the page's to hold.
  inFront: RoundPick | null;
  onInFront: (pick: RoundPick | null) => void;
  facts: Facts;
  plan: MovePlan;
  mode: ActsMode;
  word: (state: string) => string;
  stand: ReactNode;
  // The route, the hand and wait checklists: drawn by the sheet, placed here.
  route: ReactNode;
  checks: ReactNode;
  // The conversation or the note it came from, under its title as on the desk.
  from?: ReactNode;
  // The rounds of every step and the history, the desk's folds of the same names.
  more?: readonly { key: string; title: string; summary?: string; node: ReactNode }[] | undefined;
  // The branch and what Otea says of it: folded with the diff and the test output behind
  // «Detalles técnicos» under the delivery, and how many notices wait in it.
  technical?: ReactNode;
  technicalNotices?: number;
  // What the person should know before Aprobar, said in the page just above the dock, never folded.
  notices?: readonly ReviewNotice[] | undefined;
  details: ReactNode;
  detailsSummary: string;
  // On a board, the fields the agents filled in (findings, options, sources), drawn as the desk
  // draws them; the ones the round under review hands in are shown with that round instead.
  worked?: readonly WorkedSec[] | undefined;
  request: ReactNode;
  requestSummary: string;
  // What holds it back, what it holds back, implements or relates to, in any board.
  links?: ReactNode | undefined;
  linksSummary?: string | undefined;
  // The redesigned page (harness only): what holds it back stands under the route, before anything
  // else is read, and what was asked comes before what was delivered, folded to its first words.
  blocked?: ReactNode;
  // Opens the review on a file of the item; with none said, on the first of the files it shows.
  onRead: (id?: number) => void;
  // The line of the board a Pedido drafts, under the title (this page publishes no draft).
  draft?: ReactNode;
  // What the decision bar counts, read once by the sheet for the desk's bar and this dock (one number
  // for each fact): the files not opened, the required parts missing, the notes left that go with no
  // send-back, what its status says while Aprobar asks, and a round that only merges main in; and
  // whether the draft it asked for is gone.
  bar?:
    | {
        gone?: boolean | undefined;
        unseen: { n: number; total: number; unshown?: number } | undefined;
        required: number;
        notes: number;
        asking: string | undefined;
        extra: ReactNode;
      }
    | undefined;
  // On a board: one «Descartar…» opens the motives dialog, drawn by the sheet.
  onDrop?: (() => void) | undefined;
  refuse?: ((choice: MoveChoice) => string | null) | undefined;
  // The sheet's one question of Aprobar, shared with the review: a press there is this dock's.
  careful: Caution;
  back?: ((state: string) => { agent: string | null; round: number }) | undefined;
  onClose: () => void;
  notes?: PhoneNotes | undefined;
  // Reviewing an item that carries options (mode 'pick'): the options and the ways on, named for
  // the pick, picked in a sheet from below; `plan` then holds the rest (the send-backs, the closes).
  pick?: { pick: Pick; ways: MoveChoice[] } | undefined;
};

// The person's notes on the phone (the notes mock, part 4): while the agent works, the round's
// thread and «Dejar una nota» docked, its sheet with the pieces as a strip; when reviewing, each
// round's notes folded under what was delivered.
export type PhoneNotes = {
  // While you review the step: the comments left on its files go with a send-back, or stay notes if
  // you approve.
  review?: {
    // Whether the review holds comments: a send-back then needs no words of its own (P4-7).
    commented: boolean;
    // How many comments the review holds: the send-back says it takes them along.
    count: number;
  };
  // The notes of a round of the step under review (or being done), by its number, and that step.
  of: (round: number) => ItemNote[];
  step?: string;
  // How many notes are on each piece of evidence, by its id.
  noted: ReadonlyMap<number, number>;
  // While the agent does the step and you may write: the round's notes, who they go to, the round,
  // the pieces a note can be on, and the words after the note.
  leave?: {
    round: number;
    to: string | null;
    step: string;
    pieces: Evidence[];
    says: string;
    warn: boolean;
    send: (text: string, anchor: number | null) => void;
    // A note on a line or a diagram node of a piece, picked in the reader.
    sendOn: (text: string, anchor: { evidence: number } & ReaderPick) => Promise<boolean>;
  };
};

function Fold({
  label,
  summary,
  open,
  onToggle,
  children,
  links,
}: {
  // The items its summary names, for a link just added to show there while the fold is closed.
  links?: string | undefined;
  label: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className={open ? 'p-fold-sec open' : 'p-fold-sec'} data-c>
      <button type="button" className="p-more" aria-expanded={open} onClick={onToggle}>
        <span className="l">{label}</span>
        <span className="s" data-link={open ? undefined : links}>
          {/* Open, its first words would stand twice. */}
          {open ? null : summary}
        </span>
        <Icon name="chevron" />
      </button>
      {open ? <div className="p-fold-body">{children}</div> : null}
    </div>
  );
}

// A fold of the page's foot that keeps its own state.
function MoreFold({ title, summary, node }: { title: string; summary?: string; node: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Fold label={title} summary={summary ?? ''} open={open} onToggle={() => setOpen((v) => !v)}>
      {node}
    </Fold>
  );
}

function Lab({ children, x }: { children: ReactNode; x?: ReactNode }) {
  return (
    <div className="p-lab">
      <span>{children}</span>
      {x ? <span className="x">{x}</span> : null}
    </div>
  );
}

function Pin({ count }: { count: number | undefined }) {
  return count ? <span className="pin">{t('notes.count', { count })}</span> : null;
}

type Mark = 'new' | 'changed' | 'same';

const MARK_WORD: Record<Mark, () => string> = {
  new: () => t('phone.r.new'),
  changed: () => t('phone.r.changedFile'),
  same: () => t('phone.r.same'),
};

// The round's files: images as thumbnails, the rest as rows with their kind, each marked against
// the round before. A tap opens it in the review, from where the others are a step away; nothing
// opens as a raw file.
function Files({
  evidence,
  noted,
  marks,
  parts,
  onRead,
  inCard = false,
  order: cardsIn = [],
  past,
}: {
  // The round's number, where it is not the one waiting for the person.
  past?: number | undefined;
  // The board's parts in the order their cards stand (the desk's); files of no part go after.
  order?: readonly (string | undefined)[];
  evidence: readonly Evidence[];
  // The board part each file went to, by module id; a file without one reads by its kind.
  parts?: ReadonlyMap<string, string> | undefined;
  noted?: ReadonlyMap<number, number> | undefined;
  marks?: ReadonlyMap<number, Mark> | undefined;
  // Opens the review on a file.
  onRead: (id: number) => void;
  // This round's files are the Responsive card's (it is the newest round, and the card is current).
  inCard?: boolean;
}) {
  const roleWord = useSideWord();
  const fileUrl = useFileUrl();
  const everything = useContext(ItemEvidence);
  const roundWord = useRoundWords(everything);
  // A file's side, said only where its name does not say it already («antes.png · antes»).
  const plainly = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const side = (e: Evidence): string => {
    const word = roleWord(e);
    return word && !plainly(e.filename).includes(plainly(word)) ? word : '';
  };
  const { images, files } = splitEvidence(evidence);
  const order = [...images, ...files];
  const mark = (e: Evidence) => {
    const m = marks?.get(e.id);
    return m ? <span className={`mk ${m}`}>{MARK_WORD[m]()}</span> : null;
  };
  // One card for each part of the delivery (the desk's cards, `Delivery.tsx`): a title, how many files
  // and what changed in them, then the pictures and the files as they have always been drawn here.
  const cards: { key: string; title: string; images: Evidence[]; files: Evidence[] }[] = [];
  for (const e of order) {
    const key = e.module ?? `kind:${e.kind}`;
    let card = cards.find((c) => c.key === key);
    if (!card) {
      const title =
        (e.module === null ? undefined : parts?.get(e.module)) ?? t(`evidence.kind.${e.kind}`);
      card = { key, title, images: [], files: [] };
      cards.push(card);
    }
    (images.includes(e) ? card.images : card.files).push(e);
  }
  // A plain text file (kind `log`) is a log to read only when it is one: of text files, «text».
  for (const card of cards) {
    const all = [...card.images, ...card.files];
    const text = all.every((e) => e.kind === 'log' && /\.txt$/i.test(e.filename));
    if (text && all.every((e) => e.module === null || !parts?.has(e.module)))
      card.title = t('evidence.kind.text');
  }
  const rank = (key: string) => {
    const at = cardsIn.indexOf(key);
    return at < 0 ? cardsIn.length : at;
  };
  cards.sort((a, b) => rank(a.key) - rank(b.key));
  // Another file of the item carries the same name: the round tells them apart.
  const which = (e: Evidence): string =>
    (everything.some((o) => o.id !== e.id && o.filename === e.filename) && roundWord(e)) || '';
  // A file's row stands in its part's card: it adds only its side and where a diff came from, never
  // the card's own title again.
  const fileRow = (e: Evidence) => {
    const origin = diffOrigin(e, files);
    const adds = [
      which(e),
      side(e),
      origin ? t(origin === 'branch' ? 'evidence.branchDiff' : 'evidence.agentFile') : '',
    ].filter(Boolean);
    return (
      <Fragment key={e.id}>
        <button type="button" className="p-file" data-ev-ids={e.id} onClick={() => onRead(e.id)}>
          <span className="fn">{e.filename}</span>
          {adds.length ? <span className="kd">{adds.join(' · ')}</span> : null}
          {isFreed(e) ? <span className="ev-freed-said">{freedWords(e)}</span> : null}
          {mark(e)}
          <Pin count={noted?.get(e.id)} />
        </button>
        {e.kind === 'diagram' && !isFreed(e) ? <DiagramStory evidence={e} /> : null}
      </Fragment>
    );
  };
  const cardMark = (list: readonly Evidence[]): Mark | null => {
    const own = list.map((e) => marks?.get(e.id));
    if (own.includes('changed')) return 'changed';
    if (own.includes('new')) return 'new';
    return null;
  };
  return (
    <>
      {cards.map((card) => {
        const all = [...card.images, ...card.files];
        const changed = all.length > 1 ? cardMark(all) : null;
        // The desk's icon for each kind of part.
        const icon = card.images.length
          ? 'image'
          : card.files.some((e) => e.kind === 'diff')
            ? 'code'
            : card.files.some((e) => e.kind === 'log')
              ? 'terminal'
              : 'doc';
        return (
          <section
            key={card.key}
            className="iv2-part p-card"
            data-module={card.key}
            data-ev-ids={all.map(({ id }) => id).join(' ')}
            aria-labelledby={`p-card-${card.key}`}
          >
            <header className="iv2-part-head">
              <span className="iv2-part-ic" aria-hidden="true">
                <TypeIcon name={icon} size={15} />
              </span>
              <h3 id={`p-card-${card.key}`}>{card.title}</h3>
              <span className="iv2-count mono">{all.length}</span>
              {changed ? (
                <span className={`iv2-mark ${changed}`}>
                  {t(changed === 'new' ? 'iv2.markNew' : 'iv2.markChanged')}
                </span>
              ) : null}
            </header>
            <div className="iv2-part-body">
              {card.images.length ? (
                <div className="p-ev">
                  {card.images.map((e) => (
                    <div key={e.id} className="p-shot-cell">
                      <button
                        type="button"
                        className="p-shot"
                        data-ev-ids={e.id}
                        aria-label={t('phone.r.read', { file: e.filename })}
                        onClick={() => onRead(e.id)}
                      >
                        {isFreed(e) ? (
                          <span className="ev-freed-thumb">{freedWords(e)}</span>
                        ) : (
                          <Thumb src={fileUrl(e)} name={e.filename} />
                        )}
                        <span className="cap">
                          <span className="nm">
                            {e.filename}
                            {side(e) ? ` · ${side(e)}` : ''}
                            {which(e) ? ` · ${which(e)}` : ''}
                          </span>
                          {mark(e)}
                        </span>
                        <Pin count={noted?.get(e.id)} />
                      </button>
                      <StoredMark evidence={e} />
                      <MarksSeen evidence={e} />
                    </div>
                  ))}
                </div>
              ) : null}
              {card.files.some((e) => e.kind !== 'diff') ? (
                <div className="p-files">
                  {card.files.filter((e) => e.kind !== 'diff').map(fileRow)}
                </div>
              ) : null}
              {/* A diff is its own card body: the files it changed, one tap to the reader. Its file's
                  row stands only while the diff cannot be read into that summary. */}
              {card.files
                .filter((e) => e.kind === 'diff')
                .map((e) =>
                  // A freed diff is not read: its row says when it was freed.
                  isFreed(e) ? (
                    <div key={`diff-${e.id}`} className="p-files">
                      {fileRow(e)}
                    </div>
                  ) : (
                    <ViewBoundary key={`diff-${e.id}`} after={[e]}>
                      <PhoneDiffFiles
                        evidence={e}
                        extra={
                          <>
                            {which(e) ? <span className="p-diff-round">{which(e)}</span> : null}
                            {mark(e)}
                          </>
                        }
                        fallback={<div className="p-files">{fileRow(e)}</div>}
                        onOpen={() => onRead(e.id)}
                      />
                    </ViewBoundary>
                  ),
                )}
            </div>
          </section>
        );
      })}
      {images.length + files.length === 0 ? (
        <p className="p-none">
          {inCard
            ? t('sheet.evidence.inCard')
            : past === undefined
              ? t('phone.r.noEvidence')
              : t('iv2.round.empty', { n: past })}
        </p>
      ) : null}
    </>
  );
}

export function Quote({ text }: { text: string }) {
  return (
    <div className="p-asked">
      <q>{text}</q>
    </div>
  );
}

// What a step handed off that is not a file, by name: a long field drawn as Markdown (its headings,
// lists and tables), a short one as it is (IDEA2-2: a brief read raw, «## Problema» and pipes).
export function HandedList({
  fields,
  agent,
}: {
  fields: readonly HandedField[];
  // Who handed them off: the one who recommends an option.
  agent?: string | undefined;
}) {
  return (
    <dl className="p-handed">
      {fields.map((f) => (
        <div key={f.ref} className={f.long ? 'long' : undefined} data-key={`f:${f.ref}`}>
          <dt>{f.name}</dt>
          {f.options && parseOptions(f.value).length > 0 ? (
            <dd>
              <PhoneOptions options={parseOptions(f.value)} agent={agent} />
            </dd>
          ) : f.long ? (
            <dd>
              <ShortText markdown leadClass="p-text" text={f.value} />
            </dd>
          ) : (
            <dd>{f.value}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

// Options a step handed off, as the desk reads them: each one's letter and name, the one the agent
// recommends, its summary, then what it gains (+) and costs (−). As Markdown its pros and cons were
// the same «•» bullets (P7-R2-5).
function PhoneOptions({
  options,
  agent,
}: {
  options: readonly DecisionOption[];
  agent?: string | undefined;
}) {
  return (
    <ol className="op-list">
      {options.map((option) => (
        <li
          key={option.letter}
          className="op-option"
          data-recommended={option.recommended || undefined}
        >
          <span className="op-letter" aria-hidden="true">
            {option.letter}
          </span>
          <div className="op-body">
            <div className="op-name">
              <b>{option.name}</b>
              {option.recommended ? (
                <span className="op-tag">
                  {agent ? <AgentMark name={agent} decorative /> : null}
                  {t('options.recommends')}
                </span>
              ) : null}
            </div>
            {option.summary ? <p className="op-summary">{option.summary}</p> : null}
            <OptionTrade option={option} />
          </div>
        </li>
      ))}
    </ol>
  );
}

// A round's notes, folded under what was delivered: open the first time.
function RoundThread({
  notes,
  evidence,
  now,
  at,
}: {
  notes: readonly ItemNote[];
  evidence: readonly Evidence[];
  now: number;
  at?: { step: string; round: number } | undefined;
}) {
  const [open, setOpen] = useState(true);
  if (notes.length === 0) return null;
  const words = countWords(notes, at);
  return (
    <Fold
      label={t('notes.phone.round')}
      summary={`${words.count}, ${words.state}`}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <Thread notes={notes} evidence={evidence} now={now} agent={null} at={at} />
    </Fold>
  );
}

function RoundView({
  r,
  prior,
  newest,
  split,
  all,
  waits,
  order,
  now,
  notes,
  parts,
  onRead,
  handed,
  blind,
  gaps,
}: {
  r: PhoneRound;
  // What the step asks of its evidence that is not attached, on the newest round only.
  gaps?: Gaps | undefined;
  // The compare parts judged blind, by module id: their files are never marked (P5-R2-2).
  blind: ReadonlySet<string>;
  // The fields the step handed off (Commit en main), on the newest round only: their values today.
  handed?: readonly HandedField[] | undefined;
  parts?: ReadonlyMap<string, string> | undefined;
  onRead: (id?: number) => void;
  // The round before it, to mark its files against.
  prior: PhoneRound | undefined;
  newest: boolean;
  now: number;
  notes?: PhoneNotes | undefined;
  // The newest round apart from the rest, the desk's reading (deliveredOf), and every file there is.
  split: ReturnType<typeof deliveredOf>;
  all: readonly Evidence[];
  // The newest round waits for the person's verdict: only then it is «this» round and marked.
  waits: boolean;
  // The board's parts in the order their cards stand, the desk's.
  order: readonly (string | undefined)[];
}) {
  // What a person judges leads: a text the step handed in (a draft, the options, the findings) is
  // read here, right under the delivery note; only the plain values (the branch, a commit) wait
  // in «Rama e integración», with the page's other folds.
  const lead = handed?.filter((f) => f.long) ?? [];
  // Every part of the round is a card (the desk's cards): the pictures, the diff, the logs, the other
  // files. Nothing of what was delivered is folded away; only the branch and the fields are.
  // The newest round where it is not split from the rest shows every file.
  const evidence = newest && !split ? all : r.evidence;
  const count = distinctFiles(evidence);
  // The round named, where it is not the one waiting for the person.
  const past = newest && waits ? undefined : r.n;
  // Every file that is not the newest round's, one tap away, as the desk's fold holds them.
  const rest = newest && split?.others ? all.filter(({ id }) => !split.current.has(id)) : [];
  // The card's files are of the newest round, while the card is current: an older round did not have them.
  const inCard = useContext(CardFiles) && newest;
  const summary =
    inCard && count === 0
      ? t('sheet.files.inCard')
      : newest && split
        ? split.others > 0
          ? roundWords(split.fresh, split.all, past)
          : t('sheet.files', { count: split.all })
        : t('sheet.files', { count });
  return (
    <>
      <section className="p-part" data-c>
        {/* «New» is said of a round that waits for you: a closed item's last round is no news. */}
        <Lab
          x={
            newest && r.n > 1 && r.tag === 'yours'
              ? t('phone.r.newIn', { n: r.n })
              : t('toca.round', { n: r.n })
          }
        >
          {t('iv2.delivery')}
        </Lab>
        {r.note ? (
          <ShortText markdown leadClass="p-text" text={r.note} />
        ) : handed?.length ? null : (
          <p className="p-text none">{t('phone.r.noNote')}</p>
        )}
        <div className="p-by">
          <AgentMark name={r.by} decorative />
          {r.by} · {agoText(r.at, now)}
        </div>
      </section>
      {lead.length > 0 ? (
        <section className="p-part p-lead" data-c>
          <HandedList fields={lead} agent={r.by} />
        </section>
      ) : null}
      {notes ? (
        <RoundThread
          key={r.n}
          notes={notes.of(r.n)}
          evidence={r.evidence}
          now={now}
          at={notes.step ? { step: notes.step, round: r.n } : undefined}
        />
      ) : null}
      <section className="p-part" data-c>
        <Lab x={summary || '—'}>{t('sheet.evidence')}</Lab>
        {/* The desk's button, in its words: a tap on a file opens the reader too, but nothing says so. */}
        {newest && waits && evidence.length > 0 ? (
          <Button variant="quiet" className="p-review" onClick={() => onRead()}>
            {t('iv2.review')}
          </Button>
        ) : null}
        <Files
          evidence={evidence}
          noted={notes?.noted}
          marks={
            newest && waits && prior ? fileMarks(prior.evidence, r.evidence, blind) : undefined
          }
          order={order}
          parts={parts}
          onRead={onRead}
          inCard={inCard}
          past={past}
        />
        {gaps ? <EvidenceGaps gaps={gaps} required folded={[]} /> : null}
        {split && rest.length ? (
          <details className="iv2-fold iv2-earlier ev-earlier">
            <summary>
              <span>{earlierWords(split.others, past)}</span>
            </summary>
            <div className="iv2-fold-body">
              <Files
                evidence={rest}
                noted={notes?.noted}
                order={order}
                parts={parts}
                onRead={onRead}
              />
            </div>
          </details>
        ) : null}
      </section>
      {r.reason ? (
        <section className="p-part" data-c>
          <Lab>{t('phone.r.yourNote')}</Lab>
          <Quote text={r.reason} />
        </section>
      ) : null}
    </>
  );
}

// Comparar, on the phone: one column, the two rounds' notes in order and the files marked by what
// changed; never two side by side.
// The pictures of two rounds side by side, the older on the left, each under its round (P5-5).
// A tap on a picture opens it in the review, the others a step away (P5-R3-17).
export function ComparePictures({
  older,
  newer,
  onRead,
}: {
  older: PhoneRound;
  newer: PhoneRound;
  onRead: (id: number) => void;
}) {
  const images = (files: readonly Evidence[]) => files.filter((e) => e.kind === 'image');
  const pairs = pairRounds(images(older.evidence), images(newer.evidence));
  if (pairs.length === 0) return null;
  const side = (e: Evidence | undefined, n: number) => (
    <figure>
      {e && isFreed(e) ? (
        <span className="none">{freedWords(e)}</span>
      ) : e ? (
        <button
          type="button"
          className="p-cmp-open"
          aria-label={`${t('phone.r.read', { file: e.filename })} · ${t('bi.rounds.round', { n })}`}
          onClick={() => onRead(e.id)}
        >
          <Thumb src={evidenceFileUrl(e.id)} name={e.filename} alt={e.filename} />
        </button>
      ) : (
        <span className="none">{t('phone.r.noPicture')}</span>
      )}
      <figcaption>
        {t('bi.rounds.round', { n })}
        {e ? ` · ${e.filename}` : ''}
      </figcaption>
    </figure>
  );
  return (
    <section className="p-part" data-c>
      <Lab x={`${older.n} → ${newer.n}`}>{t('phone.r.pictures')}</Lab>
      {pairs.map((p) => (
        <div key={`${p.before?.id ?? '-'}:${p.after?.id ?? '-'}`} className="p-cmp-pics">
          {side(p.before, older.n)}
          {side(p.after, newer.n)}
        </div>
      ))}
    </section>
  );
}

export function CompareView({
  older,
  newer,
  onRead,
  headed = false,
}: {
  older: PhoneRound;
  newer: PhoneRound;
  onRead: (id: number) => void;
  // The page already says «What was delivered» over it (the computer's).
  headed?: boolean;
}) {
  const changes = compareFiles(older.evidence, newer.evidence);
  // The comparison ends at the newest round: its files are the card's while the card is current.
  const cardFiles = useContext(CardFiles);
  const note = (r: PhoneRound) =>
    r.note ? (
      <NoteText className="p-text" text={r.note} />
    ) : (
      <p className="p-text none">{t('phone.r.noNote')}</p>
    );
  return (
    <>
      <section className="p-part" data-c>
        <Lab x={t('phone.r.changed', { a: older.n, b: newer.n })}>
          {headed ? t('phone.r.said') : t('iv2.delivery')}
        </Lab>
        <div className="p-cmp was">
          <span className="k">{t('bi.rounds.round', { n: older.n })}</span>
          {note(older)}
          {older.reason ? <Quote text={older.reason} /> : null}
        </div>
        <div className="p-cmp">
          <span className="k">{t('bi.rounds.round', { n: newer.n })}</span>
          {note(newer)}
        </div>
      </section>
      <ComparePictures older={older} newer={newer} onRead={onRead} />
      <section className="p-part" data-c>
        <Lab x={t('phone.r.changed', { a: older.n, b: newer.n })}>{t('sheet.evidence')}</Lab>
        {changes.length ? (
          <div className="p-files">
            {changes.map((c) => (
              <div key={`${c.change}:${c.name}`} className={`p-file ${c.change}`}>
                <span className="fn">{c.name}</span>
                <span className="ch">
                  {c.change === 'new'
                    ? `+ ${t('phone.r.new')}`
                    : c.change === 'gone'
                      ? `− ${t('phone.r.gone')}`
                      : c.change === 'changed'
                        ? `~ ${t('phone.r.changedFile')}`
                        : t('phone.r.same')}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="p-none">{t(cardFiles ? 'sheet.evidence.inCard' : 'phone.r.noEvidence')}</p>
        )}
      </section>
    </>
  );
}

// `on`: the hand-in on screen at the press, which goes with the words however long they take.
type Asking = { choice: MoveChoice; open: boolean; on: string | undefined };

export function PhoneItem(p: PhoneItemProps) {
  const app = useApp();
  const { item, plan, facts, word } = p;
  const now = app.now;
  // The toast of a move made on another item goes as this one opens (P7-R2-1).
  useEffect(() => itemOpened(item.id), [item.id]);
  // The dock's height, for a toast to sit just above it (phone.css): over the dock it hid Aprobar
  // (P7-R2-1), under the top it hid the item's head (P7-R2-8).
  const dockEl = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const dock = dockEl.current;
    const root = document.documentElement;
    if (!dock || typeof ResizeObserver === 'undefined') return;
    const measure = () => root.style.setProperty('--p-dock-h', `${dock.offsetHeight}px`);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(dock);
    return () => {
      seen.disconnect();
      root.style.removeProperty('--p-dock-h');
    };
  });

  // ---- the rounds of the step under review, as rounds.ts reads them (the engine's numbers) ----
  const rounds = useMemo(() => {
    const board = p.board
      ? { def: p.board.def, ...(p.board.step ? { step: p.board.step } : {}) }
      : undefined;
    const read = roundsOf(item.events, item.evidence, p.type?.states ?? [], board);
    return phoneRounds(read, item.turn === 'human');
  }, [item.events, item.evidence, item.turn, p.type, p.board]);
  const parts = useMemo(() => (p.type ? partNames(p.type.layout) : undefined), [p.type]);
  const blind = useMemo(() => blindPartsOf(p.type), [p.type]);
  const handed = useMemo(
    () =>
      p.board
        ? handedFields(p.board.def, p.board.step ?? rounds[0]?.step ?? null, item.fields).map(
            (f) => ({
              ...f,
              value: valueWord(p.type, f.ref, f.value),
            }),
          )
        : [],
    [p.board, p.type, item.fields, rounds],
  );
  const gaps = useMemo(
    () => (p.board ? evidenceGaps(p.board.def, item) : undefined),
    [p.board, item],
  );
  // What the round under review hands in is drawn with the round; the rest is shown here.
  const worked = (p.worked ?? []).filter(({ ref }) => !handed.some((h) => h.ref === ref));
  // The branch the board guards and its repository belong to «Rama e integración», not on the page.
  const guarded = p.board ? guardedBranch(p.board.def) : undefined;
  const ofBranch = ({ ref }: WorkedSec) => ref === guarded?.id || ref === guarded?.guard.repo;
  const work = worked.filter((sec) => !ofBranch(sec) && !sec.short);
  const branchWork = worked.filter(ofBranch);
  const plain = handed.filter((f) => !f.long);
  const { inFront: pick, onInFront: setPick } = p;
  const shown = pick === 'compare' ? null : (rounds.find((r) => r.n === pick) ?? rounds[0] ?? null);
  const newest = rounds[0];
  const before = rounds[1];
  const away = awayFrom(rounds, pick, item.turn);
  // The one reading of what was delivered, the desk's too: where the newest round stands apart from
  // the rest, and the order of the parts' cards.
  const { yours: mine, delivered } = personsFiles(p.type, item.evidence);
  const split = deliveredOf(rounds, delivered, item.turn, !!p.facts.question);
  const waits = item.turn === 'human' && !p.facts.question;
  const branchNotices = p.technicalNotices ?? 0;
  const cardOrder = deliveryOf({ item, type: p.type }).parts.map(({ entry }) => entry.id);

  const [details, setDetails] = useState(false);
  // What was asked stands open when there is no round yet or the round before was answered with a
  // request of the person's: that is what the delivery is read against.
  const [request, setRequest] = useState(rounds.length === 0 || !!rounds[0]?.asked);
  const [linked, setLinked] = useState(false);

  // ---- the moves: Aprobar and Devolver docked; a note asked for in a sheet from below ----
  const dock = (p.mode === 'moves' || p.mode === 'pick') && app.session.canWrite;
  const sendback = plan.quiet.find((c) => c.kind === 'sendback' && !c.blocked);
  const primary = plan.primary && !plan.primary.blocked ? plan.primary : null;
  const picking = p.mode === 'pick' ? p.pick : undefined;
  // The other ways on, under Aprobar and Devolver as on the desk: a move to another step, such as
  // «Mover a Hecho». A Decisión at Diseñar could not be closed from the phone (P7-R2-3). Discarding
  // is not here: it stands quiet at the page's end. Triage offers the same (otherMoves).
  const moreMoves = dock ? otherMoves(plan) : [];
  // Whether what is handed to an agent here is heard (P7-R2-9): said beside the move that does it.
  // Nothing of listening where the next step is Otea's or the person's (an approved item Otea could not
  // add to the project, or is retrying): no agent is next there.
  const heard =
    item.landingBy !== undefined && item.landingBy.by !== 'agent'
      ? null
      : hearing(app.agents, app.all, now, item.collection, assistantHereNow(app), item);
  // Approving where Otea lands what is approved hands the item to Otea, not to an agent: nobody has to be
  // listening, so «no agent is connected» is not said beside it (as on the desk, Acts.tsx).
  const oteaNext = (c: { move: { turn: string } }) => {
    const choice = c as MoveChoice;
    const lands = (choice.kind === 'approve' ? p.back?.(choice.move.to) : undefined) as
      | { byOtea?: boolean; lands?: string; unchanged?: boolean }
      | undefined;
    return lands?.byOtea === true && lands.lands !== undefined && lands.unchanged !== true;
  };
  const [pickOpen, setPickOpen] = useState(false);
  // The hand-in the pick's sheet was opened on, held until it is left: the sheet covers the page,
  // so nothing that comes in under it was seen.
  const [pickHeld, setPickHeld] = useState<{ on: string | undefined } | null>(null);
  const pickWords = useRef<KeptPick | null>(null);
  const pickBtn = useRef<HTMLButtonElement>(null);
  // Opened from Triage to pick: the sheet opens as soon as the pick is known.
  useEffect(() => {
    if (!picking || !takePick(item.id)) return;
    setPickHeld({ on: item.handIn });
    setPickOpen(true);
  }, [picking, item.id, item.handIn]);
  const leave = notesDock(p.mode, app.session.canWrite) ? p.notes?.leave : undefined;
  // The dock keeps Aprobar when something holds it back: off, with the reason.
  const held = dock && !primary && plan.primary?.blocked ? plan.primary : null;
  const docked = (dock && (primary || sendback || picking || held)) || !!leave;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refusal, setRefused] = useState('');
  // Said of the item as it was when the press was refused here: once it changes, no longer.
  const [refusedAt, setRefusedAt] = useState<string>();
  if (refusedAt !== undefined && refusedAt !== item.updatedAt) {
    setRefusedAt(undefined);
    setRefused('');
  }
  // Refused for what the box was begun on: it offers the way to what is new.
  const [old, setOld] = useState(false);
  // Aprobar with a group short is asked once, here and in the review (the sheet's caution); its line
  // shows where a refusal does.
  const { careful } = p;
  const refused = refusal || careful.line;
  // A sheet over the page: what stands under it is not on screen, so it names no file there.
  const covered = pickOpen || !!asking?.open;
  const altered = (p.notices ?? []).filter((n) => n.key === 'altered');
  // The question in Aprobar's label settles back after a few seconds (and when the focus leaves).
  // biome-ignore lint/correctness/useExhaustiveDependencies: one timer for each question asked
  useEffect(() => {
    if (!careful.line) return;
    const timer = setTimeout(careful.clear, ASK_MS);
    return () => clearTimeout(timer);
  }, [careful.line]);
  const [text, setText] = useState('');
  const backBtn = useRef<HTMLButtonElement>(null);
  const primaryBtn = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // The note to the agent at work, in a sheet from below.
  const [noting, setNoting] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [anchor, setAnchor] = useState<number | null>(null);
  // The piece read in the reader to pick a line or node for the note, by its place among the pieces.
  const [pickIn, setPickIn] = useState<number | null>(null);
  const noteBtn = useRef<HTMLButtonElement>(null);
  const noteArea = useRef<HTMLTextAreaElement>(null);
  // Speaking the note, or the answer of a send back, into its box.
  // Each named by what it is for: the note to the agent of this round, the reason of this move.
  const noteVoice = useDictation({
    field: noteArea,
    box: `note:${item.id}:${leave?.step ?? ''}:${leave?.round ?? ''}`,
    onText: setNoteText,
  });
  const voice = useDictation({
    field: area,
    box: `back:${item.id}:${asking ? `${asking.choice.kind}:${asking.choice.move.to}` : ''}`,
    onText: setText,
  });
  const inset = useKeyboardInset(!!asking?.open || noting || pickIn !== null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening only
  useLayoutEffect(() => {
    if (noting) noteArea.current?.focus({ preventScroll: true });
  }, [noting]);
  // Set aside for later by an agent: Retomar is docked beside the note, which takes it up too.
  const aside = p.mode === 'aside' && leave ? item.setAside : undefined;
  const resume = () => {
    setRefused('');
    app
      .resume(item.id, resumedToastOf(item.title))
      .catch((e: unknown) =>
        setRefused(e instanceof Error && e.message ? e.message : t('sheet.refused')),
      );
  };
  const openNote = () => {
    setNoteText('');
    setAnchor(null);
    setNoting(true);
  };
  const sendNote = () => {
    if (!noting || !leave || !noteText.trim()) return;
    setNoting(false);
    leave.send(noteText.trim(), anchor);
  };
  const anchored = leave && anchor !== null ? leave.pieces.find((e) => e.id === anchor) : undefined;
  const pickable = anchored ? pickableOn(anchored) : null;
  // From the note sheet to the reader, the note begun carried along, to put it on a line or a node.
  const pickInPiece = () => {
    if (!leave || !anchored) return;
    setNoting(false);
    setPickIn(leave.pieces.indexOf(anchored));
  };
  const roundNotes = leave ? (p.notes?.of(leave.round) ?? []) : [];
  const noteWords = countWords(roundNotes);

  // A move on its way: its box stands until the server answers, and takes no second send.
  const [sending, setSending] = useState(false);
  // Whether it went.
  const make = (c: MoveChoice, reason = '', made?: PickMade, on?: string): Promise<boolean> => {
    const kind = c.deliver ? 'deliver' : c.move.closes === 'done' ? 'close' : c.kind;
    const choice = made
      ? { option: made.option, ...(made.comment ? { comment: made.comment } : {}) }
      : undefined;
    setRefused('');
    setOld(false);
    setSending(true);
    return app
      .move(
        item.id,
        c.move.to,
        reason,
        toastOf(kind, item.title, word(c.move.to)),
        choice,
        made ? made.on : on,
      )
      .then(
        () => {
          if (made) dropDraft(draftStore(), pickDraftKeyOf(item.id));
          p.onClose();
          return true;
        },
        (error: unknown) => {
          if (made) keepDraft(draftStore(), pickDraftKeyOf(item.id), made.comment);
          setRefused(refusalOf(error, t('sheet.refused')));
          setOld(ofAnOlderRead(error));
          return false;
        },
      )
      .finally(() => setSending(false));
  };
  const ask = (c: MoveChoice) => {
    // Words a refusal kept come back.
    setText(readDraft(draftStore(), draftKeyOf(item.id, c.move.to)));
    setRefused('');
    setOld(false);
    setAsking({ choice: c, open: true, on: item.handIn });
  };
  const closePick = () => {
    // The words stay for the next opening only when the press was refused.
    if (old) setRefused('');
    else if (!refusal) pickWords.current = null;
    setPickHeld(null);
    setOld(false);
    setPickOpen(false);
  };
  // The box is closed: the page under it, from its head, where what is new stands.
  const seeNew = () => {
    setRefused('');
    setOld(false);
    const root = p.rootRef as { current: HTMLDivElement | null } | undefined;
    requestAnimationFrame(() => root?.current?.scrollIntoView?.({ block: 'start' }));
  };
  // Keys held down and the clicks of a double-tap are no second press of a held move.
  const keys = useHeldKey();
  const how = (e: { detail: number }): PressHow => ({ detail: e.detail, held: keys.held() });
  const choose = (c: MoveChoice, by?: PressHow) => {
    const no = p.refuse?.(c);
    if (no) {
      setRefused(no);
      setRefusedAt(item.updatedAt);
      return;
    }
    // Held for a second press: its line stands in `careful.line`.
    if (careful.press(c, by)) return;
    if (c.move.reasonRequired || c.kind === 'sendback') ask(c);
    else make(c);
  };
  // A send-back with your review's comments goes with them: words of its own are optional (P4-7).
  const bare = asking?.choice.kind === 'sendback' && !!p.notes?.review?.commented;
  const commentCount = p.notes?.review?.count ?? 0;
  const send = () => {
    if (!asking?.open || sending || (!text.trim() && !bare)) return;
    const key = draftKeyOf(item.id, asking.choice.move.to);
    void make(asking.choice, text.trim(), undefined, asking.on).then((went) => {
      if (went) dropDraft(draftStore(), key);
      else keepDraft(draftStore(), key, text);
    });
  };
  const submit = voice.sends(send);
  const submitNote = noteVoice.sends(sendNote);

  // The note takes the focus as the sheet rises, so the keyboard comes up with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening only
  useLayoutEffect(() => {
    if (asking?.open) area.current?.focus({ preventScroll: true });
  }, [asking?.open, asking?.choice]);

  const says = primary
    ? moveSaysOf(primary, { agent: facts.agent, round: facts.round, word, back: p.back })
    : null;
  // A phone on its side has no height for the paragraph in the dock; held upright it has, however
  // short (375 by 667, or a browser's bar open): the query the thin bars are drawn by.
  const onSide = useMedia(LANDSCAPE_PHONE);
  // Beside the moves the dock makes at once; Devolver says it in its own sheet.
  const listens =
    !refused &&
    heard &&
    handsToAgent([primary, ...moreMoves, ...(picking?.ways ?? [])], oteaNext) ? (
      <Unheard className={onSide ? 'p-says unheard' : 'hint unheard'} hearing={heard} />
    ) : null;
  const lands =
    asking?.choice.kind === 'sendback'
      ? (p.back?.(asking.choice.move.to) ?? { agent: facts.agent, round: facts.round + 1 })
      : null;
  const sheetTitle = asking
    ? asking.choice.kind === 'sendback'
      ? lands?.agent
        ? t('phone.sb.title', { agent: lands.agent })
        : t('phone.sb.titleAny')
      : asking.choice.label
    : '';
  const sheetSays = asking
    ? lands
      ? tx('phone.sb.to', { step: <b>{word(asking.choice.move.to)}</b>, n: lands.round })
      : (() => {
          const s = moveSaysOf(asking.choice, {
            agent: facts.agent,
            round: facts.round,
            word,
            back: p.back,
          });
          return (
            <>
              {s.verb} <b>→ {s.state}</b> · {s.tail}
            </>
          );
        })()
    : null;

  const yours = item.turn === 'human';
  // «Your turn» is what waits for you, by the one rule that puts an item in Te toca (waiting.ts:
  // yours, or stuck, and not marked as waiting on someone else); the rest goes back by the plain word.
  const backLabel =
    app.route.view === 'toca' && waitsForPerson(item, app.now)
      ? t('phone.toca')
      : app.route.view === 'triage'
        ? t('toca.triage')
        : t('sheet.back');

  // A closed item's «Lo cerró…» stands under the route too, where the desk says it.
  const leadsWithActs =
    p.mode === 'qa' || p.mode === 'stuck' || p.mode === 'aside' || p.mode === 'receipt';
  const actsNode = docked ? null : (
    <Acts
      item={item}
      type={p.type}
      facts={facts}
      look={p.look}
      // A stuck item and one set aside lead with Retomar and Reasignar alone, and discarding
      // stands at the page's end; an item with an agent's question open offers it here, beside the
      // question, as on the desk: it may be the very reason to drop it (D-9433f5).
      plan={p.mode === 'qa' ? plan : { ...plan, close: [] }}
      onDrop={p.mode === 'qa' ? p.onDrop : undefined}
      mode={p.mode}
      word={word}
      notesOpen={null}
      onNotes={() => undefined}
      back={p.back}
      notices={p.notices}
    />
  );
  return (
    <CardFiles.Provider value={item.responsive?.current === true}>
      <div className={docked ? 'p-item docked' : 'p-item'} ref={p.rootRef}>
        <div className="p-ihead" data-c>
          <button type="button" className="p-back" onClick={p.onClose}>
            <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3.5 5.5 8l4.5 4.5" />
            </svg>
            {backLabel}
          </button>
          <span className="id">{item.id}</span>
          <StepPill
            {...(yours
              ? { tone: 'you' as const }
              : item.turn === 'none'
                ? { tone: 'none' as const }
                : {})}
          >
            {word(item.state)}
          </StepPill>
        </div>
        {/* The item page covers the line under the top bar: offline, it carries its own (TS-31). */}
        {app.sync?.offline ? (
          <OfflineBar
            sync={app.sync}
            now={app.now}
            host={globalThis.location?.hostname ?? ''}
            phone
            queues={app.canCapture}
            onRetry={app.retry}
          />
        ) : null}
        <h1 className="headline p-title" data-c data-toast-clear="">
          {item.title}
        </h1>
        {p.from}
        {p.draft}
        <p className="standfirst" data-c>
          {p.stand}
        </p>
        {p.route}
        {p.blocked}
        {/* A question, a stuck item or one set aside: the action leads, as on the desk; the request and the
          checklists stand under it. */}
        {leadsWithActs ? actsNode : null}
        {/* What the holder left for whoever takes it over, where the person decides who does. */}
        {item.progress ? (
          <section className="p-part" data-c data-key="progress" data-guide="progress">
            <Lab
              x={[agoText(item.progress.at, now), progressAfter(item.progress)]
                .filter(Boolean)
                .join(' · ')}
            >
              {t('sheet.progress', { agent: item.progress.by })}
            </Lab>
            <Quote text={item.progress.text} />
          </section>
        ) : null}
        {p.request || shown?.asked ? (
          <Fold
            label={t('iv2.asked')}
            summary={p.requestSummary}
            open={request}
            onToggle={() => setRequest((v) => !v)}
          >
            {/* What you asked the round before stands under what was asked, as on the desk. */}
            {shown?.asked ? (
              <div className="p-asked-round">
                <Lab>{t('phone.r.asked', { n: shown.asked.n })}</Lab>
                <Quote text={shown.asked.text} />
              </div>
            ) : null}
            {p.request}
          </Fold>
        ) : null}
        {p.checks}
        {leave && roundNotes.length ? (
          <section className="p-part p-notes" data-c>
            <Lab x={<span className="you">{`${noteWords.count} · ${noteWords.state}`}</span>}>
              {t('notes.title')}
            </Lab>
            <Thread
              notes={roundNotes}
              evidence={item.evidence}
              now={now}
              agent={leave.to}
              at={{ step: leave.step, round: leave.round }}
            />
          </section>
        ) : null}
        <Decisions events={item.events} now={now} />
        {/* Approved, and Otea could not add it: «Volver a intentar», here as on the desk, for a phone that
          may write (it does what the command does and says what happened). */}
        {mayTryAgain(item) ? (
          <section className="p-part" data-c>
            <TryAgain item={item} />
          </section>
        ) : null}
        {/* Set aside for later, Retomar is docked beside the note (P7-R3-1, P5-R3-11). */}
        {leadsWithActs ? null : actsNode}

        {rounds.length > 1 ? (
          <fieldset
            className="p-rseg"
            aria-label={t('bi.rounds.title')}
            data-c
            data-guide="compare"
          >
            {rounds.map((r) => (
              <button
                key={r.n}
                type="button"
                aria-pressed={shown?.n === r.n}
                onClick={() => setPick(r.n)}
              >
                {t('bi.rounds.round', { n: r.n })}
                <small>{roundTagWord(r.tag)}</small>
              </button>
            ))}
            <button
              type="button"
              aria-pressed={pick === 'compare'}
              onClick={() => setPick('compare')}
            >
              {t('phone.r.compare')}
              <small>
                {before?.n} → {newest?.n}
              </small>
            </button>
          </fieldset>
        ) : null}
        {pick === 'compare' && newest && before ? (
          <>
            <CompareView older={before} newer={newest} onRead={p.onRead} />
            {/* What the step still lacks bears on approving, which can be done here. */}
            {gaps ? (
              <section className="p-part" data-c>
                <EvidenceGaps gaps={gaps} required folded={[]} />
              </section>
            ) : null}
          </>
        ) : shown ? (
          <RoundView
            r={shown}
            prior={rounds.find((r) => r.n === shown.n - 1)}
            newest={shown === newest}
            now={now}
            notes={leave ? undefined : p.notes}
            parts={parts}
            onRead={p.onRead}
            handed={shown === newest ? handed : undefined}
            gaps={shown === newest ? gaps : undefined}
            blind={blind}
            split={split}
            all={delivered}
            waits={waits}
            order={cardOrder}
          />
        ) : rounds.length === 0 && delivered.length ? (
          // Nothing handed in yet: what is attached so far is shown all the same, as on the desk.
          <section className="p-part" data-c>
            <Lab x={t('sheet.files', { count: distinctFiles(delivered) })}>
              {t('sheet.evidence')}
            </Lab>
            <Files evidence={delivered} parts={parts} order={cardOrder} onRead={p.onRead} />
          </section>
        ) : null}

        {/* The phone takes the photo where the work is done: the desk's «Attach», and the camera. */}
        <PhoneAttach
          key={item.id}
          id={item.id}
          type={p.type}
          open={app.session.canWrite && item.turn !== 'none' && !app.sync?.offline}
        />

        <YourFiles files={mine}>
          <Files evidence={mine} parts={parts} onRead={p.onRead} />
          {mine.some(({ removable }) => removable) ? (
            <ul className="p-removes">
              {mine
                .filter(({ removable }) => removable)
                .map((file) => (
                  <li key={file.id}>
                    <span className="mono">{file.filename}</span>
                    <RemoveFile id={item.id} file={file} />
                  </li>
                ))}
            </ul>
          ) : null}
        </YourFiles>

        {item.responsive ? (
          <ResponsiveCard item={item.id} responsive={item.responsive} phone />
        ) : null}

        {work.length ? <Body id={item.id} sections={work} /> : null}

        <h2 className="p-more-h">{t('iv2.moreInfo')}</h2>
        {/* One fold for the branch: what Otea says of it, the branch and commit the step handed in
          and the board's branch fields, its notices counted on its summary. A native one, so what
          it holds is found on the page while closed. */}
        {p.technical || plain.length > 0 || branchWork.length ? (
          <details className="p-fold-sec p-branch" data-c>
            <summary className="p-more">
              <span className="l">{t('iv2.f.integration')}</span>
              <span className="s">{guarded ? item.fields[guarded.id] : null}</span>
              {/* Apart from the branch's name, which is cut where it is long: never the count. */}
              {branchNotices ? (
                <span className="n">{t('iv2.f.integrationNotices', { count: branchNotices })}</span>
              ) : null}
              <Icon name="chevron" />
            </summary>
            <div className="p-fold-body">
              {p.technical}
              {plain.length > 0 ? (
                <HandedList fields={plain} agent={newest?.by ?? facts.agent ?? ''} />
              ) : null}
              {branchWork.length ? <Body id={item.id} sections={branchWork} /> : null}
            </div>
          </details>
        ) : null}

        <Fold
          label={t('iv2.f.data')}
          summary={p.detailsSummary}
          open={details}
          onToggle={() => setDetails((v) => !v)}
        >
          {p.details}
        </Fold>
        {(p.more ?? [])
          .filter(({ key }) => key === 'rounds')
          .map(({ key, ...each }) => (
            <MoreFold key={key} {...each} />
          ))}
        {p.links ? (
          <Fold
            label={t('bi.links.title')}
            summary={p.linksSummary ?? ''}
            links={p.linksSummary?.replaceAll(' · ', ' ')}
            open={linked}
            onToggle={() => setLinked((v) => !v)}
          >
            {p.links}
          </Fold>
        ) : null}
        {(p.more ?? [])
          .filter(({ key }) => key !== 'rounds')
          .map(({ key, ...each }) => (
            <MoreFold key={key} {...each} />
          ))}

        {/* The quiet ways out, under everything else: dropping it, or saying it waits on someone
          else, each with the desk's own confirmation and Undo. Away from home, what you no longer
          want stayed counted in Your turn. A question's page offers them in its own block. */}
        {app.session.canWrite && p.mode !== 'qa' && (p.onDrop || (docked && p.mode === 'moves')) ? (
          <div className="p-last" data-c>
            {p.onDrop ? (
              <Button variant="text" data-drop="" onClick={p.onDrop}>
                {t('bi.drop.open')}
              </Button>
            ) : null}
            {docked && p.mode === 'moves' ? <WaitingOnBar item={item} /> : null}
          </div>
        ) : null}

        {docked ? <div className="p-push" /> : null}
        {docked && leave ? (
          <section ref={dockEl} className="p-dock" aria-label={t('phone.r.dock')}>
            <div className={aside ? 'btns two' : 'btns'}>
              <button
                ref={noteBtn}
                type="button"
                className="btn quiet nt-dock"
                data-guide="leave-note"
                aria-haspopup="dialog"
                aria-expanded={noting}
                onClick={openNote}
              >
                <Icon name="note" />
                {t('notes.leave')}
              </button>
              {aside ? (
                <button type="button" className="btn primary" data-resume="" onClick={resume}>
                  {t('sheet.aside.resume')}
                </button>
              ) : null}
            </div>
            {refused ? (
              <p className="hint warn" role="alert">
                {refused}
              </p>
            ) : aside ? (
              <p className="hint">
                {t('sheet.aside.resume')} ·{' '}
                {t('sheet.aside.says', { state: word(item.state), agent: aside.by })}
              </p>
            ) : (
              <p className="hint">
                {tx('notes.phone.hint', { beat: <b>{t('notes.phone.beat')}</b> })}
              </p>
            )}
          </section>
        ) : docked && away ? (
          <section ref={dockEl} className="p-dock" aria-label={t('phone.r.dock')}>
            <p className="hint">{t('rounds.away', { n: away.n })}</p>
            <div className="btns">
              <button
                type="button"
                className="btn primary"
                data-see=""
                onClick={() => setPick(null)}
              >
                {t('rounds.see', { n: away.newest })}
              </button>
            </div>
          </section>
        ) : docked ? (
          <>
            {primary || picking ? (
              <ReviewNotices
                item={item.id}
                notices={(p.notices ?? []).filter((n) => !inDock(n))}
                className="p-rvn"
                covered={covered}
              />
            ) : null}
            {/* What Aprobar does, in the page just above the dock: kept inside it, three lines of the
            sticky bar's quarter of the screen went to words that are read once. */}
            {!refused && says ? (
              <p className="p-says">
                {says.verb} <b>→ {says.state}</b> · {says.tail}
              </p>
            ) : null}
            {/* On a short screen (a phone on its side) the word on who listens stands in the page:
            docked, its paragraph took two fifths of the height. */}
            {onSide ? listens : null}
            <section
              ref={dockEl}
              className="p-dock"
              aria-label={t('phone.r.dock')}
              data-guide="review-dock"
              data-bar=""
              onBlur={(e) => {
                // The question in Aprobar's label settles when the focus leaves the dock.
                if (careful.line && !e.currentTarget.contains(e.relatedTarget as Node))
                  careful.clear();
              }}
            >
              {/* What the assistant advised rides with Aprobar: the page below the fold held it where the
              dock never left the screen, so it could be pressed without meeting it (D-9db119). */}
              {primary || picking ? (
                <ReviewNotices
                  item={item.id}
                  notices={(p.notices ?? []).filter(inDock)}
                  className="p-rvn p-rvn-dock"
                  holds
                  covered={covered}
                />
              ) : null}
              {primary || picking || held || p.bar?.gone ? (
                <BarStatus
                  item={item.id}
                  notes={p.bar?.notes}
                  required={p.bar?.required}
                  reason={held?.blocked}
                  say={p.bar?.gone ? t('bi.request.gone') : undefined}
                  unseen={primary || picking ? p.bar?.unseen : undefined}
                  asking={careful.line ? p.bar?.asking : undefined}
                  refused={(!covered && refusal) || undefined}
                  said={refused || undefined}
                  notices={p.notices ?? []}
                  extra={p.bar?.extra}
                />
              ) : null}
              {pick === 'compare' && newest ? (
                <p className="hint">{t('rounds.actsOn', { n: newest.n })}</p>
              ) : null}
              <div className={(primary || picking || held) && sendback ? 'btns two' : 'btns'}>
                {sendback ? (
                  <button
                    ref={backBtn}
                    type="button"
                    className="btn quiet"
                    data-move={sendback.move.to}
                    aria-haspopup="dialog"
                    aria-expanded={!!asking?.open && asking.choice === sendback}
                    onClick={() => choose(sendback)}
                  >
                    {sendback.label}
                  </button>
                ) : null}
                {primary ? (
                  <ApproveButton
                    buttonRef={primaryBtn}
                    label={
                      careful.line ? t('iv2.ask.any', { action: primary.label }) : primary.label
                    }
                    asking={!!careful.line}
                    data-move={primary.move.to}
                    onClick={(e) => choose(primary, how(e))}
                    {...keys.props}
                  />
                ) : null}
                {held ? <ApproveButton label={held.label} asking={false} disabled /> : null}
                {picking ? (
                  <button
                    ref={pickBtn}
                    type="button"
                    className="btn primary"
                    aria-haspopup="dialog"
                    aria-expanded={pickOpen}
                    onClick={() => {
                      setRefused('');
                      setOld(false);
                      setPickHeld({ on: item.handIn });
                      setPickOpen(true);
                    }}
                  >
                    {t('pick.open')}
                  </button>
                ) : null}
              </div>
              {moreMoves.length > 0 ? (
                <p className="p-ways">
                  {moreMoves.map((c) => (
                    <Button
                      key={c.move.to}
                      variant="text"
                      data-move={c.move.to}
                      onClick={() => choose(c)}
                    >
                      {c.label}
                    </Button>
                  ))}
                </p>
              ) : null}
              {/* Aprobar off: the reason stands in the dock, beside the button. The notices stay in the
              page above it and in the dock, said in words, as the invariant asks. */}
              {/* A refusal the bar shows and tells is not told again here. */}
              {refused && !(refusal && (primary || picking || held || p.bar?.gone)) ? (
                <p className="hint warn visually-hidden" role="alert">
                  {refused}
                </p>
              ) : null}
              {onSide ? null : listens}
            </section>
          </>
        ) : null}

        {leave ? (
          <BottomSheet
            open={noting}
            label={
              leave.to ? t('notes.phone.title', { agent: leave.to }) : t('notes.phone.titleAny')
            }
            title={
              leave.to ? t('notes.phone.title', { agent: leave.to }) : t('notes.phone.titleAny')
            }
            className="p-sb nt-sheet"
            style={{ '--kb': `${inset}px` } as CSSProperties}
            from={() => noteBtn.current}
            onClose={() => setNoting(false)}
          >
            <p className={leave.warn ? 'p-sb-to warn' : 'p-sb-to'} data-i="">
              {t('notes.phone.says')} ·{' '}
              <b>
                {leave.step} · {t('toca.round', { n: leave.round })}
              </b>{' '}
              · {leave.says}
            </p>
            <textarea
              ref={noteArea}
              className="p-sb-area"
              data-i=""
              rows={4}
              aria-label={t('notes.form.aria', { agent: leave.to ?? t('notes.anyAgent') })}
              placeholder={t('notes.form.placeholder')}
              value={noteText}
              aria-keyshortcuts={SEND_KEYS}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => sendsOnCtrlEnter(e, submitNote)}
            />
            {noteVoice.box}
            {leave.pieces.length ? (
              <div className="nt-pstrip" data-i="">
                <div className="nt-apick-l">
                  <b>{t('notes.anchor.label')}</b>
                  <span>{t('notes.anchor.gloss', { n: leave.round })}</span>
                </div>
                <AnchorPicker pieces={leave.pieces} picked={anchor} onPick={setAnchor} strip />
                {pickable ? (
                  <Button size="sm" variant="quiet" className="nt-pick-in" onClick={pickInPiece}>
                    {pickable === 'node'
                      ? t('notes.pick.inNode')
                      : pickable === 'spot'
                        ? t('notes.pick.inSpot')
                        : t('notes.pick.inLine')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <div className="p-sb-acts" data-i="">
              <Button
                variant="quiet"
                onClick={() => {
                  noteVoice.cancel();
                  setNoting(false);
                }}
              >
                {t('phone.sb.cancel')}
              </Button>
              {noteVoice.button}
              <Button
                variant="primary"
                disabled={(!noteText.trim() && !noteVoice.listening) || noteVoice.closing}
                onClick={submitNote}
              >
                {noteVoice.closing ? t('voice.sending') : t('notes.phone.send')}
              </Button>
            </div>
          </BottomSheet>
        ) : null}
        {leave ? (
          <BottomSheet
            open={pickIn !== null}
            label={t('phone.r.reader')}
            title={t('phone.r.reader')}
            className="p-sb p-read"
            style={{ '--kb': `${inset}px` } as CSSProperties}
            from={() => noteBtn.current}
            onClose={() => setPickIn(null)}
          >
            {pickIn !== null ? (
              <div data-i="">
                {/* A note to the agent at work, put on a line or a node of a piece. */}
                <EvidenceReader
                  evidence={leave.pieces}
                  at={pickIn}
                  onAt={setPickIn}
                  phone
                  draft={noteText}
                  onDraft={setNoteText}
                  note={{
                    onSend: (text, on) =>
                      leave.sendOn(text, on).then((went) => {
                        if (went) setPickIn(null);
                        return went;
                      }),
                  }}
                />
              </div>
            ) : null}
          </BottomSheet>
        ) : null}
        {picking ? (
          <BottomSheet
            open={pickOpen}
            label={t('pick.label')}
            title={t('pick.label')}
            className="p-sb p-pick"
            from={() => pickBtn.current}
            onClose={closePick}
          >
            <div data-i="">
              <PickForm
                pick={picking.pick}
                ways={picking.ways}
                handIn={item.handIn}
                holds={pickHeld ?? undefined}
                kept={pickWords}
                draftKey={pickDraftKeyOf(item.id)}
                onChoose={(way, made, by) => {
                  if (sending) return false;
                  const no = p.refuse?.(way);
                  if (no) setRefused(no);
                  else if (careful.press(way, by)) return false;
                  else void make(way, '', made);
                  return undefined;
                }}
                says={(way, option) => {
                  const s = moveSaysOf(way, {
                    agent: facts.agent,
                    round: facts.round,
                    word,
                    back: p.back,
                  });
                  return (
                    <p className="hint">
                      {t('pick.verb', { option: option ?? '' })} <b>→ {s.state}</b> · {s.tail}
                    </p>
                  );
                }}
              >
                {/* The dock is under this sheet: what it says of the files is said here too. */}
                <ReviewNotices item={`${item.id}~pick`} notices={altered} />
                {p.bar?.unseen?.unshown ? (
                  <p className="said">{t('iv2.unshown', { count: p.bar.unseen.unshown })}</p>
                ) : null}
                {refused ? (
                  <p className="said warn" role="alert">
                    {refused}
                  </p>
                ) : null}
                {old ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      // Closed with the words kept.
                      setPickHeld(null);
                      setPickOpen(false);
                      seeNew();
                    }}
                  >
                    {t('sheet.seeNew')}
                  </Button>
                ) : null}
              </PickForm>
            </div>
          </BottomSheet>
        ) : null}
        <BottomSheet
          open={!!asking?.open}
          label={sheetTitle}
          title={sheetTitle}
          className="p-sb"
          style={{ '--kb': `${inset}px` } as CSSProperties}
          from={() => (asking?.choice === primary ? primaryBtn.current : backBtn.current)}
          onClose={() => setAsking((a) => (a ? { ...a, open: false } : a))}
          onClosed={() => setAsking((a) => (a?.open ? a : null))}
        >
          <p className="p-sb-to" data-i="">
            {sheetSays}
          </p>
          {heard && asking && handsToAgent([asking.choice], oteaNext) ? (
            <Unheard className="p-sb-unheard" hearing={heard} />
          ) : null}
          {asking?.choice.kind === 'sendback' ? (
            <p className="p-sb-lead" data-i="">
              {commentCount
                ? t('notes.back.lead', { count: commentCount })
                : t('notes.back.leadNone')}
            </p>
          ) : null}
          <textarea
            ref={area}
            className="p-sb-area"
            data-i=""
            rows={4}
            aria-label={t('phone.sb.note')}
            placeholder={bare ? t('notes.review.optional') : t('phone.sb.placeholder')}
            value={text}
            aria-keyshortcuts={SEND_KEYS}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => sendsOnCtrlEnter(e, submit)}
          />
          {voice.box}
          {asking && takesWork(asking.choice.move) ? (
            <ReviewNotices item={`${item.id}~reason`} notices={altered} />
          ) : null}
          {refusal ? (
            <p className="said warn" role="alert">
              {refusal}
            </p>
          ) : null}
          {old && asking ? (
            <Button
              size="sm"
              onClick={() => {
                voice.cancel();
                keepDraft(draftStore(), draftKeyOf(item.id, asking.choice.move.to), text);
                setAsking({ ...asking, open: false });
                seeNew();
              }}
            >
              {t('sheet.seeNew')}
            </Button>
          ) : null}
          <div className="p-sb-acts" data-i="">
            <Button
              variant="quiet"
              onClick={() => {
                voice.cancel();
                setAsking((a) => (a ? { ...a, open: false } : a));
              }}
            >
              {t('phone.sb.cancel')}
            </Button>
            {voice.button}
            <Button
              variant="primary"
              disabled={(!text.trim() && !bare && !voice.listening) || voice.closing || sending}
              onClick={submit}
            >
              {voice.closing
                ? t('voice.sending')
                : asking?.choice.kind === 'sendback'
                  ? commentCount
                    ? t('notes.back.send', { count: commentCount })
                    : t('notes.back.sendPlain')
                  : t('phone.sb.send')}
            </Button>
          </div>
        </BottomSheet>
      </div>
    </CardFiles.Provider>
  );
}
