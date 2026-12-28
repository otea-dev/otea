import { type ReactNode, useContext, useLayoutEffect, useRef } from 'react';
import type { ItemChoice } from '../../../../src/core/board/choices.ts';
import { isClosed, positionOf } from '../../../../src/core/board/engine.ts';
import { attachFiles } from '../../api.ts';
import { EvidenceList } from '../../components/EvidenceList.tsx';
import { EvidenceGaps } from '../../components/evidence/EvidenceGaps.tsx';
import { EvidenceModule } from '../../components/evidence/EvidenceModule.tsx';
import { isFreed } from '../../components/evidence/Freed.tsx';
import { ItemReview } from '../../components/evidence/item-evidence.ts';
import { Pic } from '../../components/evidence/Pic.tsx';
import { MarkNotes } from '../../components/mark/MarkNotes.tsx';
import { MarksSeen } from '../../components/mark/MarksSeen.tsx';
import { StoredMark } from '../../components/mark/StoredMark.tsx';
import { OptionsModule } from '../../components/OptionsModule.tsx';
import { RoundsModule } from '../../components/RoundsModule.tsx';
import { agoText } from '../../derive/when.ts';
import { evidenceOf, latestFirst, leftovers, moduleTitle } from '../../evidence.ts';
import { useFileUrl } from '../../evidence-files.ts';
import { t } from '../../i18n/i18n.ts';
import { type DetailBlock, detailBlocks, slotData } from '../../item-types.ts';
import { announce, Button, cleared, toast } from '../../kit/index.ts';
import { moduleFor } from '../../modules/registry.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import type { BoardRounds } from '../../rounds.ts';
import type { Evidence, ItemView, LayoutEntry, TypeView } from '../../types.ts';
import type { EvidenceGaps as Gaps } from './board-item.ts';
import type { Facts } from './facts.ts';
import { distinctFiles } from './phone-review.ts';
import { progressAfter } from './progress-after.ts';
import { Structure } from './Structure.tsx';
import { TechDetails } from './TechDetails.tsx';

// The body (SPEC §10.3, mock:2740-2749): sections over hairlines, each named in its margin: what the
// agent says, your notes, what you answered, the type's layout (its fields, options), the evidence,
// the rounds, the structure. When the item changes, sections are diffed by key: unchanged ones stay,
// added ones unroll, removed ones collapse (mock:3165-3178).

export type Sec = { key: string; node: ReactNode };

const agoOf = (_item: ItemView, at: string, now: number) => agoText(at, now);

export function Note({
  k,
  label,
  aside,
  text,
  mine,
  fresh,
  guide,
}: {
  k: string;
  label: string;
  aside: string;
  text: string;
  mine?: boolean;
  // «new in round 3»: said of the note the person has not read yet.
  fresh?: string | undefined;
  // What the on-screen guide lights, where one does.
  guide?: string | undefined;
}) {
  return (
    <section className={mine ? 'note mine' : 'note'} data-key={k} data-guide={guide}>
      <div className="margin-label">
        {label}
        <span>{aside}</span>
        {fresh ? <span className="new-tag">{fresh}</span> : null}
      </div>
      <blockquote>{text}</blockquote>
    </section>
  );
}

export function Plain({
  k,
  label,
  aside,
  children,
  className = 'd-sec',
}: {
  k: string;
  label: string;
  aside?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className} data-key={k}>
      <div className="margin-label">
        {label}
        {aside ? <span>{aside}</span> : null}
      </div>
      <div className="d-body">{children}</div>
    </section>
  );
}

