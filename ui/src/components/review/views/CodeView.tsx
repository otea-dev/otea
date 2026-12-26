import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DiffEntry } from '../../../../../src/core/diff-index.ts';
import { QUOTE_MAX } from '../../../../../src/core/note-place.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import { Icon } from '../../../kit/Icon.tsx';
import { MenuItem } from '../../../kit/pop/Menu.tsx';
import { Pop } from '../../../kit/pop/Pop.tsx';
import type { Evidence } from '../../../types.ts';
import {
  type CodeFile,
  type CodeHunk,
  type CodeLine,
  type Elsewhere,
  type Kept,
  readFile,
  splitRows,
} from '../code-diff.ts';
import { composing, placeAsked, useReview } from '../context.tsx';
import { type DiffSource, type Loaded, openPaged, openText } from '../diff-pages.ts';
import type { Span } from '../highlight.ts';
import type { ReviewItem } from '../model.ts';
import type { Anchor, ReviewNote } from '../notes.ts';
import { linesPlace, placeAmong, textLines } from '../stale.ts';
import { drawLimit, useTexts } from '../use-text.ts';
import { Lazy } from '../window-list.tsx';
import { rv } from '../words.ts';
import { cw } from '../words-code.ts';
import { TooLarge, Unreadable } from './CantShow.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { Said } from './Said.tsx';

// A code diff at its best: files folded when nobody writes them, only what is new since the round
// before opened, the words that changed marked inside the line, blocks that moved said so, the
// unchanged spans between hunks said in one line. Unified everywhere; split on the desk. A note goes
// on a line or on a range of lines, by the line's number on its old or its new side. A diff of any
// size is asked of the server a few files at a time, and only what is near the screen is drawn.

type Side = 'old' | 'new';
type Sel = { path: string; side: Side; from: number; to: number };
type LinesAnchor = Extract<Anchor, { t: 'lines' }>;
// A line a note's cite or a proof chip names, to open the diff on.
type Cited = { path: string; line: number; side: Side };
// A note where it stands in this round.
type Placed = {
  note: ReviewNote;
  anchor: LinesAnchor;
  path: string;
  end: number;
  earlier: boolean;
  stale: boolean;
  unchecked?: boolean;
};

// Where an earlier note's lines are now; `unchecked` when its file could not be read.
type Found = { end: number; stale: boolean; unchecked?: boolean };

const LINE = 20;
const CHUNK = 80;
const GROUP = 25;

const numOf = (l: CodeLine) => (l.kind === 'del' ? l.old : l.new);
const sideOf = (l: CodeLine): Side => (l.kind === 'del' ? 'old' : 'new');

// ---- colouring, loaded when the first code is drawn ----
type Highlighter = typeof import('../highlight.ts');
let highlighter: Highlighter | undefined;

function useHighlighter(): Highlighter | undefined {
  const [loaded, setLoaded] = useState(highlighter);
  useEffect(() => {
    if (loaded) return;
    let live = true;
    void import('../highlight.ts').then((module) => {
      highlighter = module;
      if (live) setLoaded(module);
    });
    return () => {
      live = false;
    };
  }, [loaded]);
  return loaded;
}

// Each hunk's old and new sides are read in order, so a comment left open goes on.
function coloursOf(h: Highlighter | undefined, file: CodeFile): Map<CodeLine, Span[]> {
  const out = new Map<CodeLine, Span[]>();
  const language = h?.languageOf(file.path);
  if (!h || !language) return out;
  for (const hunk of file.hunks)
    for (const side of ['old', 'new'] as const) {
      const lines = hunk.lines.filter(
        (l) => l.kind === 'ctx' || l.kind === (side === 'old' ? 'del' : 'add'),
      );
      h.highlightLines(
        language,
        lines.map((l) => l.text),
      ).forEach((spans, i) => {
        out.set(lines[i] as CodeLine, spans);
      });
    }
  return out;
}

// The line's text cut where its colour or its changed words change.
function Text({ line, spans }: { line: CodeLine; spans: Span[] | undefined }) {
  if (!line.words && !spans?.length) return <>{line.text || ' '}</>;
  const marks: { from: number; to: number; op: string }[] = [];
  let at = 0;
  for (const p of line.words ?? []) {
    if (p.op !== 'same') marks.push({ from: at, to: at + p.text.length, op: p.op });
    at += p.text.length;
  }
  const cuts = [
    ...new Set([0, line.text.length, ...marks, ...(spans ?? [])].flatMap(boundsOf)),
  ].sort((a, b) => a - b);
  return (
    <>
      {cuts.slice(0, -1).map((from, i) => {
        const text = line.text.slice(from, cuts[i + 1]);
        const colour = spans?.find((s) => s.from <= from && from < s.to)?.k;
        const op = marks.find((m) => m.from <= from && from < m.to)?.op;
        const coloured = colour ? (
          <span key={from} className={`tk-${colour}`}>
            {text}
          </span>
        ) : (
          text
        );
        return op ? (
          <mark key={from} data-op={op}>
            {coloured}
          </mark>
        ) : (
          <Fragment key={from}>{coloured}</Fragment>
        );
      })}
    </>
  );
}
const boundsOf = (x: number | { from: number; to: number }) =>
  typeof x === 'number' ? [x] : [x.from, x.to];

// ---- the view ----
export function CodeView({ item }: { item: ReviewItem }) {
  return item.after.kind === 'diff' ? <PagedCode item={item} /> : <WholeCode item={item} />;
}

