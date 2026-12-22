import {
  type CSSProperties,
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
import { evidenceFileUrl, refusalOf } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { Decisions } from '../../components/Decisions.tsx';
import { EvidenceGaps } from '../../components/evidence/EvidenceGaps.tsx';
import {
  EvidenceReader,
  type Picked,
  type ReaderDecide,
  type ReaderNote,
} from '../../components/evidence/EvidenceViewer.tsx';
import { freedWords, isFreed } from '../../components/evidence/Freed.tsx';
import { pickableOn, type ReaderPick } from '../../components/evidence/reader-pick.ts';
import { NoteText } from '../../components/NoteText.tsx';
import { OptionTrade } from '../../components/OptionsModule.tsx';
import { ShortText } from '../../components/ShortText.tsx';
import { mayTryAgain, TryAgain } from '../../components/TryAgain.tsx';
import { Unheard } from '../../components/Unheard.tsx';
import { agoText } from '../../derive/when.ts';
import { blindPartsOf, diffOrigin } from '../../evidence.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { TypeIcon } from '../../icons/TypeIcon.tsx';
import { AgentMark, Button, Icon, StepPill } from '../../kit/index.ts';
import { itemOpened } from '../../kit/pop/toast.tsx';
import { SEND_KEYS, sendsOnCtrlEnter } from '../../kit/send-keys.ts';
import type { Look } from '../../lanes/looks.ts';
import { assistantHere, handsToAgent, hearing } from '../../listening.ts';
import { OfflineBar } from '../../offline/OfflineBar.tsx';
import { type DecisionOption, parseOptions } from '../../options.ts';
import { BottomSheet } from '../../phone/BottomSheet.tsx';
import { useKeyboardInset } from '../../phone/CaptureSheet.tsx';
import { useSideWord, valueWord } from '../../preset-words.ts';
import { roundsOf } from '../../rounds.ts';
import type { Evidence, ItemView, TypeView } from '../../types.ts';
import { useDictation } from '../../voice/Dictation.tsx';
import { Acts, type ActsMode } from './Acts.tsx';
import { Body, type Sec } from './Body.tsx';
import { evidenceGaps, type EvidenceGaps as Gaps } from './board-item.ts';
import { CardFiles } from './card-files.ts';
import { cautionKeyOf, type PressHow, useCaution } from './caution.ts';
import type { Facts } from './facts.ts';
import { resumedToastOf, toastOf } from './frame.ts';
import { type MoveChoice, type MovePlan, moveSaysOf, otherMoves } from './moves.ts';
import { AnchorPicker, countWords, Thread } from './NotesThread.tsx';
import type { ItemNote } from './notes.ts';
import { useOpened } from './opened.ts';
import { PhoneDiffFiles } from './PhoneDiff.tsx';
import { PickForm, type PickMade } from './PickForm.tsx';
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
import { ResponsiveCard } from './ResponsiveCard.tsx';
import { ReviewNotices } from './ReviewNotices.tsx';
import type { ReviewNotice } from './review-notices.ts';
import { ApproveButton, ASK_MS, BarStatus, useHeldKey } from './v2/DecisionBar.tsx';
import { earlierWords, roundWords } from './v2/Delivery.tsx';
import { deliveryOf } from './v2/parts.ts';

// Reviewing an item on the phone (mobile mock 2, 2b): what was delivered first (the round's note,
// its evidence, what you asked the round before), the rounds of the step as one segment (Ronda N ·
// … · Comparar), the rest folded under Detalles and Lo pedido, and Aprobar and Devolver docked at
// the bottom at 48 px. Devolver… opens a sheet from below with the note focused; it leaves the way
// it came. An item that is not on your turn is read only: the stuck one keeps Retomar and
// Reasignar, one an agent set aside keeps Retomar, nothing closes or discards it here.

// A part of the item an agent filled in, by the board's part id.
export type WorkedSec = Sec & { ref: string };

type PhoneItemProps = {
  // The page itself, for what moves on it (item-motion.ts).
  rootRef?: Ref<HTMLDivElement> | undefined;
  item: ItemView;
  type: TypeView | undefined;
  // On a Studio board: its definition and the step the item is on (or, closed, none).
  board?: { def: BoardDefinition; step: string | null } | undefined;
  look: Look;
  facts: Facts;
  plan: MovePlan;
  mode: ActsMode;
  word: (state: string) => string;
  stand: ReactNode;
  // The route, the hand and wait checklists: drawn by the sheet, placed here.
  route: ReactNode;
  checks: ReactNode;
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
  // What holds it back, what it holds back, implements or relates to, in any board (read only).
  links?: ReactNode | undefined;
  linksSummary?: string | undefined;
  // The redesigned page (harness only): what holds it back stands under the route, before anything
  // else is read, and what was asked comes before what was delivered, folded to its first words.
  blocked?: ReactNode;
  // The files opened in the reader, kept by the sheet so its caution and this page agree.
  opened?: readonly [ReadonlySet<number>, (id: number) => void] | undefined;
  // What the decision bar counts, read once by the sheet for the desk's bar and this dock (one number
  // for each fact): the files not opened, the required parts missing, the notes left that go with no
  // send-back, what its status says while Aprobar asks, and a round that only merges main in.
  bar?:
    | {
        unseen: { n: number; total: number } | undefined;
        required: number;
        notes: number;
        asking: string | undefined;
        extra: ReactNode;
      }
    | undefined;
  // On a board: one «Descartar…» opens the motives dialog, drawn by the sheet.
  onDrop?: (() => void) | undefined;
  refuse?: ((choice: MoveChoice) => string | null) | undefined;
  caution?: ((choice: MoveChoice, typed?: number) => string | null) | undefined;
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
  // While you review the step: a comment left from the reader, on a file, a line or a node, and
  // the line the reader says of it (it goes with a send-back, or stays a note if you approve).
  review?: {
    says: string;
    // The reader's note: its send, and the comments already left, which can be changed or taken
    // back while the review is open (P5-3).
    reader: ReaderNote;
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
          {summary}
        </span>
        <Icon name="chevron" />
      </button>
      {open ? <div className="p-fold-body">{children}</div> : null}
    </div>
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
// the round before. A tap opens it in the reader, the desk's viewer for its kind, from where the
// others are a step away ("2 de 7"); nothing opens as a raw file.
function Files({
  evidence,
  noted,
  marks,
  parts,
  decide,
  comment,
  onSeen,
  seen,
  inCard = false,
  order: cardsIn = [],
  past,
}: {
  // The round's number, where it is not the one waiting for the person.
  past?: number | undefined;
  // The board's parts in the order their cards stand (the desk's); files of no part go after.
  order?: readonly (string | undefined)[];
  evidence: readonly Evidence[];
  // While you review: a comment left from the reader (it goes with a send-back).
  comment?: ReaderNote | undefined;
  // The board part each file went to, by module id; a file without one reads by its kind.
  parts?: ReadonlyMap<string, string> | undefined;
  // Aprobar and Devolver from inside the reader, on the round that waits for your verdict.
  decide?: ReaderDecide | undefined;
  noted?: ReadonlyMap<number, number> | undefined;
  marks?: ReadonlyMap<number, Mark> | undefined;
  // A file shown in the reader, opened or stepped to.
  onSeen?: ((id: number) => void) | undefined;
  // The files opened in the reader: the lane draws them as discs.
  seen?: ReadonlySet<number> | undefined;
  // This round's files are the Responsive card's (it is the newest round, and the card is current).
  inCard?: boolean;
}) {
  const roleWord = useSideWord();
  // A file's side, said only where its name does not say it already («antes.png · antes»).
  const plainly = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const side = (e: Evidence): string => {
    const word = roleWord(e);
    return word && !plainly(e.filename).includes(plainly(word)) ? word : '';
  };
  const { images, files } = splitEvidence(evidence);
  const order = [...images, ...files];
  const [at, setAt] = useState<number | null>(null);
  // The note begun in the reader, and what it is on, kept while the sheet is closed and opened
  // again (DR2-10, DR3-16).
  const [draft, setDraft] = useState('');
  const [draftPick, setDraftPick] = useState<Picked | null>(null);
  const inset = useKeyboardInset(at !== null);
  const seenId = at === null ? null : (order[at]?.id ?? null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per file shown
  useEffect(() => {
    if (seenId !== null) onSeen?.(seenId);
  }, [seenId]);
  const opened = useRef<HTMLElement | null>(null);
  const open = (e: Evidence, from: HTMLElement) => {
    opened.current = from;
    setAt(order.indexOf(e));
  };
  // A move from inside the reader: the sheet leaves first, then the move is made as from the dock,
  // so its note sheet or refusal shows where it always does.
  const after = (go: () => void) => () => {
    setAt(null);
    let tries = 0;
    const wait = () => {
      if (document.querySelector('.p-read') && tries++ < 90) requestAnimationFrame(wait);
      else go();
    };
    requestAnimationFrame(wait);
  };
  const deciding = decide
    ? {
        // Counted over the files this reader holds, the ones it says «of» (a round's files read
        // in two groups, the pictures and the folded logs, said «Seen 2 of 1», rc16 D-b8cafe).
        seen: order.filter((e) => seen?.has(e.id)).length,
        notice: decide.notice,
        warn: decide.warn,
        // What the page says beside Aprobar goes with the Aprobar the reader holds (D-f80a72).
        notices: decide.notices,
        // A send-back that does itself in the reader stays in it to say why it did not go.
        back: !decide.back
          ? undefined
          : decide.back.direct
            ? decide.back
            : { ...decide.back, onClick: after(() => void decide.back?.onClick(0)) },
        // A move held for a second press leaves the reader open, its line shown in it.
        approve: decide.approve
          ? {
              ...decide.approve,
              onClick: (how?: PressHow) => {
                if (decide.approve?.hold?.(how)) return;
                after(() => decide.approve?.onClick(how))();
              },
            }
          : undefined,
      }
    : undefined;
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
  const rank = (key: string) => {
    const at = cardsIn.indexOf(key);
    return at < 0 ? cardsIn.length : at;
  };
  cards.sort((a, b) => rank(a.key) - rank(b.key));
  // A file's row stands in its part's card: it adds only its side and where a diff came from, never
  // the card's own title again.
  const fileRow = (e: Evidence) => {
    const origin = diffOrigin(e, files);
    const adds = [
      side(e),
      origin ? t(origin === 'branch' ? 'evidence.branchDiff' : 'evidence.agentFile') : '',
    ].filter(Boolean);
    return (
      <button
        key={e.id}
        type="button"
        className="p-file"
        data-ev-ids={e.id}
        onClick={(ev) => open(e, ev.currentTarget)}
      >
        <span className="fn">{e.filename}</span>
        {adds.length ? <span className="kd">{adds.join(' · ')}</span> : null}
        {isFreed(e) ? <span className="ev-freed-said">{freedWords(e)}</span> : null}
        {mark(e)}
        <Pin count={noted?.get(e.id)} />
      </button>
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
                    <button
                      key={e.id}
                      type="button"
                      className="p-shot"
                      data-ev-ids={e.id}
                      aria-label={t('phone.r.read', { file: e.filename })}
                      onClick={(ev) => open(e, ev.currentTarget)}
                    >
                      {isFreed(e) ? (
                        <span className="ev-freed-thumb">{freedWords(e)}</span>
                      ) : (
                        <img src={evidenceFileUrl(e.id)} alt="" loading="lazy" />
                      )}
                      <span className="cap">
                        <span className="nm">
                          {e.filename}
                          {side(e) ? ` · ${side(e)}` : ''}
                        </span>
                        {mark(e)}
                      </span>
                      <Pin count={noted?.get(e.id)} />
                    </button>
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
                    <PhoneDiffFiles
                      key={`diff-${e.id}`}
                      evidence={e}
                      extra={mark(e)}
                      fallback={<div className="p-files">{fileRow(e)}</div>}
                      onOpen={() => {
                        opened.current = null;
                        setAt(order.indexOf(e));
                      }}
                    />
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
      <BottomSheet
        open={at !== null}
        label={t('phone.r.reader')}
        title={t('phone.r.reader')}
        className="p-sb p-read"
        style={{ '--kb': `${inset}px` } as CSSProperties}
        from={() => opened.current}
        onClose={() => setAt(null)}
      >
        {at !== null ? (
          <div data-i="">
            <EvidenceReader
              evidence={order}
              at={at}
              onAt={setAt}
              phone
              seen={seen}
              decide={deciding}
              note={comment}
              draft={draft}
              onDraft={setDraft}
              draftPick={draftPick}
              onDraftPick={setDraftPick}
            />
          </div>
        ) : null}
      </BottomSheet>
    </>
  );
}

function Quote({ text }: { text: string }) {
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
  decide,
  comment,
  onSeen,
  seen,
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
  decide?: ReaderDecide | undefined;
  comment?: ReaderNote | undefined;
  // The round before it, to mark its files against.
  prior: PhoneRound | undefined;
  newest: boolean;
  now: number;
  notes?: PhoneNotes | undefined;
  onSeen?: ((id: number) => void) | undefined;
  seen?: ReadonlySet<number> | undefined;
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
          {t('phone.r.delivered')}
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
        <Files
          evidence={evidence}
          noted={notes?.noted}
          marks={
            newest && waits && prior ? fileMarks(prior.evidence, r.evidence, blind) : undefined
          }
          order={order}
          parts={parts}
          decide={decide}
          comment={comment}
          onSeen={onSeen}
          seen={seen}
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
                onSeen={onSeen}
                seen={seen}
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
// A tap on a picture opens it in the reader, the others of the comparison a step away (P5-R3-17).
export function ComparePictures({ older, newer }: { older: PhoneRound; newer: PhoneRound }) {
  const images = (files: readonly Evidence[]) => files.filter((e) => e.kind === 'image');
  const pairs = pairRounds(images(older.evidence), images(newer.evidence));
  const order = pairs.flatMap((p) => [p.before, p.after]).filter((e): e is Evidence => !!e);
  const [at, setAt] = useState<number | null>(null);
  const opened = useRef<HTMLElement | null>(null);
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
          onClick={(ev) => {
            opened.current = ev.currentTarget;
            setAt(order.indexOf(e));
          }}
        >
          <img src={evidenceFileUrl(e.id)} alt={e.filename} loading="lazy" />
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
      <BottomSheet
        open={at !== null}
        label={t('phone.r.reader')}
        title={t('phone.r.reader')}
        className="p-sb p-read"
        from={() => opened.current}
        onClose={() => setAt(null)}
      >
        {at !== null ? (
          <div data-i="">
            <EvidenceReader evidence={order} at={at} onAt={setAt} phone />
          </div>
        ) : null}
      </BottomSheet>
    </section>
  );
}

function CompareView({ older, newer }: { older: PhoneRound; newer: PhoneRound }) {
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
        <Lab x={t('phone.r.changed', { a: older.n, b: newer.n })}>{t('phone.r.delivered')}</Lab>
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
      <ComparePictures older={older} newer={newer} />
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

type Asking = { choice: MoveChoice; open: boolean };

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
  const work = worked.filter((sec) => !ofBranch(sec));
  const branchWork = worked.filter(ofBranch);
  const plain = handed.filter((f) => !f.long);
  const [pick, setPick] = useState<number | 'compare' | null>(null);
  const shown = pick === 'compare' ? null : (rounds.find((r) => r.n === pick) ?? rounds[0] ?? null);
  const newest = rounds[0];
  const before = rounds[1];
  // The one reading of what was delivered, the desk's too: where the newest round stands apart from
  // the rest, and the order of the parts' cards.
  const split = deliveredOf(rounds, item.evidence, item.turn, !!p.facts.question);
  const waits = item.turn === 'human' && !p.facts.question;
  const branchNotices = p.technicalNotices ?? 0;
  const cardOrder = deliveryOf({ item, type: p.type }).parts.map(({ entry }) => entry.id);

  // The files the person has opened in the reader, for Aprobar to say what is left unseen.
  const own = useOpened(item.id, app.session.canWrite);
  // The sheet reads the files opened from one place, and counts what is left unseen once: the desk's bar
  // and this dock say the same «N de M».
  const [seen, markSeen] = p.opened ?? own;
  const unseen = { unopened: p.bar?.unseen?.n ?? 0, total: p.bar?.unseen?.total ?? 0 };

  const [details, setDetails] = useState(false);
  // What was asked stands open when there is no round yet or the round before was answered with a
  // request of the person's: that is what the delivery is read against.
  const [request, setRequest] = useState(rounds.length === 0 || !!rounds[0]?.asked);
  const [linked, setLinked] = useState(false);

  // ---- the moves: Aprobar and Devolver docked; a note asked for in a sheet from below ----
  const dock = (p.mode === 'moves' || p.mode === 'pick') && app.session.canWrite;
  const sendback = plan.quiet.find((c) => c.kind === 'sendback' && !c.blocked);
  const severalBacks = plan.quiet.filter((c) => c.kind === 'sendback' && !c.blocked).length > 1;
  const primary = plan.primary && !plan.primary.blocked ? plan.primary : null;
  const picking = p.mode === 'pick' ? p.pick : undefined;
  // The other ways on, under Aprobar and Devolver as on the desk: a move to another step, such as
  // «Mover a Hecho». A Decisión at Diseñar could not be closed from the phone (P7-R2-3). Discarding
  // stays on the desk, as the phone's review always had it. Triage offers the same (otherMoves).
  const moreMoves = dock ? otherMoves(plan) : [];
  // Whether what is handed to an agent here is heard (P7-R2-9): said beside the move that does it.
  // Nothing of listening where the next step is Otea's or the person's (an approved item Otea could not
  // add to the project, or is retrying): no agent is next there.
  const heard =
    item.landingBy !== undefined && item.landingBy.by !== 'agent'
      ? null
      : hearing(app.agents, app.all, now, item.collection, assistantHere(app.assistant), item);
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
  const pickBtn = useRef<HTMLButtonElement>(null);
  // Opened from Triage to pick: the sheet opens as soon as the pick is known.
  useEffect(() => {
    if (picking && takePick(item.id)) setPickOpen(true);
  }, [picking, item.id]);
  const leave = notesDock(p.mode, app.session.canWrite) ? p.notes?.leave : undefined;
  // The dock keeps Aprobar when something holds it back: off, with the reason.
  const held = dock && !primary && plan.primary?.blocked ? plan.primary : null;
  const docked = (dock && (primary || sendback || picking || held)) || !!leave;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refusal, setRefused] = useState('');
  // Aprobar with a group short is asked once, here and in the reader (useCaution); its line shows
  // where a refusal does.
  const careful = useCaution(cautionKeyOf(item), p.caution);
  const refused = refusal || careful.line;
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

  const make = (c: MoveChoice, reason = '', made?: PickMade) => {
    const kind = c.deliver ? 'deliver' : c.move.closes === 'done' ? 'close' : c.kind;
    const choice = made
      ? { option: made.option, ...(made.comment ? { comment: made.comment } : {}) }
      : undefined;
    app
      .move(item.id, c.move.to, reason, toastOf(kind, item.title, word(c.move.to)), choice)
      .then(() => p.onClose())
      .catch((error: unknown) => setRefused(refusalOf(error, t('sheet.refused'))));
  };
  // Devolver from inside the reader does what it says, there: the item goes back with the comments
  // already left, and the page closes once it went. What it cannot do it says in the reader.
  const sendBackFromReader = async (c: MoveChoice, left: number): Promise<string | null> => {
    if ((p.notes?.review?.count ?? 0) + left === 0) return t('notes.back.needs');
    try {
      await app.move(
        item.id,
        c.move.to,
        '',
        toastOf('sendback', item.title, word(c.move.to)),
        undefined,
      );
    } catch (error) {
      return refusalOf(error, t('sheet.refused'));
    }
    p.onClose();
    return null;
  };
  const ask = (c: MoveChoice) => {
    setText('');
    setAsking({ choice: c, open: true });
  };
  // Keys held down and the clicks of a double-tap are no second press of a held move.
  const keys = useHeldKey();
  const how = (e: { detail: number }): PressHow => ({ detail: e.detail, held: keys.held() });
  const choose = (c: MoveChoice, by?: PressHow) => {
    const no = p.refuse?.(c);
    if (no) {
      setRefused(no);
      return;
    }
    // Held for a second press: its line stands in `careful.line`.
    if (careful.press(c, by)) return;
    if (c.move.reasonRequired || c.kind === 'sendback') ask(c);
    else make(c);
  };
  // Aprobar and Devolver from inside the reader, as the dock has them: the newest round only.
  const readerDecide: ReaderDecide | undefined =
    docked && dock && (primary || sendback) && newest
      ? {
          seen: newest.evidence.filter((e) => seen.has(e.id)).length,
          notice: p.notes?.review?.says,
          back: !sendback
            ? undefined
            : severalBacks
              ? { label: sendback.label, onClick: () => choose(sendback) }
              : {
                  label: t('notes.back.sendPlain'),
                  comments: p.notes?.review?.count ?? 0,
                  direct: true as const,
                  labelWith: (count: number) => t('notes.back.send', { count }),
                  onClick: (left: number) => sendBackFromReader(sendback, left),
                },
          approve: primary
            ? {
                label: primary.label,
                onClick: () => choose(primary),
                // Judged here, with the reader open; a press that passes is let through, as on the
                // desk: the move that follows the closing reader is this same press.
                hold: (how?: PressHow) => {
                  if (careful.press(primary, how) !== null) return true;
                  careful.letThrough(primary.move.to);
                  return false;
                },
              }
            : undefined,
          warn: careful.line || undefined,
          notices: (p.notices ?? []).map(({ text }) => text),
        }
      : undefined;
  // A send-back with your review's comments goes with them: words of its own are optional (P4-7).
  const bare = asking?.choice.kind === 'sendback' && !!p.notes?.review?.commented;
  const commentCount = p.notes?.review?.count ?? 0;
  const send = () => {
    if (!asking?.open || (!text.trim() && !bare)) return;
    setAsking({ ...asking, open: false });
    make(asking.choice, text.trim());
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
      // Discarding stays off the phone's review dock, a stuck item and one set aside (Retomar
      // and Reasignar only), but an item with an agent's question open can be discarded here as
      // on the desk: the question may be the very reason to drop it (D-9433f5).
      plan={p.mode === 'qa' ? plan : { ...plan, close: [] }}
      onDrop={p.mode === 'qa' ? p.onDrop : undefined}
      mode={p.mode}
      word={word}
      notesOpen={null}
      onNotes={() => undefined}
      back={p.back}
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
        <p className="standfirst" data-c>
          {p.stand}
        </p>
        {p.route}
        {p.blocked}
        {/* A question, a stuck item or one set aside: the action leads, as on the desk; the request and the
          checklists stand under it. */}
        {leadsWithActs ? actsNode : null}
        {p.request || shown?.asked ? (
          <Fold
            label={t('phone.r.request')}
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
          <CompareView older={before} newer={newest} />
        ) : shown ? (
          <RoundView
            r={shown}
            prior={rounds.find((r) => r.n === shown.n - 1)}
            newest={shown === newest}
            now={now}
            notes={leave ? undefined : p.notes}
            parts={parts}
            decide={shown === newest ? readerDecide : undefined}
            comment={shown === newest ? p.notes?.review?.reader : undefined}
            onSeen={markSeen}
            seen={seen}
            handed={shown === newest ? handed : undefined}
            gaps={shown === newest ? gaps : undefined}
            blind={blind}
            split={split}
            all={item.evidence}
            waits={waits}
            order={cardOrder}
          />
        ) : rounds.length === 0 && item.evidence.length ? (
          // Nothing handed in yet: what is attached so far is shown all the same, as on the desk.
          <section className="p-part" data-c>
            <Lab x={t('sheet.files', { count: distinctFiles(item.evidence) })}>
              {t('sheet.evidence')}
            </Lab>
            <Files
              evidence={item.evidence}
              parts={parts}
              order={cardOrder}
              onSeen={markSeen}
              seen={seen}
            />
          </section>
        ) : null}

        {item.responsive ? (
          <ResponsiveCard item={item.id} responsive={item.responsive} phone />
        ) : null}

        {work.length ? <Body id={item.id} sections={work} /> : null}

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
          label={t('phone.r.details')}
          summary={p.detailsSummary}
          open={details}
          onToggle={() => setDetails((v) => !v)}
        >
          {p.details}
        </Fold>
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
        ) : docked ? (
          <>
            {primary || picking ? (
              <ReviewNotices
                item={item.id}
                notices={(p.notices ?? []).filter((n) => n.key !== 'advice')}
                className="p-rvn"
              />
            ) : null}
            {/* What Aprobar does, in the page just above the dock: kept inside it, three lines of the
            sticky bar's quarter of the screen went to words that are read once. */}
            {!refused && says ? (
              <p className="p-says">
                {says.verb} <b>→ {says.state}</b> · {says.tail}
              </p>
            ) : null}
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
                  notices={(p.notices ?? []).filter((n) => n.key === 'advice')}
                  className="p-rvn p-rvn-dock"
                  holds
                />
              ) : null}
              {primary || picking || held ? (
                <BarStatus
                  item={item.id}
                  notes={p.bar?.notes}
                  required={p.bar?.required}
                  reason={held?.blocked}
                  unseen={primary || picking ? p.bar?.unseen : undefined}
                  asking={careful.line ? p.bar?.asking : undefined}
                  said={refused || undefined}
                  notices={p.notices ?? []}
                  extra={p.bar?.extra}
                />
              ) : null}
              <div className={(primary || picking || held) && sendback ? 'btns two' : 'btns'}>
                {sendback ? (
                  <button
                    ref={backBtn}
                    type="button"
                    className="btn quiet"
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
                    onClick={() => setPickOpen(true)}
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
              {(primary || picking) && unseen.unopened > 0 && !refused ? (
                <p className="hint unseen visually-hidden">
                  {t('phone.r.unopened', {
                    count: unseen.total,
                    n: unseen.unopened,
                    total: unseen.total,
                  })}
                </p>
              ) : null}
              {refused ? (
                <p className="hint warn visually-hidden" role="alert">
                  {refused}
                </p>
              ) : null}
              {/* Beside the moves the dock makes at once; Devolver says it in its own sheet. */}
              {!refused &&
              heard &&
              handsToAgent([primary, ...moreMoves, ...(picking?.ways ?? [])], oteaNext) ? (
                <Unheard className="hint unheard" hearing={heard} />
              ) : null}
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
            onClose={() => setPickOpen(false)}
          >
            <div data-i="">
              <PickForm
                pick={picking.pick}
                ways={picking.ways}
                onChoose={(way, made) => {
                  setPickOpen(false);
                  const no = p.refuse?.(way);
                  if (no) setRefused(no);
                  else make(way, '', made);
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
              />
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
              disabled={(!text.trim() && !bare && !voice.listening) || voice.closing}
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