// Moves the field sections of the parts the step in view hands off ahead of the other field
// sections, in the slots those occupy: the sections of any other kind stay where they are.
function putHandedFirst(out: Sec[], rounds: BoardRounds): void {
  const step =
    rounds.step === undefined ? undefined : rounds.def.steps.find((s) => s.id === rounds.step);
  if (!step) return;
  // A field's section is keyed by the name the type gives it: a board's fields go by their part's
  // id (the desk shows the part's name as the label), a plainer type's by the name itself.
  const handed = new Set(
    step.hand.flatMap(({ ref }) => {
      const name = rounds.def.parts[ref]?.name;
      return name === undefined ? [`f:${ref}`] : [`f:${ref}`, `f:${name}`];
    }),
  );
  const slots = out.flatMap(({ key }, at) => (key.startsWith('f:') ? [at] : []));
  const fields = slots.map((at) => out[at]).filter((sec): sec is Sec => sec !== undefined);
  const ordered = [
    ...fields.filter(({ key }) => handed.has(key)),
    ...fields.filter(({ key }) => !handed.has(key)),
  ];
  slots.forEach((at, i) => {
    const sec = ordered[i];
    if (sec) out[at] = sec;
  });
}

function inReview(state: string): boolean {
  const at = positionOf(state);
  return !isClosed(at) && at.phase === 'review';
}

// A diff over this many bytes of the largest file of a module (about a thousand lines) is big: it
// folds under review, never when it is the small change a person reads at once.
export const BIG_DIFF_BYTES = 40_000;

function isBigDiff(evidence: readonly Evidence[], entry: LayoutEntry): boolean {
  return evidenceOf(evidence, entry).some(({ size }) => size > BIG_DIFF_BYTES);
}