// `whole`: the file of the round, when the wait is for all of it and not for one of its sections.
function Waiting({
  failed,
  retry,
  whole,
}: {
  failed: boolean;
  retry?: () => void;
  whole?: Evidence;
}) {
  if (failed && whole) return <Unreadable file={whole.id} name={whole.filename} onRetry={retry} />;
  return (
    <p className="rv-wait" role="status" data-failed={failed ? '' : undefined}>
      {rv(failed ? 'failed' : 'opening')}{' '}
      {failed && retry ? (
        <button type="button" className="btn quiet sm" onClick={retry}>
          {rv('retry')}
        </button>
      ) : null}
    </p>
  );
}

function PagedCode({ item }: { item: ReviewItem }) {
  const { got } = useReview();
  const fileUrl = useFileUrl();
  const after = fileUrl(item.after);
  const before = item.before?.kind === 'diff' ? fileUrl(item.before) : undefined;
  const [state, setState] = useState<DiffSource | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` only asks again
  useEffect(() => {
    let live = true;
    setState(null);
    openPaged(after, before).then(
      (source) => live && setState(source),
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, [after, before, tries]);
  if (state === null || state === 'failed')
    return (
      <>
        {state === 'failed' ? <FileNotes item={item} failed /> : null}
        <Waiting
          failed={state === 'failed'}
          retry={() => setTries((n) => n + 1)}
          whole={item.after}
        />
      </>
    );
  // Many files are read and drawn one at a time, whatever the diff weighs; one file past the limit
  // of a source file holds the page as that file would (5 MB stopped a desk 2 s, 20 MB 16 s).
  const earlier = item.before?.kind === 'diff' ? item.before : undefined;
  const large = [item.after, earlier].some((e) => e && e.size > drawLimit(e.filename));
  if (large && state.entries.length === 1)
    return (
      <>
        <FileNotes item={item} failed />
        <TooLarge after={item.after} before={earlier} onGet={got} />
      </>
    );
  return <Diff item={item} source={state} />;
}

// A source file handed in whole, compared here with the one of the round before.
function WholeCode({ item }: { item: ReviewItem }) {
  const review = useReview();
  const texts = useTexts(item.after, item.before);
  const ready = texts.status === 'ready' ? texts : undefined;
  const lines = useMemo(
    () => (ready ? { old: textLines(ready.before ?? ''), new: textLines(ready.after) } : undefined),
    [ready],
  );
  // The lines the notes stand on are drawn whatever changed around them: this round's where they
  // were written, an earlier round's where its words are now.
  const noted = JSON.stringify(
    review.notesOf(item).flatMap((note): Kept[] => {
      const a = note.anchor;
      if (a.t !== 'lines' || !lines) return [];
      const at =
        note.evidence === item.after.id
          ? { line: a.line, end: a.end ?? a.line }
          : placeAmong(lines[a.side], a);
      return [{ side: a.side, from: at.line, to: at.end }];
    }),
  );
  const source = useMemo(
    (): DiffSource | undefined =>
      ready && lines
        ? {
            ...openText(item.after.filename, ready.before, ready.after, JSON.parse(noted)),
            whole: (side) => lines[side],
          }
        : undefined,
    [ready, lines, noted, item.after.filename],
  );
  if (texts.status === 'large')
    return (
      <>
        <FileNotes item={item} failed />
        <TooLarge after={item.after} before={item.before} />
      </>
    );
  if (!source)
    return (
      <>
        {texts.status === 'failed' ? <FileNotes item={item} failed /> : null}
        <Waiting
          failed={texts.status === 'failed'}
          {...(texts.status === 'failed' ? { retry: texts.retry } : {})}
          whole={item.after}
        />
      </>
    );
  return <Diff item={item} source={source} />;
}

const flipped = (was: ReadonlySet<string>, key: string, on: boolean): ReadonlySet<string> => {
  if (was.has(key) === on) return was;
  const next = new Set(was);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

function Diff({ item, source }: { item: ReviewItem; source: DiffSource }) {
  const review = useReview();
  const fileUrl = useFileUrl();
  const { entries, hasEarlier: hasPrior } = source;
  const [split, setSplit] = useState(false);
  const [onlyNew, setOnlyNew] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [sel, setSel] = useState<Sel | null>(null);
  const [since, setSince] = useState<ReadonlyMap<string, CodeFile['since']>>(new Map());
  const [elsewhere, setElsewhere] = useState<Elsewhere>();
  const [scanned, setScanned] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const notes = review.notesOf(item);
  const prior = item.priorRound ?? item.round - 1;
  const unified = review.phone || !split;

  useEffect(() => {
    let stopped = false;
    setScanned(false);
    source
      .scan(
        (step) => {
          if (stopped) return;
          if (step.since.length > 0) setSince((was) => new Map([...was, ...step.since]));
          if (step.elsewhere) setElsewhere(step.elsewhere);
          if (step.done) setScanned(true);
        },
        () => stopped,
      )
      // What could not be walked is shown anyway, each file judged as it is opened.
      .catch(() => !stopped && setScanned(true));
    return () => {
      stopped = true;
    };
  }, [source]);

  // The files whose lines are not on the screen: those on their way, and those that could not be
  // read, which stay so when folded away or scrolled past.
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const onWaiting = useCallback(
    (path: string, on: boolean) => setWaiting((was) => flipped(was, path, on)),
    [],
  );
  const onFailed = useCallback(
    (path: string, on: boolean) => setFailed((was) => flipped(was, path, on)),
    [],
  );
  // A file handed in whole is the one its notes are on, whatever name it had then.
  const pathOf = (anchor: { file?: string }) =>
    (source.whole ? undefined : anchor.file) ?? entries[0]?.path ?? '';

  // Where each note stands: this round's where it was written; an earlier round's found again in the
  // file as it is now.
  const [found, setFound] = useState<Record<number, Found>>({});
  const earlierKey = notes
    .filter((n) => n.evidence !== item.after.id && n.anchor.t === 'lines')
    .map((n) => n.id)
    .join(',');
  // A file that could not be read and now was: its notes are looked for again.
  const failedKey = [...failed].join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys say which notes to look for
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const note of notes) {
        const anchor = note.anchor;
        if (note.evidence === item.after.id || anchor.t !== 'lines') continue;
        const whole = source.whole?.(anchor.side);
        let place: Found;
        if (whole) place = placeAmong(whole, anchor);
        else {
          const at = entries.findIndex((e) => e.path === pathOf(anchor));
          const of = entries[at];
          const loaded = !of
            ? undefined
            : tooLarge(of) !== undefined
              ? null
              : await source.load(at).catch(() => null);
          // Nothing was compared: neither changed nor the same is said.
          place =
            loaded === null
              ? { end: anchor.end ?? anchor.line, stale: false, unchecked: true }
              : linesPlace(loaded ? readFile(loaded.file, loaded.earlier) : undefined, anchor);
        }
        if (!live) return;
        setFound((was) => ({ ...was, [note.id]: place }));
      }
    })();
    return () => {
      live = false;
    };
  }, [source, earlierKey, failedKey]);

  const placed: Placed[] = notes.flatMap((note) => {
    const anchor = note.anchor;
    if (anchor.t !== 'lines') return [];
    const earlier = note.evidence !== item.after.id;
    // Until its place is looked for, a note of before is said where it was written.
    const place = (earlier ? found[note.id] : undefined) ?? {
      end: anchor.end ?? anchor.line,
      stale: false,
    };
    return [{ note, anchor, path: pathOf(anchor), earlier, ...place }];
  });
  // What the person said last round is never folded away: its file and its change stay open.
  const noted = new Set(placed.filter((p) => p.earlier).map((p) => p.path));

  const sinceNow = (path: string) => since.get(path);
  const comparing = hasPrior && !scanned;
  const visible =
    hasPrior && onlyNew
      ? entries.filter((e) => {
          if (noted.has(e.path)) return true;
          const s = sinceNow(e.path);
          return s === undefined ? scanned : s !== 'same';
        })
      : entries;
  const same = hasPrior
    ? entries.filter((e) => sinceNow(e.path) === 'same' && !noted.has(e.path))
    : [];
  const written = entries.filter((e) => !e.generated);
  const adds = written.reduce((s, e) => s + e.additions, 0);
  const dels = written.reduce((s, e) => s + e.deletions, 0);
  // Only what is known to be new: a file with no lines to compare is not counted as news.
  const news = written.filter((e) => {
    const s = sinceNow(e.path);
    return s === 'new' || s === 'changed';
  }).length;

  const label = `${rv('code.files', { count: written.length })} · +${adds} −${dels}${
    hasPrior && scanned && news < written.length ? ` · ${cw('code.newCount', { count: news })}` : ''
  }`;
  useEffect(() => {
    review.size(item, label);
  }, [label, item, review]);

  // A file of a diff past the limit of a source file holds the page as that file would, among others
  // too: it is offered whole and its lines are never drawn. A file handed in whole was judged
  // already (useTexts).
  const limit = drawLimit(item.after.filename);
  const tooLarge = (e: DiffEntry): number | undefined => {
    const size = source.whole ? 0 : Math.max(e.size, source.earlierOf(e)?.size ?? 0);
    return size > limit ? size : undefined;
  };
  const undrawn = visible.some((e) => tooLarge(e) !== undefined);
  const { cannot } = review;
  useEffect(() => {
    if (undrawn) cannot?.(item.after.id);
  }, [undrawn, cannot, item.after.id]);

  // Drawn: the file counts as seen if it stands. Not while the rounds are compared (what is new is
  // not all in sight yet), nor while a file's lines are on their way or could not be read.
  const { showing } = review;
  const drawn = !comparing && waiting.size === 0 && failed.size === 0 && !undrawn;
  // A huge file folded away with the unchanged ones leaves the rest drawn, and the diff in part.
  const part = entries.some((e) => tooLarge(e) !== undefined);
  useEffect(
    () => (drawn ? showing(item.after.id, part) : undefined),
    [drawn, showing, item.after.id, part],
  );

  // A note asked for from the list, or a line cited on the page: its file is opened and its line
  // brought into sight.
  const [cited, setCited] = useState<Cited | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new ask moves the view
  useEffect(() => {
    const anchor = placeAsked(review.focus, notes);
    if (anchor?.t !== 'lines') return;
    const path = pathOf(anchor);
    setOnlyNew(false);
    setOpen((o) => ({ ...o, [path]: true }));
    const note = review.focus?.note;
    if (note !== undefined) return setTarget(note);
    setCited({ path, line: anchor.end ?? anchor.line, side: anchor.side });
  }, [review.focus]);
  const reached = useCallback(() => setTarget(null), []);

  // The list behind «N files»: the file picked is opened and brought to the head of the view, once
  // its section is drawn.
  const [listed, setListed] = useState<HTMLElement | null>(null);
  const [jump, setJump] = useState<string | null>(null);
  // The files around it are drawn as they come near and change height, which moves it: it is put
  // back for half a second, unless the person scrolls or presses meanwhile.
  useEffect(() => {
    if (jump === null) return;
    let frame = 0;
    let left = 30;
    const align = () => {
      const file = [...(root.current?.querySelectorAll<HTMLElement>('.rv-file') ?? [])].find(
        (el) => el.getAttribute('aria-label') === jump,
      );
      file?.scrollIntoView?.({ block: 'start' });
      if (--left > 0) frame = requestAnimationFrame(align);
      else setJump(null);
    };
    const hands = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const stop = () => setJump(null);
    for (const name of hands) window.addEventListener(name, stop, true);
    align();
    return () => {
      cancelAnimationFrame(frame);
      for (const name of hands) window.removeEventListener(name, stop, true);
    };
  }, [jump]);
  const goTo = (path: string) => {
    if (!visible.some((e) => e.path === path)) setOnlyNew(false);
    setOpen((o) => ({ ...o, [path]: true }));
    setJump(path);
  };

  // Keys of this view: F goes to the next hunk that is new.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (at.closest?.('input, textarea') || composing()) return;
      if ((e.key !== 'f' && e.key !== 'F') || e.ctrlKey || e.metaKey || e.altKey) return;
      const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-fresh="true"]') ?? [])];
      if (all.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const base = root.current?.getBoundingClientRect().top ?? 0;
      const list = e.shiftKey ? [...all].reverse() : all;
      const next =
        list.find((el) => {
          const from = el.getBoundingClientRect().top - base;
          return e.shiftKey ? from < -4 : from > 60;
        }) ?? list[0];
      next?.scrollIntoView({ block: 'start' });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const groups: DiffEntry[][] = [];
  for (let i = 0; i < visible.length; i += GROUP) groups.push(visible.slice(i, i + GROUP));
  const targetPath = placed.find((p) => p.note.id === target)?.path;
  // Every note of an earlier round is said at the top too, whatever the view folds below.
  const apart = placed.filter((p) => p.earlier);
  const generated = entries.length - written.length;

  return (
    <div className="rv-code" ref={root} data-phone={review.phone ? 'true' : undefined}>
      <div className="rv-bar">
        <span className="rv-sum">
          {entries.length > 1 ? (
            <button
              type="button"
              className="rv-filelist"
              aria-haspopup="menu"
              aria-expanded={!!listed}
              onClick={(e) => setListed(listed ? null : e.currentTarget)}
            >
              <b>{rv('code.files', { count: written.length })}</b>
              <Icon name="chevron" />
            </button>
          ) : (
            <b>{rv('code.files', { count: written.length })}</b>
          )}
          <i className="rv-add">+{adds}</i>
          <i className="rv-del">−{dels}</i>
          {generated > 0 ? (
            <span className="rv-dim">
              · {generated} {rv('code.generated')}
            </span>
          ) : null}
          {comparing ? (
            <span className="rv-dim" role="status">
              {cw('code.comparing', { n: prior })}
            </span>
          ) : null}
        </span>
        <span className="rv-bar-r">
          {hasPrior ? (
            <fieldset className="vw-mini rv-seg" aria-label={cw('code.filter')}>
              <button type="button" aria-pressed={onlyNew} onClick={() => setOnlyNew(true)}>
                {rv('code.onlyNew')}
              </button>
              <button type="button" aria-pressed={!onlyNew} onClick={() => setOnlyNew(false)}>
                {rv('code.all')}
              </button>
            </fieldset>
          ) : null}
          {review.phone ? null : (
            <fieldset className="vw-mini rv-seg" aria-label={cw('code.view')}>
              <button type="button" aria-pressed={!split} onClick={() => setSplit(false)}>
                {rv('code.unified')}
              </button>
              <button type="button" aria-pressed={split} onClick={() => setSplit(true)}>
                {rv('code.split')}
              </button>
            </fieldset>
          )}
        </span>
      </div>
      <Pop
        open={!!listed}
        anchor={listed}
        place="below-left"
        label={rv('code.files', { count: written.length })}
        className="rv-filepop"
        onClose={() => setListed(null)}
      >
        {entries.map((e) => (
          <MenuItem
            key={e.path}
            onPick={() => {
              setListed(null);
              goTo(e.path);
            }}
          >
            <span className="rv-pathrow">
              <span className="rv-path">{e.path}</span>
              <i className="rv-add">+{e.additions}</i>
              <i className="rv-del">−{e.deletions}</i>
            </span>
          </MenuItem>
        ))}
      </Pop>
      <FileNotes item={item} />
      {apart.length > 0 ? (
        <div className="rv-stale">
          {apart.map((p) => (
            <NoteRow
              key={p.note.id}
              number={notes.indexOf(p.note) + 1}
              text={p.note.text}
              earlier={p.note.round ?? prior}
              stale={p.stale}
              unchecked={p.unchecked}
              where={`${p.path}:${p.anchor.line}`}
              {...(entries.some((e) => e.path === p.path)
                ? {
                    onShow: () => {
                      setOnlyNew(false);
                      setOpen((o) => ({ ...o, [p.path]: true }));
                      setTarget(p.note.id);
                    },
                  }
                : {})}
            />
          ))}
        </div>
      ) : null}
      {hasPrior && onlyNew && scanned && same.length > 0 ? (
        <button type="button" className="rv-fold-note" onClick={() => setOnlyNew(false)}>
          {rv('code.sameFold', { count: same.length, prior })}
        </button>
      ) : null}
      {/* Folded away as unchanged and too large to draw: said, since it was never on the screen. */}
      {(hasPrior && onlyNew && scanned ? same : []).map((e) => {
        const size = tooLarge(e);
        return size === undefined ? null : (
          <p key={e.path} className="rv-foldedrow">
            {cw('code.tooLargeSame', {
              path: e.path,
              mb: (size / (1024 * 1024)).toFixed(1),
              prior,
            })}{' '}
            <a
              className="btn quiet sm"
              href={fileUrl(item.after)}
              download={item.after.filename}
              onClick={() => review.got?.(item.after.id)}
            >
              {cw('code.downloadDiff')}
            </a>
          </p>
        );
      })}
      {source.gone.length > 0 ? (
        <section className="rv-gone" aria-label={cw('code.goneFiles', { n: prior })}>
          <h4>{cw('code.goneFiles', { n: prior })}</h4>
          <ul>
            {source.gone.map((e) => (
              <li key={e.path}>
                <code>{e.path}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {entries.length === 0 ? <p className="rv-wait">{cw('code.empty')}</p> : null}
      {entries.length > 0 && visible.length === 0 && scanned ? (
        <p className="rv-wait">{cw('code.nothingNew', { n: prior })}</p>
      ) : null}
      {groups.map((group, g) => (
        <Lazy
          // biome-ignore lint/suspicious/noArrayIndexKey: groups are positions
          key={g}
          eager={g === 0 || group.some((e) => e.path === targetPath || e.path === jump)}
          estimate={group.length * 60}
        >
          {() =>
            group.map((entry, i) => (
              <FileSection
                key={entry.path}
                item={item}
                source={source}
                at={entries.indexOf(entry)}
                entry={entry}
                tooLarge={tooLarge(entry)}
                eager={(g === 0 && i < 2) || entry.path === targetPath || entry.path === jump}
                since={sinceNow(entry.path)}
                prior={prior}
                open={open[entry.path]}
                onOpen={(value) => setOpen((o) => ({ ...o, [entry.path]: value }))}
                onlyNew={hasPrior && onlyNew}
                unified={unified}
                elsewhere={elsewhere}
                shown={shown}
                onShow={(key) => setShown((was) => new Set([...was, key]))}
                sel={sel?.path === entry.path ? sel : null}
                onSel={setSel}
                placed={placed.filter((p) => p.path === entry.path)}
                notes={notes}
                target={entry.path === targetPath ? target : null}
                cited={cited?.path === entry.path ? cited : null}
                onReached={reached}
                onWaiting={onWaiting}
                onFailed={onFailed}
              />
            ))
          }
        </Lazy>
      ))}
    </div>
  );
}

type FileProps = {
  item: ReviewItem;
  source: DiffSource;
  at: number;
  entry: DiffEntry;
  // Its size when it is past what a view draws.
  tooLarge: number | undefined;
  eager: boolean;
  since: CodeFile['since'] | undefined;
  prior: number;
  open: boolean | undefined;
  onOpen: (value: boolean) => void;
  onlyNew: boolean;
  unified: boolean;
  elsewhere: Elsewhere | undefined;
  shown: ReadonlySet<string>;
  onShow: (key: string) => void;
  sel: Sel | null;
  onSel: (sel: Sel | null) => void;
  placed: Placed[];
  notes: ReviewNote[];
  target: number | null;
  // The line cited on the page, in this file.
  cited: Cited | null;
  onReached: () => void;
  // The lines of this file are on their way, or could not be read.
  onWaiting: (path: string, waiting: boolean) => void;
  onFailed: (path: string, failed: boolean) => void;
};

const executable = (mode: string) => (Number.parseInt(mode, 8) & 0o111) !== 0;

// A change of mode: the one this diff makes, else the one since the round before.
function modeSaid(entry: DiffEntry, earlier: DiffEntry | undefined): string | undefined {
  const own = entry.oldMode && entry.newMode && entry.oldMode !== entry.newMode;
  const from = own ? entry.oldMode : earlier?.newMode;
  const to = entry.newMode;
  if (!from || !to || from === to) return undefined;
  // Only between plain files is it about running them; a link or a submodule says both modes.
  if (from.startsWith('100') && to.startsWith('100') && executable(from) !== executable(to))
    return cw(executable(to) ? 'code.nowExecutable' : 'code.noLongerExecutable');
  return cw('code.mode', { from, to });
}

function FileSection(props: FileProps) {
  const { entry, since, prior, open, onOpen } = props;
  const fresh = since === 'new' || since === 'changed';
  const mode = modeSaid(entry, props.source.earlierOf(entry));
  // Known once its lines are read: folded then, as what nobody writes is.
  const [long, setLong] = useState(false);
  const noted = props.placed.some((p) => p.earlier);
  const { tooLarge } = props;
  const { got } = useReview();
  const opened =
    tooLarge === undefined && (open ?? (noted || (!entry.generated && !long && !entry.binary)));
  const fileUrl = useFileUrl();
  const lines = entry.additions + entry.deletions;
  const why = entry.generated ? `code.generated.${entry.why}` : '';
  const reason = long
    ? cw('code.generated.long-lines')
    : !entry.generated
      ? ''
      : ['lockfile', 'minified'].includes(entry.why ?? '')
        ? rv(why)
        : cw(why);
  const onLong = useCallback(() => setLong(true), []);
  return (
    <section
      className="rv-file"
      aria-label={entry.path}
      data-open={opened ? 'true' : undefined}
      data-since={since}
      data-fresh={fresh ? 'true' : undefined}
      data-generated={entry.generated ? 'true' : undefined}
    >
      <header>
        <button
          type="button"
          className="rv-fold"
          aria-expanded={opened}
          disabled={tooLarge !== undefined}
          onClick={() => onOpen(!opened)}
        >
          <Icon name="chevron" />
          <span className="rv-path" title={entry.path}>
            {entry.path}
          </span>
        </button>
        {entry.status === 'renamed' ? (
          <em className="rv-tag">{rv('code.renamed', { from: entry.oldPath ?? '' })}</em>
        ) : null}
        {entry.status === 'added' ? (
          <em className="rv-tag" data-k="add">
            {rv('code.added')}
          </em>
        ) : null}
        {entry.status === 'deleted' ? (
          <em className="rv-tag" data-k="del">
            {rv('code.deleted')}
          </em>
        ) : null}
        {entry.binary ? <em className="rv-tag">{cw('code.binary')}</em> : null}
        {reason ? <em className="rv-tag">{reason}</em> : null}
        {mode ? (
          <em className="rv-tag" data-k="fresh">
            {mode}
          </em>
        ) : null}
        {since === 'unchecked' ? (
          <em className="rv-tag" data-k="fresh">
            {cw('code.unchecked', { n: prior })}
          </em>
        ) : since === 'same' ? (
          <em className="rv-tag">{rv('code.same', { prior })}</em>
        ) : fresh ? (
          <em className="rv-tag" data-k="fresh">
            {since === 'new' ? rv('code.freshHunk') : rv('state.changed')}
          </em>
        ) : null}
        <span className="rv-counts">
          <i className="rv-add">+{entry.additions}</i>
          <i className="rv-del">−{entry.deletions}</i>
        </span>
      </header>
      {tooLarge !== undefined ? (
        <p className="rv-foldedrow">
          {cw('code.tooLarge', { mb: (tooLarge / (1024 * 1024)).toFixed(1) })}{' '}
          <a
            className="btn quiet sm"
            href={fileUrl(props.item.after)}
            download={props.item.after.filename}
            onClick={() => got?.(props.item.after.id)}
          >
            {cw('code.downloadDiff')}
          </a>
        </p>
      ) : opened ? (
        <Lazy
          eager={props.eager}
          estimate={Math.min(20_000, (lines + entry.hunks * 7) * LINE + 8)}
          className="rv-filebody"
        >
          {() => <FileBody {...props} onLong={onLong} />}
        </Lazy>
      ) : reason ? (
        <p className="rv-foldedrow">
          {reason} · {lines}{' '}
          <button type="button" className="btn quiet sm" onClick={() => onOpen(true)}>
            {rv('code.showGenerated')}
          </button>
        </p>
      ) : null}
    </section>
  );
}

type Row =
  | { t: 'gap'; key: string; count: number; fresh: boolean }
  | { t: 'seen'; key: string; hunk: string; count: number }
  | { t: 'line'; key: string; line: CodeLine }
  | { t: 'pair'; key: string; left?: CodeLine; right?: CodeLine };

function rowsOf(file: CodeFile, props: FileProps): Row[] {
  const { onlyNew, unified, shown } = props;
  const rows: Row[] = [];
  const holdsNote = (hunk: CodeHunk) =>
    props.placed.some(
      (p) => p.earlier && hunk.lines.some((l) => numOf(l) === p.end && sideOf(l) === p.anchor.side),
    );
  file.hunks.forEach((hunk: CodeHunk, h) => {
    const key = `${file.path}#${h}`;
    // In a file that is new this round every hunk is, and its header says it once.
    const fresh = onlyNew && hunk.fresh && file.since === 'changed';
    if (hunk.gap > 0 || fresh)
      rows.push({
        t: 'gap',
        key: `g${h}`,
        count: hunk.gap,
        fresh: hunk.fresh && file.since === 'changed',
      });
    if (onlyNew && !hunk.fresh && !shown.has(key) && !holdsNote(hunk)) {
      const count = hunk.lines.filter((l) => l.kind === 'add' || l.kind === 'del').length;
      rows.push({ t: 'seen', key: `s${h}`, hunk: key, count });
      return;
    }
    if (unified)
      for (let i = 0; i < hunk.lines.length; i++)
        rows.push({ t: 'line', key: `${h}:${i}`, line: hunk.lines[i] as CodeLine });
    else
      splitRows(hunk.lines).forEach((pair, i) => {
        rows.push({ t: 'pair', key: `${h}:${i}`, ...pair });
      });
  });
  return rows;
}

