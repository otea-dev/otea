import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { parseDiff } from '../../../../../src/core/diff.ts';
import { EvidenceGaps } from '../../../components/evidence/EvidenceGaps.tsx';
import { EvidenceModule } from '../../../components/evidence/EvidenceModule.tsx';
import { Freed, freedWords, isFreed } from '../../../components/evidence/Freed.tsx';
import { ItemReview } from '../../../components/evidence/item-evidence.ts';
import { Thumb as SmallPicture } from '../../../components/evidence/Pic.tsx';
import { latestFirst } from '../../../evidence.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import { t } from '../../../i18n/i18n.ts';
import { TypeIcon } from '../../../icons/TypeIcon.tsx';
import { slotData } from '../../../item-types.ts';
import { Button } from '../../../kit/index.ts';
import type { Evidence } from '../../../types.ts';
import { AttachFile } from '../Body.tsx';
import type { EvidenceGaps as Gaps } from '../board-item.ts';
import { distinctFiles } from '../phone-review.ts';
import type { Delivery, DeliveryPart } from './parts.ts';

// «What was delivered», as a summary: one card per part the agent handed in, each with a clear title,
// what changed since the last round and a small preview that opens the reader. The whole part, as the
// page has always drawn it, is one tap away («View here»), so nothing of it is lost.

type Marks = ReadonlyMap<number, 'new' | 'changed' | 'same'>;

const ICON: Record<string, string> = {
  images: 'image',
  recording: 'film',
  diagram: 'diagram',
  files: 'doc',
  log: 'terminal',
  diff: 'code',
};

// The text of a file, read once: a log's first lines, a document's first words, a diff's files.
const texts = new Map<number, Promise<string>>();
function useText(file: Evidence | undefined): string | null {
  const url = useFileUrl();
  const [text, setText] = useState<{ id: number; value: string } | null>(null);
  const id = file?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once for this file
  useEffect(() => {
    if (!file || id === undefined) return;
    let live = true;
    let read = texts.get(id);
    if (!read) {
      read = fetch(url(file)).then((r) => (r.ok ? r.text() : ''));
      texts.set(id, read);
    }
    read.then(
      (value) => live && setText({ id, value }),
      () => live && setText({ id, value: '' }),
    );
    return () => {
      live = false;
    };
  }, [id]);
  return text && text.id === id ? text.value : null;
}

// What changed in a part, said once in its header.
function Mark({ mark }: { mark: 'new' | 'changed' | 'same' | undefined }) {
  if (!mark) return null;
  const word =
    mark === 'new' ? 'iv2.markNew' : mark === 'changed' ? 'iv2.markChanged' : 'iv2.markSame';
  return <span className={`iv2-mark ${mark}`}>{t(word)}</span>;
}

// What changed in a file since the round before: the page's one mark for a file (`ev-mk`); a file
// that came back the same says nothing.
function FileMark({ mark }: { mark: 'new' | 'changed' | 'same' | undefined }) {
  if (mark !== 'new' && mark !== 'changed') return null;
  return (
    <span className={`ev-mk ${mark}`}>
      {t(mark === 'new' ? 'phone.r.new' : 'phone.r.changedFile')}
    </span>
  );
}

function Thumb({
  file,
  label,
  mark,
  onOpen,
}: {
  file: Evidence;
  label?: string | undefined;
  mark: 'new' | 'changed' | 'same' | undefined;
  onOpen?: (() => void) | undefined;
}) {
  const url = useFileUrl();
  const picture = (
    <SmallPicture src={url(file)} name={file.filename} alt={file.caption ?? file.filename} />
  );
  return (
    <figure className="iv2-th" data-ev-ids={file.id}>
      {onOpen ? (
        <button
          type="button"
          className="iv2-th-pic"
          aria-label={t('iv2.openFile', { name: file.filename })}
          onClick={onOpen}
        >
          {picture}
        </button>
      ) : (
        <div className="iv2-th-pic">{picture}</div>
      )}
      <figcaption>
        {label ? <b>{label}</b> : null}
        <span className="iv2-fn">{file.filename}</span>
        <FileMark mark={mark} />
      </figcaption>
    </figure>
  );
}

const SHOWN = 4;