export function bodySections(o: {
  item: ItemView;
  type: TypeView | undefined;
  facts: Facts;
  canWrite: boolean;
  now: number;
  // A review in plain words: the pictures come first, and the diff, the logs and the files are
  // folded behind «Detalles técnicos» (field study 4: the code came before the screenshots).
  plain?: boolean;
  // Opens the reader, at a file or at the round's first.
  onRead?: ((id?: number) => void) | undefined;
  // After a send-back, while the newest round waits for your verdict: only this round's files
  // (`current`, by evidence id) stand in the open part, counted `fresh`; every other file (the
  // earlier rounds', another step's, the ones you attached) folds under the evidence, `others` being
  // the contents of those not already in this round, so fresh + others = all. `n` is the round's
  // number, said on the agent's note as new.
  round?:
    | {
        n: number;
        current: ReadonlySet<number>;
        fresh: number;
        others: number;
        all: number;
        // The words that stand at the top of the page, so Rounds does not say them again.
        above: readonly string[];
      }
    | undefined;
  // On a Studio board: the long texts it shows as options side by side, the notes of each round
  // (drawn after the deliverable, with Rondas), and its own sections (Partes,
  // Enlaces) in place of Structure.
  board?:
    | {
        options: ReadonlySet<string>;
        // The option you picked last of those options, with your comment; `picking` while you
        // pick one as you approve (the rounds then draw no verdict of their own).
        chosen?: ItemChoice | undefined;
        picking?: boolean;
        rounds: ReactNode;
        roundsAfter: boolean;
        sections: Sec[];
        // The board and the step whose rounds the rail shows (the one the item is on unless
        // another was unfolded in Rondas), as the step engine counts them; that step's name when
        // the item went through several.
        steps: BoardRounds;
        railName?: string | undefined;
        // How many of the person's notes are on each piece of evidence, by its id.
        noted?: ReadonlyMap<number, number> | undefined;
        // What the step asks of its evidence: only the parts with content are drawn, a required
        // one still empty in red, and one quiet line says which optional ones are not provided.
        gaps?: Gaps | undefined;
      }
    | undefined;
}): Sec[] {
  const { item, type, facts, canWrite, now, board, onRead, plain = false, round } = o;
  let roundsDrawn = false;
  const out: Sec[] = [];
  // Only the files of this round stand in the page; all the rest folds, said by its words.
  const here = round ? item.evidence.filter(({ id }) => round.current.has(id)) : item.evidence;
  const before = round ? item.evidence.filter(({ id }) => !round.current.has(id)) : [];
  const earlier: ReactNode[] = [];
  const agent = facts.handed?.agent ?? facts.agent ?? '';
  // What the agent said as it handed in: a board keeps it as the handoff's note, else its reason.
  const said = facts.handed?.note || facts.handed?.reason;
  if (facts.handed && said && !facts.question)
    out.push({
      key: 'say',
      node: (
        <Note
          k="say"
          label={t('sheet.says', { agent })}
          aside={
            facts.handed.amendedAt
              ? t('sheet.says.amended', { ago: agoOf(item, facts.handed.amendedAt, now) })
              : agoOf(item, facts.handed.at, now)
          }
          text={said}
          fresh={round && round.n > 1 ? t('phone.r.newIn', { n: round.n }) : undefined}
        />
      ),
    });
  // What its holder left for whoever takes it over: its words under its name, never Otea's.
  if (item.progress)
    out.push({
      key: 'progress',
      node: (
        <Note
          k="progress"
          guide="progress"
          label={t('sheet.progress', { agent: item.progress.by })}
          aside={[agoOf(item, item.progress.at, now), progressAfter(item.progress)]
            .filter(Boolean)
            .join(' · ')}
          text={item.progress.text}
        />
      ),
    });
  if (facts.mine && item.turn === 'human')
    out.push({
      key: 'mine',
      node: (
        <Note
          k="mine"
          mine
          label={t('sheet.mine')}
          aside={t('sheet.round', { n: facts.mine.round })}
          text={facts.mine.reason}
        />
      ),
    });
  // What you answered the agent while it did the round you review: next to the work it shaped.
  if (facts.answers?.length && item.turn === 'human')
    out.push({
      key: 'answers',
      node: (
        <section className="note qa-answers" data-key="answers">
          <div className="margin-label">
            {t('sheet.answers')}
            <span>{t('sheet.answersTo', { agent: facts.answers[0]?.agent ?? '' })}</span>
          </div>
          <dl>
            {facts.answers.map((a, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: answers keep their order
              <div key={i}>
                <dt>{a.question}</dt>
                <dd>{a.delegated ? t('sheet.qa.delegated') : a.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      ),
    });
  const asked = facts.answered?.asked;
  if (asked && item.turn !== 'human')
    out.push({
      key: 'asked',
      node: (
        <Note
          k="asked"
          label={t('sheet.asked', { agent: asked.agent })}
          aside=""
          text={asked.text}
        />
      ),
    });
  if (facts.answered && item.turn !== 'human')
    out.push({
      key: 'answer',
      node: (
        <Note
          k="answer"
          mine
          label={t(facts.answered.via ? 'sheet.answeredInChat' : 'sheet.answered')}
          aside={
            facts.answered.via
              ? `${agoOf(item, facts.answered.at, now)} · ${t('sheet.notedBy', { via: facts.answered.via })}`
              : agoOf(item, facts.answered.at, now)
          }
          text={facts.answered.delegated ? t('sheet.qa.delegated') : facts.answered.reason}
        />
      ),
    });

  const { head, primary, sections } = detailBlocks(type, item.fields);
  // A board's item waiting for your review.
  const reviewing = !!board && item.turn === 'human' && inReview(item.state);
  const evidence: ReactNode[] = [];
  // The pictures and recordings of a delivery under review, drawn before the rest.
  const pictures: ReactNode[] = [];
  // What only code readers use, when the review is plain.
  const technical: ReactNode[] = [];
  // The parts with files in it, for the evidence to say where they are (D-f4f333).
  const folded: string[] = [];
  // Rondas come after the deliverable, wherever the layout places them: what was handed in is
  // what the person reads first, as on the phone.
  const rounds: Sec[] = [];
  const loose = leftovers(type, here);
  const looseBefore = leftovers(type, before);
  const fieldSecs = (block: DetailBlock, i: number, label?: string): Sec[] => {
    if (block.kind === 'fields')
      return block.values
        .filter((v) => v.value !== '' && v.field.module === 'markdown')
        .map((v) => {
          const { Detail } = moduleFor(v.field.module);
          const k = `f:${v.field.name}`;
          if (board?.options.has(v.field.name))
            return {
              key: k,
              node: (
                <Plain
                  k={k}
                  label={label && block.values.length === 1 ? label : v.label}
                  className="d-sec mod"
                >
                  <OptionsModule
                    slot={slotData(v.at)}
                    item={item}
                    entry={{ module: 'options', label: v.label }}
                    field={v.field.name}
                    sideBySide
                    chosen={board.chosen}
                  />
                </Plain>
              ),
            };
          return {
            key: k,
            node: (
              <Plain
                k={k}
                label={label && block.values.length === 1 ? label : v.label}
                className="d-sec field"
              >
                <div {...slotData(v.at)}>
                  <Detail field={v.field} value={v.value} />
                </div>
              </Plain>
            ),
          };
        });
    if (block.kind === 'reserved' && type) {
      const k = `r:${block.entry.module}:${i}`;
      if (block.entry.module === 'rounds') {
        roundsDrawn = true;
        rounds.push({
          key: k,
          node: (
            <Plain k={k} label={label ?? t('rounds.title')} className="d-sec mod">
              {board?.rounds}
              <RoundsModule
                key={board?.steps.step}
                told={!!board?.rounds}
                slot={slotData(block.at)}
                item={item}
                type={type}
                entry={block.entry}
                canWrite={canWrite}
                quiet={!!board}
                // On a board the page's own Devolver and Aprobar decide: a second note box here
                // left the top «Enviar» disabled with words typed below (P4-R2-9).
                noVerdict={!!board}
                above={round?.above}
                {...(board ? { board: board.steps, stepName: board.railName } : {})}
              />
            </Plain>
          ),
        });
        return [];
      }
      if (block.entry.module === 'options')
        return [
          {
            key: k,
            node: (
              <Plain k={k} label={label ?? t('options.title')} className="d-sec mod">
                <OptionsModule slot={slotData(block.at)} item={item} entry={block.entry} />
              </Plain>
            ),
          },
        ];
      return [];
    }
    if (block.kind === 'module') {
      const gaps = board?.gaps;
      const empty = evidenceOf(item.evidence, block.entry).length === 0;
      const asked = gaps?.required.some(({ ref }) => ref === block.entry.id) === true;
      // On a board, a part nothing was attached to is drawn only when the step requires it.
      if (gaps && empty && !asked) return [];
      // Nothing of this round in the part, but something in the rounds before: it stands in the fold
      // of earlier rounds, never as an empty (or «required») well that reads as if nothing was ever
      // attached.
      const heldBefore = before.length > 0 && evidenceOf(before, block.entry).length > 0;
      if (heldBefore)
        earlier.push(
          <EvidenceModule
            key={`e:${block.entry.id}`}
            slot={slotData(block.at)}
            entry={block.entry}
            evidence={before}
            canWrite={canWrite}
            {...(board?.noted ? { noted: board.noted } : {})}
            onRead={undefined}
          />,
        );
      if (heldBefore && evidenceOf(here, block.entry).length === 0) {
        // A part the board requires, met only by an earlier round, says so where it stands: this
        // round brought none, the last is from round N, and the way to it. What counts as met is the
        // board's reading of every file, unchanged.
        if (asked || (block.entry.id !== undefined && gaps?.asking?.includes(block.entry.id)))
          evidence.push(
            <NoneThisRound
              key={`none:${block.entry.id}`}
              entry={block.entry}
              files={evidenceOf(before, block.entry)}
            />,
          );
        return [];
      }
      // Pictures and recordings are what a person judges; the rest is for reading code.
      const shown = plain && !['images', 'recording'].includes(block.entry.module);
      // A big diff under review (a whole data file among it) is folded below, one tap away: what the
      // agent said and what changed lead (D-f4a538).
      const big = reviewing && block.entry.module === 'diff' && isBigDiff(here, block.entry);
      if ((shown || big) && !empty) folded.push(moduleTitle(block.entry));
      // Under review the result leads: the pictures and recordings stand before the diff and the
      // logs, whatever order the layout lists them in (rc16 D-ec1c15, D-fbb310).
      const result = reviewing && ['images', 'recording'].includes(block.entry.module);
      (shown || big ? technical : result ? pictures : evidence).push(
        <EvidenceModule
          key={`m:${block.entry.id}`}
          slot={slotData(block.at)}
          entry={asked ? { ...block.entry, required: true } : block.entry}
          evidence={here}
          canWrite={canWrite}
          {...(board?.noted ? { noted: board.noted } : {})}
          onRead={onRead}
        />,
      );
      return [];
    }
    if (block.kind === 'evidence' && looseBefore.length > 0)
      earlier.push(<EvidenceList key="loose-before" evidence={looseBefore} canWrite={canWrite} />);
    if (block.kind === 'evidence' && loose.length > 0) {
      const images = canWrite ? loose.filter((e) => e.kind === 'image' && !isFreed(e)) : [];
      const rest = loose.filter((e) => !images.includes(e));
      if (images.length)
        (reviewing ? pictures : evidence).push(<Figures key="figs" images={images} />);
      if (rest.length)
        (plain ? technical : evidence).push(
          <EvidenceList key="loose" evidence={rest} canWrite={canWrite} />,
        );
    }
    return [];
  };
  // A board may keep a long text at the top of its layout (what the person wants, in the Changes
  // board): it is read whole, before the rest, never a cell of the details.
  if (board) out.push(...fieldSecs({ kind: 'fields', values: head }, -1));
  primary.forEach((b, i) => {
    out.push(...fieldSecs(b, i));
  });
  for (const s of sections ?? [])
    s.blocks.forEach((b, i) => {
      out.push(...fieldSecs(b, 100 * (s.index + 1) + i, s.title));
    });
  // What the step under review handed in reads first; what was settled in an earlier step follows
  // (the draft, not the approved outline above it).
  if (board) putHandedFirst(out, board.steps);
  if (board?.rounds && board.roundsAfter && !roundsDrawn)
    rounds.push({
      key: 'r:notes',
      node: (
        <Plain k="r:notes" label={t('bi.rounds.title')} className="d-sec mod">
          {board.rounds}
        </Plain>
      ),
    });
  const count = item.evidence.length;
  const folds = round !== undefined && before.length > 0;
  // One count, the one the line beside Aprobar uses (distinctFiles): this round's files and every
  // file there is, once the earlier rounds fold.
  // The files of a Width Lens run are the Responsive card's, not the item's own list: where that is
  // all this round brought, the count says so instead of «none» or a dash.
  const inCard = item.responsive?.current === true;
  const counted =
    inCard && (count === 0 || (round && folds && round.fresh === 0))
      ? t('sheet.files.inCard')
      : round && folds
        ? round.fresh > 0
          ? t('sheet.files.round', { count: round.fresh, all: round.all })
          : t('sheet.files.noneRound', { all: round.all })
        : count
          ? t('sheet.files', { count: distinctFiles(item.evidence) })
          : '—';
  out.push({
    key: 'evidence',
    node: (
      <section className="evidence" data-key="evidence">
        <div className="margin-label">
          {t('sheet.evidence')}
          <span>{counted}</span>
          {onRead && canWrite && count ? (
            <Button size="sm" variant="text" className="ev-read-all" onClick={() => onRead()}>
              {t('evidence.reader.open')}
            </Button>
          ) : null}
          {canWrite && item.turn !== 'none' ? <AttachFile id={item.id} /> : null}
        </div>
        {pictures.length ||
        evidence.length ||
        technical.length ||
        earlier.length ||
        (board?.gaps?.groups.length ?? 0) + (board?.gaps?.optional.length ?? 0) ? (
          <div className="evs">
            {round && round.fresh === 0 && folds && !inCard ? (
              <p className="noev">{t('evidence.noneRound')}</p>
            ) : null}
            {pictures}
            {evidence}
            {technical.length ? <TechDetails>{technical}</TechDetails> : null}
            {board?.gaps ? <EvidenceGaps gaps={board.gaps} folded={folded} /> : null}
            {earlier.length ? (
              <details className="tech ev-earlier" data-c>
                <summary>
                  <span>{t('evidence.earlier', { count: round?.others ?? 0 })}</span>
                </summary>
                <div className="tech-body">{earlier}</div>
              </details>
            ) : null}
          </div>
        ) : (
          <p className="noev">{t(inCard ? 'sheet.evidence.inCard' : 'sheet.noEvidence')}</p>
        )}
      </section>
    ),
  });
  out.push(...rounds);
  if (board) out.push(...board.sections);
  else out.push({ key: 'structure', node: <Structure item={item} /> });
  return out;
}

// A part the board requires that only an earlier round met: it says so where it stands, in the round
// of its last file, with a button that opens the fold of earlier files at it.
function NoneThisRound({ entry, files }: { entry: LayoutEntry; files: readonly Evidence[] }) {
  const { roundOf } = useContext(ItemReview);
  const last = latestFirst(files)[0];
  const n = last ? roundOf?.get(last.id) : undefined;
  const open = (button: HTMLElement) => {
    const fold = button.closest('.evs')?.querySelector<HTMLDetailsElement>('details.ev-earlier');
    if (!fold) return;
    fold.open = true;
    const there = fold.querySelector(`[aria-labelledby="evidence-${entry.id}"]`) ?? fold;
    there.scrollIntoView({ block: 'nearest' });
  };
  return (
    <section className="ev-module ev-none-round" data-module={entry.module} data-none-round="">
      <header className="ev-head">
        <h2 className="t-label">{moduleTitle(entry)}</h2>
      </header>
      <p className="noev">
        {n === undefined ? t('evidence.noneThisRoundElse') : t('evidence.noneThisRound', { n })}{' '}
        <Button size="sm" variant="text" onClick={(e) => open(e.currentTarget)}>
          {t('evidence.noneThisRoundOpen')}
        </Button>
      </p>
    </section>
  );
}

// The person adds a file to the item as it stands (ONB-18): a screenshot of what is wrong before a
// send-back, a log to go with a note. On a board it stays with the item, outside the parts the
// agents hand; the agent sees it in show among the other files.
// `camera`: the phone's second button, which opens the camera straight away.
// `onFiles`: the surface sends them itself and says what became of them (the phone, PhoneAttach).
export function AttachFile({
  id,
  camera = false,
  onFiles,
  disabled = false,
}: {
  id: string;
  camera?: boolean;
  onFiles?: (files: File[]) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const send = (list: FileList | null) => {
    const files = [...(list ?? [])];
    if (input.current) input.current.value = '';
    if (files.length === 0) return;
    if (onFiles) {
      onFiles(files);
      return;
    }
    attachFiles(id, files).then(
      () => {
        // The file stands in the item's Evidence: only a reader of the screen is told.
        announce(t('sheet.attached', { count: files.length, file: files[0]?.name ?? '', id }));
        cleared(`attach:${id}`);
      },
      (error: unknown) =>
        toast({
          msg: t('sheet.attachFailed', { why: error instanceof Error ? error.message : '' }),
          id,
          fail: `attach:${id}`,
        }),
    );
  };
  return (
    <>
      <Button
        size="sm"
        variant="text"
        className="ev-attach"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {t(camera ? 'phone.capture.photo' : 'sheet.attach')}
      </Button>
      <input
        ref={input}
        type="file"
        {...(camera ? { accept: 'image/*', capture: 'environment' as const } : { multiple: true })}
        hidden
        onChange={(event) => send(event.currentTarget.files)}
      />
    </>
  );
}

// Images no module draws, as figures: before and after side by side, a caption led by its kicker.
function Figures({ images }: { images: Evidence[] }) {
  const url = useFileUrl();
  const pair = (role: Evidence['role']) => latestFirst(images.filter((e) => e.role === role))[0];
  const before = pair('before');
  const after = pair('after');
  const shown = before && after ? [before, after] : latestFirst(images).slice(0, 4);
  const kicker = (e: Evidence) =>
    t(
      e.role === 'before'
        ? 'evidence.before'
        : e.role === 'after'
          ? 'evidence.after'
          : 'evidence.image',
    );
  return (
    <div className={shown.length === 1 ? 'figs one' : 'figs'}>
      {shown.map((e) => (
        <figure key={e.id}>
          <Pic
            src={url(e)}
            opens={url(e)}
            alt={e.caption ?? e.filename}
            name={e.filename}
            loading="lazy"
          />
          <StoredMark evidence={e} />
          <figcaption>
            <b>{kicker(e)}</b>
            {e.caption ?? e.filename}
          </figcaption>
          {e.marks ? <MarkNotes marks={e.marks} name={e.filename} /> : null}
          <MarksSeen evidence={e} />
        </figure>
      ))}
    </div>
  );
}

// Sections diffed by key: on a change, added ones unroll and removed ones collapse.
export function Body({
  id,
  sections,
  area = 'main',
}: {
  id: string;
  sections: Sec[];
  // `said`: what the agent said, which leads the page above the metadata.
  area?: 'main' | 'said';
}) {
  const host = useRef<HTMLDivElement>(null);
  const was = useRef<{ id: string; keys: string[]; els: Map<string, Element> } | null>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const els = new Map(
      [...el.querySelectorAll(':scope > section[data-key]')].map((s) => [
        (s as HTMLElement).dataset.key ?? '',
        s,
      ]),
    );
    const keys = sections.map((s) => s.key);
    const before = was.current;
    // React is done with a removed section's node: it is laid back in place while it collapses.
    was.current = { id, keys, els };
    if (!before || before.id !== id || reduced()) return;
    for (const k of keys) {
      if (before.keys.includes(k)) continue;
      els.get(k)?.animate(
        [
          { clipPath: 'inset(0px 0px 100% 0px)', transform: 'translateY(-8px)', opacity: 0 },
          { clipPath: 'inset(0px 0px 0px 0px)', transform: 'none', opacity: 1 },
        ],
        { duration: 440, delay: 80, easing: C.settle, fill: 'backwards' },
      );
    }
    before.keys.forEach((k, i) => {
      if (keys.includes(k)) return;
      const ghost = before.els.get(k) as HTMLElement | undefined;
      if (!ghost) return;
      const after = before.keys
        .slice(0, i)
        .reverse()
        .map((p) => els.get(p))
        .find(Boolean);
      if (after) after.after(ghost);
      else el.prepend(ghost);
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('inert', '');
      const hh = ghost.offsetHeight;
      ghost
        .animate(
          [
            { opacity: 1, maxHeight: `${hh}px`, overflow: 'hidden' },
            {
              opacity: 0,
              maxHeight: '0px',
              marginTop: '0px',
              paddingTop: '0px',
              overflow: 'hidden',
            },
          ],
          { duration: 440, easing: C.settle, fill: 'forwards' },
        )
        .finished.then(
          () => ghost.remove(),
          () => ghost.remove(),
        );
    });
  });
  return (
    <div className={area === 'said' ? 'd-said' : 'd-main'} data-c ref={host}>
      {sections.map((s) => (
        <SecSlot key={s.key}>{s.node}</SecSlot>
      ))}
    </div>
  );
}

function SecSlot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
