import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../../kit/Icon.tsx';
import {
  type CodeFile,
  type CodeHunk,
  type CodeLine,
  readDiff,
  splitRows,
  unifiedOf,
} from '../code-diff.ts';
import { composing, useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import type { Anchor } from '../notes.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';

// A code diff at its best: files folded when nobody writes them, only what is new since the round
// before opened, the words that changed marked inside the line, blocks that moved said so, the
// unchanged spans between hunks said in one line. Unified everywhere; split on the desk. A note goes
// on a line or on a range of lines, by the line's number on its old or its new side.

type Sel = { file: string; side: 'old' | 'new'; from: number; to: number };

const numOf = (l: CodeLine) => (l.kind === 'del' ? l.old : l.new);
const sideOf = (l: CodeLine): 'old' | 'new' => (l.kind === 'del' ? 'old' : 'new');

function Words({ line }: { line: CodeLine }) {
  if (!line.words) return <>{line.text || ' '}</>;
  return (
    <>
      {line.words.map((p, i) =>
        p.op === 'same' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: pieces never reorder
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: pieces never reorder
          <mark key={i} data-op={p.op}>
            {p.text}
          </mark>
        ),
      )}
    </>
  );
}

export function CodeView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const phone = review.phone;
  const texts = useTexts(item.after, item.before);
  const isDiff = item.after.kind === 'diff';
  const [split, setSplit] = useState(false);
  const [onlyNew, setOnlyNew] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [sel, setSel] = useState<Sel | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const diff = useMemo(() => {
    if (texts.status !== 'ready') return null;
    if (isDiff) return readDiff(texts.after, texts.before);
    return readDiff(unifiedOf(item.after.filename, texts.before, texts.after));
  }, [texts, isDiff, item.after.filename]);
  const hasPrior = !!item.before && isDiff;
  const notes = review.notesOf(item);
  // Drawn: the file counts as seen if it stands.
  const { showing } = review;
  const drawn = texts.status === 'ready' && !!diff;
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);

  // The size, for the rail.
  useEffect(() => {
    if (!diff) return;
    const files = diff.files.filter((f) => !f.generated).length;
    review.size(
      item,
      `${rv('code.files', { count: files })} · +${diff.adds} −${diff.dels}${hasPrior && diff.fresh < files ? ` · ${diff.fresh} ${rv('state.new')}` : ''}`,
    );
  }, [diff, item, review, hasPrior]);

  // Keys of this view: F goes to the next hunk that is new.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || composing()) return;
      if (e.key !== 'f' && e.key !== 'F') return;
      const all = [...(root.current?.querySelectorAll<HTMLElement>('[data-fresh="true"]') ?? [])];
      if (all.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const here = root.current?.scrollTop ?? 0;
      const base = root.current?.getBoundingClientRect().top ?? 0;
      const list = e.shiftKey ? [...all].reverse() : all;
      const next =
        list.find((el) =>
          e.shiftKey
            ? el.getBoundingClientRect().top - base < -4
            : el.getBoundingClientRect().top - base > 40,
        ) ?? list[0];
      next?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      void here;
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  if (texts.status === 'loading') return <p className="rv-wait">{rv('opening')}</p>;
  if (texts.status === 'failed' || !diff)
    return (
      <p className="rv-wait">
        {rv('failed')}{' '}
        {texts.status === 'failed' ? (
          <button type="button" className="btn quiet sm" onClick={texts.retry}>
            {rv('retry')}
          </button>
        ) : null}
      </p>
    );

  const isOpen = (f: CodeFile) =>
    open[f.path] ?? (!f.generated && !(hasPrior && onlyNew && f.since === 'same'));
  const unifiedView = phone || !split;
  const prior = item.before ? undefined : undefined;
  void prior;
  const same = diff.files.filter((f) => !f.generated && f.since === 'same');

  const noteOn = (path: string, line: CodeLine) =>
    notes.filter(
      (n) =>
        n.anchor.t === 'lines' &&
        n.anchor.file === path &&
        (n.anchor.end ?? n.anchor.line) === numOf(line) &&
        n.anchor.side === sideOf(line),
    );

  const startNote = (file: CodeFile, lines: readonly CodeLine[]) => {
    if (!sel || sel.file !== file.path) return;
    const quote = lines
      .filter(
        (l) =>
          numOf(l) !== undefined &&
          (numOf(l) as number) >= sel.from &&
          (numOf(l) as number) <= sel.to &&
          sideOf(l) === sel.side,
      )
      .map((l) => l.text)
      .join('\n');
    const anchor: Anchor = {
      t: 'lines',
      file: file.path,
      line: sel.from,
      ...(sel.to !== sel.from ? { end: sel.to } : {}),
      side: sel.side,
      quote: quote.slice(0, 200),
    };
    setSel(null);
    review.pin(item, item.after, anchor);
  };

  const pick = (e: React.MouseEvent, file: CodeFile, line: CodeLine) => {
    const n = numOf(line);
    if (n === undefined) return;
    const side = sideOf(line);
    setSel((was) =>
      e.shiftKey && was && was.file === file.path && was.side === side
        ? { ...was, from: Math.min(was.from, n), to: Math.max(was.to, n) }
        : { file: file.path, side, from: n, to: n },
    );
  };

  const inSel = (file: CodeFile, line: CodeLine) => {
    const n = numOf(line);
    return (
      !!sel &&
      sel.file === file.path &&
      sel.side === sideOf(line) &&
      n !== undefined &&
      n >= sel.from &&
      n <= sel.to
    );
  };

  const row = (
    file: CodeFile,
    hunk: CodeHunk,
    line: CodeLine,
    key: string,
    flatLines: readonly CodeLine[],
  ) => {
    const n = numOf(line);
    const last = !!sel && inSel(file, line) && n === sel.to;
    const drafted =
      review.draft?.item === item.key &&
      review.draft.anchor.t === 'lines' &&
      review.draft.anchor.file === file.path &&
      n !== undefined &&
      n >= review.draft.anchor.line &&
      n <= (review.draft.anchor.end ?? review.draft.anchor.line);
    return (
      <Fragment key={key}>
        <div
          className="rv-ln"
          data-kind={line.kind}
          data-moved={line.moved !== undefined ? 'true' : undefined}
          data-sel={inSel(file, line) || drafted ? 'true' : undefined}
        >
          <button
            type="button"
            className="rv-num"
            tabIndex={-1}
            aria-label={rv('code.line')}
            onClick={(e) => pick(e, file, line)}
          >
            {line.old ?? ''}
          </button>
          <button
            type="button"
            className="rv-num"
            tabIndex={-1}
            aria-label={rv('code.line')}
            onClick={(e) => pick(e, file, line)}
          >
            {line.new ?? ''}
          </button>
          <span className="rv-sign" aria-hidden="true">
            {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}
          </span>
          <code>
            <Words line={line} />
            {line.moved !== undefined &&
            (line.kind === 'add' || line.kind === 'del') &&
            line.text.trim().length > 12 ? (
              <em className="rv-tag">{rv('code.moved')}</em>
            ) : null}
          </code>
        </div>
        {last ? (
          <div className="rv-pinrow">
            <button
              type="button"
              className="btn primary sm"
              onClick={() => startNote(file, flatLines)}
            >
              {rv('code.line')}
              {sel && sel.to !== sel.from ? ` ${sel.from}–${sel.to}` : ` ${n}`}
            </button>
            <button type="button" className="btn quiet sm" onClick={() => setSel(null)}>
              {rv('note.cancel')}
            </button>
          </div>
        ) : null}
        {noteOn(file.path, line).map((note) => (
          <div key={note.id} className="rv-noterow">
            <b>{notes.indexOf(note) + 1}</b>
            <span>{note.text}</span>
          </div>
        ))}
        {hunk ? null : null}
      </Fragment>
    );
  };

  return (
    <div className="rv-code" ref={root} data-phone={phone ? 'true' : undefined}>
      <div className="rv-bar">
        <span className="rv-sum">
          <b>{rv('code.files', { count: diff.files.filter((f) => !f.generated).length })}</b>
          <i className="rv-add">+{diff.adds}</i>
          <i className="rv-del">−{diff.dels}</i>
          {diff.files.some((f) => f.generated) ? (
            <span className="rv-dim">
              · {diff.files.filter((f) => f.generated).length} {rv('code.generated')}
            </span>
          ) : null}
        </span>
        <span className="rv-bar-r">
          {hasPrior ? (
            <fieldset className="vw-mini rv-seg" aria-label={rv('code.onlyNew')}>
              <button type="button" aria-pressed={onlyNew} onClick={() => setOnlyNew(true)}>
                {rv('code.onlyNew')}
              </button>
              <button type="button" aria-pressed={!onlyNew} onClick={() => setOnlyNew(false)}>
                {rv('code.all')}
              </button>
            </fieldset>
          ) : null}
          {phone ? null : (
            <fieldset className="vw-mini rv-seg" aria-label="Vista">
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
      {hasPrior && onlyNew && same.length > 0 ? (
        <p className="rv-dim rv-fold-note">
          {rv('code.sameFold', { count: same.length, prior: 1 })}
        </p>
      ) : null}
      {diff.files.map((file) => {
        const opened = isOpen(file);
        const lines = file.hunks.flatMap((h) => h.lines);
        if (
          hasPrior &&
          onlyNew &&
          file.since === 'same' &&
          !file.generated &&
          open[file.path] === undefined
        )
          return null;
        return (
          <section
            key={file.path}
            className="rv-file"
            data-open={opened ? 'true' : undefined}
            data-since={file.since}
            data-generated={file.generated ? 'true' : undefined}
          >
            <header>
              <button
                type="button"
                className="rv-fold"
                aria-expanded={opened}
                onClick={() => setOpen((o) => ({ ...o, [file.path]: !opened }))}
              >
                <Icon name="chevron" />
                <span className="rv-path">{file.path}</span>
              </button>
              {file.status === 'renamed' ? (
                <em className="rv-tag">{rv('code.renamed', { from: file.from ?? '' })}</em>
              ) : null}
              {file.status === 'added' ? (
                <em className="rv-tag" data-k="add">
                  {rv('code.added')}
                </em>
              ) : null}
              {file.status === 'deleted' ? (
                <em className="rv-tag" data-k="del">
                  {rv('code.deleted')}
                </em>
              ) : null}
              {file.generated ? (
                <em className="rv-tag">{rv(`code.generated.${file.generated}`)}</em>
              ) : null}
              {file.moved > 0 ? (
                <em className="rv-tag" data-k="moved">
                  {rv('code.moved')}
                </em>
              ) : null}
              {hasPrior && !file.generated && file.since !== 'none' ? (
                <em className="rv-tag" data-k={file.since === 'same' ? 'dim' : 'fresh'}>
                  {file.since === 'same' ? rv('code.same', { prior: 1 }) : rv('code.freshHunk')}
                </em>
              ) : null}
              <span className="rv-counts">
                <i className="rv-add">+{file.adds}</i>
                <i className="rv-del">−{file.dels}</i>
              </span>
            </header>
            {opened ? (
              file.hunks.map((hunk, hi) => {
                const hidden =
                  hasPrior &&
                  onlyNew &&
                  !hunk.fresh &&
                  file.since !== 'none' &&
                  open[`${file.path}#${hi}`] !== true;
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: hunks are positions
                    key={`${hunk.header}:${hi}`}
                    className="rv-hunk"
                    data-fresh={hunk.fresh && hasPrior ? 'true' : undefined}
                  >
                    {hunk.gap > 0 ? (
                      <div className="rv-gap">{rv('code.gap', { count: hunk.gap })}</div>
                    ) : null}
                    {hidden ? (
                      <button
                        type="button"
                        className="rv-seenhunk"
                        onClick={() => setOpen((o) => ({ ...o, [`${file.path}#${hi}`]: true }))}
                      >
                        {rv('code.same', { prior: 1 })} ·{' '}
                        {hunk.lines.filter((l) => l.kind === 'add' || l.kind === 'del').length}{' '}
                        {rv('code.show' in {} ? '' : 'show').toLowerCase()}
                      </button>
                    ) : unifiedView ? (
                      <div className="rv-lines">
                        {hunk.lines.map((l, li) => row(file, hunk, l, `${hi}:${li}`, lines))}
                      </div>
                    ) : (
                      <div className="rv-lines rv-split">
                        {splitRows(hunk.lines).map((r, ri) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder
                          <div key={`${hi}:${ri}`} className="rv-srow">
                            {([r.left, r.right] as const).map((l, side) => (
                              <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: two sides
                                key={side}
                                className="rv-ln"
                                data-kind={l?.kind ?? 'none'}
                                data-moved={l?.moved !== undefined ? 'true' : undefined}
                                data-sel={l && inSel(file, l) ? 'true' : undefined}
                              >
                                <button
                                  type="button"
                                  className="rv-num"
                                  tabIndex={-1}
                                  aria-label={rv('code.line')}
                                  onClick={(e) => l && pick(e, file, l)}
                                >
                                  {l
                                    ? side === 0
                                      ? l.kind === 'del' || l.kind === 'ctx'
                                        ? l.old
                                        : ''
                                      : l.new
                                    : ''}
                                </button>
                                <span className="rv-sign" aria-hidden="true">
                                  {l?.kind === 'add' ? '+' : l?.kind === 'del' ? '−' : ''}
                                </span>
                                <code>{l ? <Words line={l} /> : null}</code>
                              </div>
                            ))}
                            {r.right && sel && inSel(file, r.right) && numOf(r.right) === sel.to ? (
                              <div className="rv-pinrow">
                                <button
                                  type="button"
                                  className="btn primary sm"
                                  onClick={() => startNote(file, lines)}
                                >
                                  {rv('code.line')}{' '}
                                  {sel.from === sel.to ? sel.from : `${sel.from}–${sel.to}`}
                                </button>
                              </div>
                            ) : null}
                            {r.right
                              ? noteOn(file.path, r.right).map((note) => (
                                  <div key={note.id} className="rv-noterow">
                                    <b>{notes.indexOf(note) + 1}</b>
                                    <span>{note.text}</span>
                                  </div>
                                ))
                              : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            ) : file.generated ? (
              <p className="rv-foldedrow">
                {rv(`code.generated.${file.generated}`)} · {file.adds + file.dels}{' '}
                <button
                  type="button"
                  className="btn quiet sm"
                  onClick={() => setOpen((o) => ({ ...o, [file.path]: true }))}
                >
                  {rv('code.showGenerated')}
                </button>
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