function Images({ part, marks, onRead }: PreviewProps) {
  const pair = (role: Evidence['role']) => latestFirst(part.here.filter((e) => e.role === role))[0];
  const before = pair('before');
  const after = pair('after');
  const all = latestFirst(part.here);
  const shown = before && after ? [before, after] : all.slice(0, SHOWN);
  const rest = all.length - shown.length;
  return (
    <div className="iv2-thumbs">
      {shown.map((e) => (
        <Thumb
          key={e.id}
          file={e}
          label={
            before && after && (e.id === before.id || e.id === after.id)
              ? t(e.id === before.id ? 'evidence.before' : 'evidence.after')
              : undefined
          }
          mark={marks.get(e.id)}
          onOpen={onRead ? () => onRead(e.id) : undefined}
        />
      ))}
      {rest > 0 ? (
        <button type="button" className="iv2-morebtn" onClick={() => onRead?.(shown[0]?.id)}>
          {t('iv2.more', { count: rest })}
        </button>
      ) : null}
    </div>
  );
}

function Diff({ part, marks, onRead }: PreviewProps) {
  const files = latestFirst(part.here);
  const first = files[0];
  const text = useText(first);
  const parsed = text ? parseDiff(text) : null;
  const add = parsed?.reduce((n, f) => n + f.additions, 0) ?? 0;
  const del = parsed?.reduce((n, f) => n + f.deletions, 0) ?? 0;
  return (
    <div className="iv2-rows">
      {parsed && parsed.length > 0 ? (
        <>
          <p className="iv2-stat mono">{t('iv2.diffStat', { count: parsed.length, add, del })}</p>
          <ul className="iv2-files">
            {parsed.slice(0, SHOWN).map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  onClick={() => onRead?.(first?.id)}
                  aria-label={t('iv2.openFile', { name: f.path })}
                >
                  <span className="iv2-path mono">{f.path}</span>
                  <span className="iv2-pm mono">
                    <i className="p">+{f.additions}</i> <i className="m">−{f.deletions}</i>
                  </span>
                </button>
              </li>
            ))}
            {parsed.length > SHOWN ? (
              <li className="iv2-restline">{t('iv2.more', { count: parsed.length - SHOWN })}</li>
            ) : null}
          </ul>
        </>
      ) : null}
      <Names
        files={files}
        marks={marks}
        onRead={onRead}
        quiet={parsed !== null && parsed.length > 0}
      />
    </div>
  );
}

// The files by name, each its own tap: a diff already summed up lists only its marks.
function Names({
  files,
  marks,
  onRead,
  quiet = false,
}: {
  files: Evidence[];
  marks: Marks;
  onRead: PreviewProps['onRead'];
  quiet?: boolean;
}) {
  return (
    <ul className={quiet ? 'iv2-names quiet' : 'iv2-names'}>
      {files.slice(0, SHOWN).map((e) => (
        <li key={e.id} data-ev-ids={e.id}>
          <button type="button" onClick={() => onRead?.(e.id)}>
            <span className="iv2-fn mono">{e.filename}</span>
          </button>
          <FileMark mark={marks.get(e.id)} />
        </li>
      ))}
      {files.length > SHOWN ? (
        <li className="iv2-restline">{t('iv2.more', { count: files.length - SHOWN })}</li>
      ) : null}
    </ul>
  );
}

function Log({ part, marks, onRead }: PreviewProps) {
  const files = latestFirst(part.here);
  const text = useText(files[0]);
  const lines = text ? text.split('\n').filter((line) => line.trim() !== '') : [];
  return (
    <div className="iv2-rows">
      {lines.length > 0 ? (
        <button type="button" className="iv2-snip mono" onClick={() => onRead?.(files[0]?.id)}>
          <span className="iv2-snip-t">{lines.slice(0, 3).join('\n')}</span>
        </button>
      ) : null}
      <p className="iv2-stat mono">
        {lines.length > 0 ? `${t('iv2.lines', { count: lines.length })}` : t('iv2.noPreview')}
      </p>
      <Names files={files} marks={marks} onRead={onRead} quiet />
    </div>
  );
}