function FileBody(props: FileProps & { onLong: () => void }) {
  const { source, at, item, sel, onSel, placed, notes, target, onReached, elsewhere } = props;
  const { onLong } = props;
  const review = useReview();
  const h = useHighlighter();
  const [loaded, setLoaded] = useState<Loaded | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` only asks again
  useEffect(() => {
    let live = true;
    source.load(at).then(
      (value) => live && setLoaded(value),
      () => live && setLoaded('failed'),
    );
    return () => {
      live = false;
    };
  }, [source, at, tries]);
  const file = useMemo(
    () =>
      loaded && loaded !== 'failed' ? readFile(loaded.file, loaded.earlier, elsewhere) : undefined,
    [loaded, elsewhere],
  );
  const colours = useMemo(() => (file ? coloursOf(h, file) : undefined), [h, file]);
  const rows = file ? rowsOf(file, props) : [];
  const targetRow = placed.find((p) => p.note.id === target);

  const long = file?.generated === 'long-lines';
  useEffect(() => {
    if (long) onLong();
  }, [long, onLong]);

  const { onWaiting, onFailed, entry } = props;
  const broke = loaded === 'failed';
  const pending = !file && !broke;
  useEffect(() => {
    onWaiting(entry.path, pending);
    return () => onWaiting(entry.path, false);
  }, [onWaiting, entry.path, pending]);
  // Folded away or scrolled past, a file that could not be read was still never read.
  const read = !!file;
  useEffect(() => {
    if (broke || read) onFailed(entry.path, broke);
  }, [onFailed, entry.path, broke, read]);

  const { cited } = props;
  const atCited = (line: CodeLine) =>
    !!cited && numOf(line) === cited.line && sideOf(line) === cited.side;
  useEffect(() => {
    if (!cited || !file) return;
    root.current?.querySelector('[data-cited]')?.scrollIntoView?.({ block: 'center' });
  }, [cited, file]);
  useEffect(() => {
    if (target === null || !file) return;
    const el = root.current?.querySelector(`[data-note="${target}"]`);
    el?.scrollIntoView?.({ block: 'center' });
    // A line that is no longer in the file: its file is as near as one gets.
    const lost = targetRow?.stale;
    if (!el && lost) root.current?.scrollIntoView?.({ block: 'start' });
    if (el || lost) onReached();
  });

  if (loaded === null || loaded === 'failed' || !file)
    return (
      <Waiting
        failed={loaded === 'failed'}
        retry={() => {
          setLoaded(null);
          setTries((n) => n + 1);
        }}
      />
    );
  const draft =
    review.draft?.item === item.key &&
    review.draft.anchor.t === 'lines' &&
    review.draft.anchor.file === file.path
      ? review.draft.anchor
      : null;

  const chosen = (line: CodeLine) => {
    const n = numOf(line);
    if (n === undefined) return false;
    const side = sideOf(line);
    return (
      (!!sel && sel.side === side && n >= sel.from && n <= sel.to) ||
      (!!draft && draft.side === side && n >= draft.line && n <= (draft.end ?? draft.line))
    );
  };

  const pick = (e: MouseEvent, line: CodeLine) => {
    const n = numOf(line);
    if (n === undefined) return;
    const side = sideOf(line);
    onSel(
      e.shiftKey && sel && sel.side === side
        ? { ...sel, from: Math.min(sel.from, n), to: Math.max(sel.to, n) }
        : { path: file.path, side, from: n, to: n },
    );
  };

  const note = () => {
    if (!sel) return;
    const quote = file.hunks
      .flatMap((hunk) => hunk.lines)
      .filter((l) => {
        const n = numOf(l);
        return n !== undefined && sideOf(l) === sel.side && n >= sel.from && n <= sel.to;
      })
      .map((l) => l.text)
      .join('\n');
    onSel(null);
    review.pin(item, item.after, {
      t: 'lines',
      file: file.path,
      line: sel.from,
      ...(sel.to !== sel.from ? { end: sel.to } : {}),
      side: sel.side,
      // Trimmed, then cut: as the server keeps it (src/core/note-place.ts).
      quote: quote.trim().slice(0, QUOTE_MAX),
    });
  };

  // The box to note the chosen lines and the notes, under the line they end on.
  const under = (line: CodeLine | undefined): ReactNode => {
    if (!line) return null;
    const n = numOf(line);
    const side = sideOf(line);
    const last = !!sel && sel.side === side && n === sel.to;
    const here = placed.filter((p) => p.end === n && p.anchor.side === side);
    if (!last && here.length === 0) return null;
    return (
      <>
        {last && sel ? (
          <div className="rv-pinrow">
            <button type="button" className="btn primary sm" onClick={note}>
              {cw('code.noteLines', { count: sel.to - sel.from + 1, from: sel.from, to: sel.to })}
            </button>
            <button type="button" className="btn quiet sm" onClick={() => onSel(null)}>
              {rv('note.cancel')}
            </button>
          </div>
        ) : null}
        {here.map((p) => (
          <div key={p.note.id} data-note={p.note.id}>
            <NoteRow
              number={notes.indexOf(p.note) + 1}
              text={p.note.text}
              earlier={p.earlier ? (p.note.round ?? props.prior) : undefined}
              stale={p.stale}
              unchecked={p.unchecked}
            />
          </div>
        ))}
      </>
    );
  };

  // The line's number is the control that chooses it; arrows move between them.
  const number = (line: CodeLine | undefined, value: number | undefined, first: boolean) => {
    if (!line || value === undefined || value !== numOf(line))
      return <span className="rv-num">{value ?? ''}</span>;
    return (
      <button
        type="button"
        className="rv-num"
        data-pick=""
        tabIndex={first ? 0 : -1}
        aria-pressed={chosen(line)}
        aria-label={cw(line.kind === 'del' ? 'code.pickOld' : 'code.pickLine', { n: value })}
        onClick={(e) => pick(e, line)}
      >
        {value}
      </button>
    );
  };

  const walk = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...(root.current?.querySelectorAll<HTMLButtonElement>('[data-pick]') ?? [])];
    const from = all.indexOf(e.target as HTMLButtonElement);
    const next = all[from + (e.key === 'ArrowDown' ? 1 : -1)];
    if (from < 0 || !next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
  };

  const tags = (line: CodeLine) =>
    line.moved !== undefined && line.text.trim().length > 12 ? (
      <em className="rv-tag" data-k="moved">
        {cw('code.movedTag')}
      </em>
    ) : null;

  const said = (l: CodeLine) =>
    l.kind === 'add' ? <Said what="added" /> : l.kind === 'del' ? <Said what="removed" /> : null;

  const sign = (l: CodeLine | undefined) => (
    <span className="rv-sign" aria-hidden="true">
      {l?.kind === 'add' ? '+' : l?.kind === 'del' ? '−' : ''}
    </span>
  );

  const draw = (row: Row, first: boolean): ReactNode => {
    if (row.t === 'gap')
      return (
        <div key={row.key} className="rv-gap" data-fresh={row.fresh ? 'true' : undefined}>
          {row.count > 0 ? rv('code.gap', { count: row.count }) : ''}
          {row.fresh ? (
            <em className="rv-tag" data-k="fresh">
              {rv('code.freshHunk')}
            </em>
          ) : null}
        </div>
      );
    if (row.t === 'seen')
      return (
        <button
          key={row.key}
          type="button"
          className="rv-seenhunk"
          onClick={() => props.onShow(row.hunk)}
        >
          {cw('code.hunkSame', { count: row.count, prior: props.prior })}
        </button>
      );
    if (row.t === 'line') {
      const { line } = row;
      return (
        <Fragment key={row.key}>
          <div
            className="rv-ln"
            data-kind={line.kind}
            data-moved={line.moved !== undefined ? 'true' : undefined}
            data-sel={chosen(line) ? 'true' : undefined}
            data-cited={atCited(line) ? 'true' : undefined}
          >
            {number(line.kind === 'del' ? line : undefined, line.old, first)}
            {number(line.kind === 'del' ? undefined : line, line.new, first)}
            {sign(line)}
            <code>
              {said(line)}
              <Text line={line} spans={colours?.get(line)} />
              {tags(line)}
            </code>
          </div>
          {under(line)}
        </Fragment>
      );
    }
    return (
      <Fragment key={row.key}>
        <div className="rv-srow">
          {([row.left, row.right] as const).map((l, side) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: two sides
              key={side}
              className="rv-ln"
              data-kind={l?.kind ?? 'none'}
              data-moved={l?.moved !== undefined ? 'true' : undefined}
              data-sel={l && chosen(l) ? 'true' : undefined}
              data-cited={l && atCited(l) ? 'true' : undefined}
            >
              {number(
                side === 0 && l?.kind === 'ctx' ? undefined : l,
                side === 0 ? l?.old : l?.new,
                first,
              )}
              {sign(l)}
              <code>
                {l ? (
                  <>
                    {said(l)}
                    <Text line={l} spans={colours?.get(l)} />
                    {tags(l)}
                  </>
                ) : null}
              </code>
            </div>
          ))}
        </div>
        {row.left && row.left !== row.right ? under(row.left) : null}
        {under(row.right)}
      </Fragment>
    );
  };

  const chunks: Row[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) chunks.push(rows.slice(i, i + CHUNK));
  const firstPick = rows.find((r) => r.t === 'line' || r.t === 'pair');
  // A part of a long file is drawn when it comes into sight, or at once when it holds the line
  // asked for.
  const holdsTarget = (chunk: Row[]) =>
    chunk.some((r) => {
      const lines = r.t === 'line' ? [r.line] : r.t === 'pair' ? [r.left, r.right] : [];
      return lines.some(
        (l) =>
          l &&
          (atCited(l) ||
            (!!targetRow && numOf(l) === targetRow.end && sideOf(l) === targetRow.anchor.side)),
      );
    });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrows move between its line buttons
    <div ref={root} className={props.unified ? 'rv-lines' : 'rv-lines rv-split'} onKeyDown={walk}>
      {chunks.map((chunk, c) => (
        <Lazy
          // biome-ignore lint/suspicious/noArrayIndexKey: chunks are positions
          key={c}
          eager={c === 0 || holdsTarget(chunk)}
          estimate={chunk.length * LINE}
        >
          {() => chunk.map((row) => draw(row, row === firstPick))}
        </Lazy>
      ))}
      {file.gone.length > 0 ? (
        <div className="rv-gone">
          <h4>{cw('code.goneHunks', { n: props.prior })}</h4>
          {file.gone.map((hunk, g) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hunks are positions
            <div key={g} className="rv-gonehunk">
              <div className="rv-gap">{hunk.header}</div>
              {hunk.lines.map((l, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines never reorder
                <div key={i} className="rv-ln" data-kind={l.kind}>
                  <span className="rv-num">{l.old ?? ''}</span>
                  <span className="rv-num">{l.new ?? ''}</span>
                  {sign(l)}
                  <code>
                    {said(l)}
                    {l.text || ' '}
                  </code>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