// A document's first words: its heading, when it opens with one, apart from the paragraph after it.
function opening(text: string): { heading: string; paragraph: string } {
  const plain = (s: string) =>
    s
      .replace(/^\s*#+\s*/gm, '')
      .replace(/[*_`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const from = text.trimStart();
  const first = from.split('\n', 1)[0] ?? '';
  const heading = /^#+\s/.test(first) ? plain(first) : '';
  const rest = heading ? from.slice(first.length) : from;
  const paragraph =
    rest
      .split(/\n\s*\n/)
      .map(plain)
      .find(Boolean) ?? '';
  return { heading, paragraph };
}

function Doc({ part, marks, onRead }: PreviewProps) {
  const files = latestFirst(part.here);
  const text = useText(files[0]);
  // Only prose has an opening: a table's or a diagram's lines run together would say something else.
  const prose = /\.(md|markdown|txt)$/i.test(files[0]?.filename ?? '');
  const { heading, paragraph } = opening(prose ? (text ?? '') : '');
  return (
    <div className="iv2-rows">
      {heading || paragraph ? (
        <button type="button" className="iv2-snip prose" onClick={() => onRead?.(files[0]?.id)}>
          {heading ? <span className="iv2-snip-h">{heading}</span> : null}
          {paragraph ? <span className="iv2-snip-t">{paragraph}</span> : null}
        </button>
      ) : null}
      <Names files={files} marks={marks} onRead={onRead} />
    </div>
  );
}

type PreviewProps = {
  part: DeliveryPart;
  marks: Marks;
  onRead: ((id?: number) => void) | undefined;
};

// What was freed to save space says so in its place, as everywhere else; the preview draws (and reads)
// only what is still there.
function Preview(props: PreviewProps) {
  const gone = latestFirst(props.part.here.filter(isFreed));
  const live = props.part.here.filter((e) => !isFreed(e));
  return (
    <>
      {gone.map((file) => (
        <Freed key={file.id} evidence={file} />
      ))}
      <Live {...props} part={{ ...props.part, here: live }} />
    </>
  );
}

function Live(props: PreviewProps) {
  const { module } = props.part.entry;
  if (props.part.here.length === 0) return null;
  if (module === 'images') return <Images {...props} />;
  if (module === 'diff') return <Diff {...props} />;
  if (module === 'log') return <Log {...props} />;
  if (module === 'files' || module === 'diagram') return <Doc {...props} />;
  return <Names files={latestFirst(props.part.here)} marks={props.marks} onRead={props.onRead} />;
}

// The part's mark: what changed in it since the round before.
function markOf(part: DeliveryPart, marks: Marks): 'new' | 'changed' | 'same' | undefined {
  if (marks.size === 0) return undefined;
  const own = part.here.map((e) => marks.get(e.id)).filter(Boolean);
  if (own.includes('changed')) return 'changed';
  if (own.includes('new')) return 'new';
  return own.length > 0 ? 'same' : undefined;
}

function PartCard({
  part,
  marks,
  onRead,
  canWrite,
  noted,
}: {
  part: DeliveryPart;
  marks: Marks;
  onRead: ((id?: number) => void) | undefined;
  canWrite: boolean;
  noted: ReadonlyMap<number, number> | undefined;
}) {
  const [whole, setWhole] = useState(false);
  const icon = ICON[part.entry.module] ?? 'doc';
  // A part with one file says what changed beside that file; the header sums up only several.
  const mark = part.here.length > 1 ? markOf(part, marks) : undefined;
  const id = `iv2-part-${part.key}`;
  if (part.here.length === 0)
    return (
      <section className="iv2-part empty" data-module={part.entry.module} aria-labelledby={id}>
        <span className="iv2-part-ic" aria-hidden="true">
          <TypeIcon name={icon} size={15} />
        </span>
        <h3 id={id}>{part.title}</h3>
        <p className="iv2-empty">{part.required ? t('iv2.requiredEmpty') : t('iv2.noPreview')}</p>
      </section>
    );
  return (
    <section
      className="iv2-part"
      data-module={part.entry.module}
      data-ev-ids={part.here.map((e) => e.id).join(' ')}
      aria-labelledby={id}
    >
      <header className="iv2-part-head">
        <span className="iv2-part-ic" aria-hidden="true">
          <TypeIcon name={icon} size={15} />
        </span>
        <h3 id={id}>{part.title}</h3>
        <span className="iv2-count mono">{distinctFiles(part.here)}</span>
        <Mark mark={mark} />
        <span className="iv2-part-act">
          {part.here.length > 0 ? (
            <Button size="sm" variant="text" aria-expanded={whole} onClick={() => setWhole(!whole)}>
              {whole ? t('iv2.hideHere') : t('iv2.viewHere')}
            </Button>
          ) : null}
        </span>
      </header>
      <div className="iv2-part-body">
        {part.here.length === 0 ? (
          <p className="iv2-empty">
            {part.required ? t('evidence.gap.required', { name: part.title }) : t('iv2.noPreview')}
          </p>
        ) : whole ? (
          <EvidenceModule
            slot={slotData(undefined)}
            entry={part.required ? { ...part.entry, required: true } : part.entry}
            evidence={part.here}
            canWrite={canWrite}
            {...(noted ? { noted } : {})}
            onRead={onRead}
          />
        ) : (
          <Preview part={part} marks={marks} onRead={onRead} />
        )}
      </div>
    </section>
  );
}

// A part the board requires that only an earlier round met: this round brought none, the last is from
// round N, and a button opens the fold of earlier files at it.
function NoneRound({ part, past }: { part: DeliveryPart; past: number | undefined }) {
  // «This round» is only the one under review; otherwise the round is named.
  const none = (n: number | undefined): string => {
    if (past === undefined)
      return n === undefined ? t('evidence.noneThisRoundElse') : t('evidence.noneThisRound', { n });
    return n === undefined
      ? t('iv2.round.noneElse', { n: past })
      : t('iv2.round.noneLast', { n: past, last: n });
  };
  const { roundOf } = useContext(ItemReview);
  const last = latestFirst(part.before)[0];
  const n = last ? roundOf?.get(last.id) : undefined;
  const open = (button: HTMLElement) => {
    const fold = button
      .closest('.iv2-delivery')
      ?.querySelector<HTMLDetailsElement>('details.ev-earlier');
    if (!fold) return;
    fold.open = true;
    const there = fold.querySelector(`[aria-labelledby="evidence-${part.entry.id}"]`) ?? fold;
    there.scrollIntoView({ block: 'nearest' });
  };
  return (
    <section
      className="iv2-part empty none-round"
      data-module={part.entry.module}
      data-none-round=""
    >
      <span className="iv2-part-ic" aria-hidden="true">
        <TypeIcon name={ICON[part.entry.module] ?? 'doc'} size={15} />
      </span>
      <h3>{part.title}</h3>
      <p className="iv2-empty">
        {none(n)}{' '}
        <Button size="sm" variant="text" onClick={(e) => open(e.currentTarget)}>
          {t('evidence.noneThisRoundOpen')}
        </Button>
      </p>
    </section>
  );
}

// The delivery's count after several rounds, and the name of the fold of everything else: «this
// round» is the one under review; otherwise (`past`, its number) the round is named.
export function roundWords(fresh: number, all: number, past: number | undefined): string {
  if (fresh > 0)
    return past === undefined
      ? t('sheet.files.round', { count: fresh, all })
      : t('iv2.round.files', { count: fresh, all, n: past });
  return past === undefined
    ? t('sheet.files.noneRound', { all })
    : t('iv2.round.none', { all, n: past });
}
export const earlierWords = (others: number, past: number | undefined): string =>
  past === undefined
    ? t('evidence.earlier', { count: others })
    : t('iv2.round.earlier', { count: others, n: past });

// The person's own files, under the button that attaches them: folded, named in its line, and open by
// itself when one is added while the page is open, so what was just attached is seen.
export function YourFiles({
  files,
  children,
}: {
  files: readonly Evidence[];
  children: ReactNode;
}) {
  const fold = useRef<HTMLDetailsElement>(null);
  const had = useRef(files.length);
  useEffect(() => {
    if (files.length > had.current && fold.current) fold.current.open = true;
    had.current = files.length;
  }, [files.length]);
  if (files.length === 0) return null;
  const names = [...new Set(latestFirst(files).map(({ filename }) => filename))];
  return (
    <details ref={fold} className="iv2-fold iv2-yours">
      <summary>
        <span>{t('iv2.yours', { count: distinctFiles(files) })}</span>
        <span className="iv2-fold-s">
          {names.slice(0, 3).join(', ')}
          {names.length > 3 ? '…' : ''}
        </span>
      </summary>
      <div className="iv2-fold-body">{children}</div>
    </details>
  );
}

export function DeliverySection({
  id,
  delivery,
  marks,
  round,
  total,
  fresh,
  gaps,
  folded,
  canWrite,
  onRead,
  noted,
  extra,
  earlier,
  loose,
  yours,
  inRound,
  lead,
  merge,
  canAttach,
  others,
  inCard = false,
  past,
  written = false,
  holder,
  tabs,
  compared,
}: {
  // The line of the rounds, when there is more than one.
  tabs?: ReactNode;
  // Two rounds side by side: it takes the place of all that stands under that line.
  compared?: ReactNode;
  // The agent that has the item: with only the person's own files, named as who has not delivered.
  holder?: string | undefined;
  // The delivery holds text as well (the step's fields): no files is then no «no evidence».
  written?: boolean;
  // The number of the newest round handed in, when it does not wait for the person.
  past?: number | undefined;
  // This round's files are the Responsive card's (a Width Lens report of this round).
  inCard?: boolean;
  // What the agent said as it handed in, led by its name: the words that say what changed.
  lead?: ReactNode;
  // The person may attach a file here (an item that is not closed).
  canAttach: boolean;
  // After a send-back: how many files are not this round's, which the fold of earlier rounds holds.
  others: number;
  // A round that only merges main into what was approved, said in Otea's words.
  merge?: ReactNode;
  id: string;
  delivery: Delivery;
  marks: Marks;
  round: number | null;
  total: number;
  fresh: number;
  gaps: Gaps | undefined;
  folded: readonly string[];
  canWrite: boolean;
  onRead: ((id?: number) => void) | undefined;
  noted: ReadonlyMap<number, number> | undefined;
  // What goes under the parts: checklists that ask for proof, the files no part holds.
  extra: ReactNode;
  // The files of the rounds before, drawn as the page always drew them.
  earlier: ReactNode;
  loose: ReactNode;
  // The person's own files, drawn.
  yours: ReactNode;
  inRound: boolean;
}) {
  // A part the step asks for that only an earlier round met says so where it stands; any other part
  // this round brought nothing to is named in one quiet line.
  const asking = (part: DeliveryPart) =>
    part.required ||
    (part.entry.id !== undefined && gaps?.asking?.includes(part.entry.id) === true);
  const unmet = delivery.earlierOnly.filter(asking);
  const unchanged = delivery.earlierOnly.filter((part) => !asking(part));
  // The files of a Width Lens run are the Responsive card's, not the item's own list: where that is
  // all this round brought, the page says so instead of «none».
  const onlyCard = inCard && (total === 0 || (inRound && fresh === 0 && others > 0));
  // The one count the page keeps (the same words as the line beside Aprobar).
  const summary = onlyCard
    ? t('sheet.files.inCard')
    : inRound
      ? roundWords(fresh, total, past)
      : total > 0
        ? t('sheet.files', { count: total })
        : '';
  const nothingDrawn =
    delivery.parts.length === 0 && delivery.earlierOnly.length === 0 && !delivery.loose.length;
  return (
    <section className="iv2-delivery" aria-labelledby="iv2-delivery-h">
      <header className="iv2-sec-head">
        <h2 id="iv2-delivery-h">{t('iv2.delivery')}</h2>
        {compared ? null : (
          <>
            {round !== null ? (
              <span className="iv2-sub">{t('iv2.deliveryRound', { n: round })}</span>
            ) : null}
            <span className="iv2-sec-act">
              {canWrite && canAttach && id ? <AttachFile id={id} /> : null}
              {onRead && canWrite && total > 0 ? (
                <Button
                  size="sm"
                  variant="quiet"
                  className="iv2-review ev-read-all"
                  aria-label={t('iv2.reviewAria')}
                  onClick={() => onRead()}
                >
                  {t('iv2.review')}
                </Button>
              ) : null}
            </span>
          </>
        )}
      </header>
      {tabs}
      {compared ?? (
        <>
          <YourFiles files={delivery.yours}>{yours}</YourFiles>
          {lead ? <div className="iv2-lead">{lead}</div> : null}
          {merge ? (
            <div className="iv2-merge bstrip drift merge" role="status">
              {merge}
            </div>
          ) : null}
          {summary && !(onlyCard && nothingDrawn) ? (
            <p className="iv2-summary mono">{summary}</p>
          ) : null}
          {inRound && fresh === 0 && others > 0 && !inCard ? (
            <p className="iv2-empty">
              {past === undefined ? t('evidence.noneRound') : t('iv2.round.noFiles', { n: past })}
            </p>
          ) : null}
          {nothingDrawn && !written ? (
            <p className="iv2-empty">
              {inCard
                ? t('sheet.evidence.inCard')
                : delivery.yours.length === 0 || delivery.looseBefore.length > 0
                  ? t('sheet.noEvidence')
                  : holder
                    ? t('sheet.noFiles.agent', { agent: holder })
                    : t('sheet.noFiles.nobody')}
            </p>
          ) : null}
          <div className="iv2-parts" data-key="evidence">
            {unmet.map((part) => (
              <NoneRound key={part.key} part={part} past={past} />
            ))}
            {delivery.parts.map((part) => (
              <PartCard
                key={part.key}
                part={part}
                marks={marks}
                onRead={onRead}
                canWrite={canWrite}
                noted={noted}
              />
            ))}
            {loose}
          </div>
          {unchanged.length > 0 ? (
            <p className="iv2-unchanged">
              {t('iv2.unchanged', {
                count: unchanged.length,
                names: unchanged.map((p) => p.title).join(', '),
              })}
            </p>
          ) : null}
          {extra}
          {gaps ? <EvidenceGaps gaps={gaps} folded={folded} /> : null}
          {earlier ? (
            <details className="iv2-fold iv2-earlier ev-earlier">
              <summary>
                <span>{inRound ? earlierWords(others, past) : t('iv2.f.earlier')}</span>
              </summary>
              <div className="iv2-fold-body">{earlier}</div>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
