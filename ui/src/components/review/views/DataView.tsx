import {
  memo,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { fileViewOf } from '../../evidence/file-view.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import { placeAsked, useReview } from '../context.tsx';
import {
  badJson,
  type Cell,
  type JsonDiff,
  type JsonLine,
  jsonLines,
  readJson,
  readTable,
  separatorOf,
  type Table,
} from '../data-diff.ts';
import { earlierKey, fileRound, type ReviewItem } from '../model.ts';
import type { Anchor, ReviewNote } from '../notes.ts';
import { cellPlace, pathPlace } from '../stale.ts';
import { useTexts } from '../use-text.ts';
import { useGrid, useRows } from '../window-list.tsx';
import { rv } from '../words.ts';
import { cw } from '../words-code.ts';
import { TooLarge, Unreadable } from './CantShow.tsx';
import { CodeView } from './CodeView.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { Said } from './Said.tsx';

// Data at its best: rows found by their key and cells that changed, or the paths of a JSON that
// differ, never a line diff. A note goes on a cell (the row by its key) or on a path. A file of any
// size: only the rows near the screen are drawn.

const ROW = 34;
const LINE = 24;
const CHAR = 7.6;
// Past this many columns, only the ones in sight are drawn, like the rows.
const WIDE = 40;

// One value chosen: whole, as it was and as it is, with the way to write a note on it.
function Picked({
  where,
  before,
  after,
  differs,
  label,
  onNote,
}: {
  where: string;
  before: string | undefined;
  after: string | undefined;
  differs: boolean;
  label: string;
  onNote: () => void;
}) {
  const shown = (v: string | undefined) =>
    v === undefined ? cw('data.gone') : v || cw('data.empty');
  return (
    // No live region: at every cell the person moves to, the whole panel would be read out after it.
    <div className="rv-picked">
      <code className="rv-where">{where}</code>
      {/* A long value scrolls in its own box, which the keyboard reaches. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls needs the keyboard */}
      <section className="rv-picked-v" tabIndex={0} aria-label={cw('data.value')}>
        {differs ? (
          <>
            <del>
              <Said what="before" />
              {shown(before)}
            </del>
            <ins>
              <Said what="now" />
              {shown(after)}
            </ins>
          </>
        ) : (
          <span>{shown(after ?? before)}</span>
        )}
      </section>
      <button type="button" className="btn primary sm" onClick={onNote}>
        {label}
      </button>
    </div>
  );
}

// The line of a JSON, or its path in the list of changes, shown whole.
type Chosen = { path: string; text?: string; value?: string | undefined };

// The notes on this data, each with where it is and the way there.
type Noted = { note: ReviewNote; where: string; stale: boolean; show?: () => void };

function Noted({ item, list }: { item: ReviewItem; list: Noted[] }) {
  const review = useReview();
  const notes = review.notesOf(item);
  if (list.length === 0) return null;
  return (
    <div className="rv-datanotes">
      {list.map(({ note, where, stale, show }) => (
        <NoteRow
          key={note.id}
          number={notes.indexOf(note) + 1}
          text={note.text}
          earlier={
            note.evidence !== item.after.id
              ? (note.round ?? item.priorRound ?? item.round - 1)
              : undefined
          }
          stale={stale}
          where={where}
          onShow={show}
        />
      ))}
    </div>
  );
}

// ---- a table ----
// A column as it is said: one for cells past the header has no name of its own.
const colName = (table: Table, col: string) =>
  table.unnamed.includes(col) ? cw('data.unnamed', { n: col.slice(1).trim() }) : col;

// On a phone the columns are as narrow as what they hold, and a long one is cut sooner (the cell
// opens whole), so what changed is in sight without scrolling sideways.
function widthsOf(table: Table, narrow: boolean): number[] {
  const widths = table.cols.map((c) => colName(table, c).length);
  const sample = Math.min(table.length, 200);
  for (let i = 0; i < sample; i++)
    table.row(i).cells.forEach((cell, c) => {
      const before = cell.changed ? (cell.before?.length ?? 0) + 1 : 0;
      const length = before + (cell.after ?? cell.before ?? '').length;
      if (length > (widths[c] ?? 0)) widths[c] = length;
    });
  const [least, most] = narrow ? [3, 15] : [7, 36];
  return widths.map((w) => Math.round(Math.max(least, Math.min(most, w + 1)) * CHAR + 24));
}

type Acts = {
  pin: (row: string, col: string, value: string) => void;
  pick: (at: { row: string; col: string }) => void;
  at: (cursor: { row: number; col: number }) => void;
};

// The notes on a row's cells, as one string («column number», one to a line), so a row without a
// change in them is not drawn again.
const notedOn = (noted: ReadonlyMap<string, number>, row: string, cols: readonly string[]) =>
  noted.size === 0
    ? ''
    : cols
        .flatMap((col) => {
          const number = noted.get(`${row}\u0000${col}`);
          return number ? [`${col}\u0000${number}`] : [];
        })
        .join('\n');

// One row, drawn once while nothing on it changes: a scroll only draws the rows that come in.
const Line = memo(function Line({
  table,
  n,
  i,
  from,
  to,
  cursor,
  picked,
  drafted,
  noted,
  acts,
}: {
  table: Table;
  n: number;
  i: number;
  from: number;
  to: number;
  cursor: number;
  picked: string | undefined;
  drafted: string | undefined;
  noted: string;
  acts: RefObject<Acts>;
}) {
  const row = table.row(n);
  const numbers = new Map(
    noted.split('\n').map((line) => line.split('\u0000') as [string, string]),
  );
  return (
    <tr className="rv-tr" aria-rowindex={i + 2} data-status={row.status}>
      <th className="rv-td rv-state" scope="row">
        <span aria-hidden="true">
          {row.status === 'added'
            ? '+'
            : row.status === 'removed'
              ? '−'
              : row.status === 'changed'
                ? '~'
                : ''}
        </span>
        <span className="visually-hidden">{cw(`data.status.${row.status}`)}</span>
      </th>
      {from > 0 ? <td aria-hidden="true" /> : null}
      {table.cols.slice(from, to).map((col, k) => {
        const c = from + k;
        const cell = row.cells[c] as Cell;
        const number = numbers.get(col);
        const value = cell.after ?? cell.before ?? '';
        return (
          <td
            key={col}
            className="rv-td"
            aria-colindex={c + 2}
            data-changed={cell.changed ? 'true' : undefined}
            data-new={table.colsAdded.includes(col) ? 'true' : undefined}
            data-gone={table.colsRemoved.includes(col) ? 'true' : undefined}
            data-noted={number || drafted === col ? 'true' : undefined}
            data-picked={picked === col ? 'true' : undefined}
          >
            <button
              type="button"
              className="rv-cell"
              data-at={`${i}:${c}`}
              tabIndex={cursor === c ? 0 : -1}
              title={value}
              // A cell is cut to its column: the one the keyboard is on is shown whole above.
              onFocus={() => {
                acts.current.at({ row: i, col: c });
                acts.current.pick({ row: row.key, col });
              }}
              // Enter writes the note; a tap shows the value whole first.
              onClick={(e) =>
                e.detail === 0
                  ? acts.current.pin(row.key, col, value)
                  : acts.current.pick({ row: row.key, col })
              }
              onDoubleClick={() => acts.current.pin(row.key, col, value)}
            >
              {cell.changed ? (
                <>
                  <del>
                    <Said what="before" />
                    {cell.before}
                  </del>{' '}
                  <ins>
                    <Said what="now" />
                    {cell.after}
                  </ins>
                </>
              ) : (
                value
              )}
              {number ? <sup>{number}</sup> : null}
            </button>
          </td>
        );
      })}
      {to < table.cols.length ? <td aria-hidden="true" /> : null}
    </tr>
  );
});

function TableView({
  item,
  table,
  hasBefore,
}: {
  item: ReviewItem;
  table: Table;
  hasBefore: boolean;
}) {
  const review = useReview();
  const [only, setOnly] = useState(hasBefore && table.differing.length > 0);
  const [picked, setPicked] = useState<{ row: string; col: string } | null>(null);
  const [scroll, setScroll] = useState({ left: 0, width: 1400 });
  const scroller = useRef<HTMLDivElement>(null);
  const notes = review.notesOf(item);
  const count = only ? table.differing.length : table.length;
  const rows = useRows(count, ROW);
  const rowAt = (i: number) => (only ? (table.differing[i] ?? 0) : i);

  const widths = useMemo(() => widthsOf(table, !!review.phone), [table, review.phone]);
  const lefts = useMemo(() => {
    const out = [44];
    for (const w of widths) out.push((out.at(-1) ?? 0) + w);
    return out;
  }, [widths]);
  const wide = table.cols.length > WIDE;
  let from = 0;
  let to = table.cols.length;
  if (wide) {
    while (from < to - 1 && (lefts[from + 1] ?? 0) < scroll.left - 200) from++;
    to = from;
    while (to < table.cols.length && (lefts[to] ?? 0) < scroll.left + scroll.width + 200) to++;
  }
  const columns = table.cols.slice(from, to).map((col, i) => ({ col, c: from + i }));
  const total = lefts.at(-1) ?? 0;
  // The state's track, the columns drawn, and what is left of the others at each side.
  const tracks = [
    { key: 'state', width: 44 },
    ...(from > 0 ? [{ key: 'left', width: (lefts[from] ?? 44) - 44 }] : []),
    ...columns.map(({ col, c }) => ({ key: `c${col}`, width: widths[c] ?? 0 })),
    ...(to < table.cols.length ? [{ key: 'right', width: total - (lefts[to] ?? 0) }] : []),
  ];

  const { reveal } = rows;
  const show = useCallback(
    (row: number, col: number) => {
      reveal(row);
      const el = scroller.current;
      if (!el || !wide) return;
      const left = lefts[col] ?? 0;
      if (left < el.scrollLeft || left + (widths[col] ?? 0) > el.scrollLeft + el.clientWidth)
        el.scrollLeft = Math.max(0, left - el.clientWidth / 3);
    },
    [reveal, wide, lefts, widths],
  );
  const grid = useGrid(count, table.cols.length, show);

  const pin = (key: string, col: string, value: string) =>
    review.pin(item, item.after, { t: 'cell', row: key, col, value });

  // The place a note was asked for: all the rows, the row in sight, the cell chosen.
  const [wanted, setWanted] = useState<{ row: string; col: string } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const row = table.indexOf(wanted.row);
    const col = table.cols.indexOf(wanted.col);
    if (row === undefined || col < 0) return setWanted(null);
    if (only) return setOnly(false);
    setPicked(wanted);
    setWanted(null);
    grid.go({ row, col });
  }, [wanted, only, table, grid]);

  const list: Noted[] = notes.flatMap((note) => {
    const a = note.anchor;
    if (a.t !== 'cell') return [];
    const earlier = note.evidence !== item.after.id;
    const place = cellPlace(table, a);
    const row = place.row === undefined ? undefined : table.key(place.row);
    return [
      {
        note,
        where: `${cw('data.row', { key: a.row })} · ${colName(table, a.col)}`,
        stale: earlier && place.stale,
        ...(row === undefined ? {} : { show: () => setWanted({ row, col: a.col }) }),
      },
    ];
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new ask moves the view
  useEffect(() => {
    const asked = placeAsked(review.focus, notes);
    if (asked?.t === 'cell') setWanted({ row: asked.row, col: asked.col });
  }, [review.focus]);

  const noted = new Map<string, number>();
  for (const n of notes)
    if (n.anchor.t === 'cell')
      noted.set(`${n.anchor.row}\u0000${n.anchor.col}`, notes.indexOf(n) + 1);
  const draft: Anchor | null = review.draft?.item === item.key ? review.draft.anchor : null;

  const chosen = picked ? table.indexOf(picked.row) : undefined;
  const chosenCell: Cell | undefined =
    chosen === undefined ? undefined : table.row(chosen).cells.find((c) => c.col === picked?.col);

  // Rows above and below the drawn ones, as two empty rows.
  const above = count === 0 ? 0 : rows.offset;
  const below = Math.max(0, rows.height - above - (rows.end - rows.first) * ROW);
  const spacer = (height: number) =>
    height > 0 ? (
      <tr className="rv-spacer" style={{ height }}>
        <td />
      </tr>
    ) : null;
  // What a row's cells call, the same object across draws so that a row drawn is not drawn again.
  const acts = useRef<Acts>({ pin, pick: setPicked, at: grid.setCursor });
  acts.current = { pin, pick: setPicked, at: grid.setCursor };
  const body = [];
  for (let i = rows.first; i < rows.end; i++) {
    const n = rowAt(i);
    const key = table.key(n);
    body.push(
      <Line
        key={n}
        table={table}
        n={n}
        i={i}
        from={from}
        to={to}
        cursor={grid.cursor.row === i ? grid.cursor.col : -1}
        picked={picked?.row === key ? picked.col : undefined}
        drafted={draft?.t === 'cell' && draft.row === key ? draft.col : undefined}
        noted={notedOn(noted, key, table.cols)}
        acts={acts}
      />,
    );
  }

  return (
    <div className="rv-data">
      <div className="rv-bar">
        <span className="rv-sum">
          {hasBefore ? (
            <>
              {table.added > 0 ? (
                <i className="rv-add">{rv('data.added', { count: table.added })}</i>
              ) : null}
              {table.removed > 0 ? (
                <i className="rv-del">{rv('data.removed', { count: table.removed })}</i>
              ) : null}
              {table.changed > 0 ? (
                <i className="rv-chg">{rv('data.changed', { count: table.changed })}</i>
              ) : null}
              {table.colsAdded.length > 0 ? (
                <span className="rv-dim">
                  {rv('data.cols.added')}: {table.colsAdded.join(', ')}
                </span>
              ) : null}
              {table.colsRemoved.length > 0 ? (
                <span className="rv-dim">
                  {rv('data.cols.removed')}: {table.colsRemoved.join(', ')}
                </span>
              ) : null}
              {table.differing.length === 0 ? (
                <span className="rv-dim">{cw('data.noChanges')}</span>
              ) : null}
            </>
          ) : (
            <b>{rv('data.rows', { count: table.length })}</b>
          )}
          <span className="rv-dim">
            {table.repeatedKeys
              ? cw('data.repeated', { col: table.keyCol })
              : cw('data.key', { col: table.keyCol })}
          </span>
        </span>
        {hasBefore && table.differing.length > 0 ? (
          <fieldset className="vw-mini rv-seg" aria-label={cw('data.filter')}>
            <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>
              {rv('data.onlyChanged')}
            </button>
            <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>
              {rv('data.all')}
            </button>
          </fieldset>
        ) : null}
      </div>
      <FileNotes item={item} />
      <Noted item={item} list={list} />
      <div
        ref={scroller}
        className="rv-tablewrap"
        onScroll={
          wide
            ? (e) =>
                setScroll({ left: e.currentTarget.scrollLeft, width: e.currentTarget.clientWidth })
            : undefined
        }
      >
        <table
          ref={grid.root as unknown as React.RefObject<HTMLTableElement>}
          className="rv-table"
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table walked by arrows is a grid
          role="grid"
          aria-label={cw('data.table')}
          aria-rowcount={count + 1}
          aria-colcount={table.cols.length + 1}
          style={{ width: total }}
          onKeyDown={grid.onKeyDown}
        >
          <colgroup>
            {tracks.map((t) => (
              <col key={t.key} style={{ width: t.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="rv-head" aria-rowindex={1}>
              <th scope="col" className="rv-th">
                <span aria-hidden="true">±</span>
              </th>
              {from > 0 ? <td aria-hidden="true" /> : null}
              {columns.map(({ col, c }) => (
                <th
                  key={col}
                  scope="col"
                  className="rv-th"
                  aria-colindex={c + 2}
                  title={colName(table, col)}
                  data-new={table.colsAdded.includes(col) ? 'true' : undefined}
                  data-gone={table.colsRemoved.includes(col) ? 'true' : undefined}
                >
                  {colName(table, col)}
                </th>
              ))}
              {to < table.cols.length ? <td aria-hidden="true" /> : null}
            </tr>
          </thead>
          <tbody ref={rows.ref as unknown as React.RefObject<HTMLTableSectionElement>}>
            {spacer(above)}
            {body}
            {spacer(below)}
          </tbody>
        </table>
      </div>
      {/* Under the table, its place always kept: choosing a cell never moves the rows, so a second
          press lands where the first did. */}
      {picked && chosen !== undefined && chosenCell ? (
        <Picked
          where={`${cw('data.row', { key: picked.row })} · ${colName(table, picked.col)}`}
          before={chosenCell.before}
          after={chosenCell.after}
          differs={chosenCell.changed}
          label={cw('data.cell.note')}
          onNote={() => pin(picked.row, picked.col, chosenCell.after ?? chosenCell.before ?? '')}
        />
      ) : count > 0 ? (
        <p className="rv-picked rv-dim">{cw('data.cell.pick')}</p>
      ) : null}
    </div>
  );
}

// ---- a JSON ----
function ChangeList({
  json,
  noteOf,
  onPick,
  onNote,
}: {
  json: JsonDiff;
  noteOf: (path: string) => number | undefined;
  onPick: (chosen: Chosen) => void;
  onNote: (path: string, value: string | undefined) => void;
}) {
  const rows = useRows(json.changes.length, 30);
  const grid = useGrid(json.changes.length, 1, rows.reveal);
  return (
    <section className="rv-changes">
      <h4>{rv('data.changes')}</h4>
      {json.changes.length === 0 ? <p className="rv-dim">{cw('data.sameJson')}</p> : null}
      <div ref={rows.ref} className="rv-rows" style={{ height: rows.height }}>
        <ul
          ref={grid.root as unknown as React.RefObject<HTMLUListElement>}
          style={{ transform: `translateY(${rows.offset}px)` }}
          onKeyDown={grid.onKeyDown}
        >
          {json.changes.slice(rows.first, rows.end).map((c, i) => {
            const at = rows.first + i;
            const number = noteOf(c.path);
            return (
              <li key={`${c.status}${c.path}`} data-status={c.status}>
                <button
                  type="button"
                  data-at={`${at}:0`}
                  tabIndex={grid.cursor.row === at ? 0 : -1}
                  onFocus={() => {
                    grid.setCursor({ row: at, col: 0 });
                    onPick({ path: c.path });
                  }}
                  onClick={(e) =>
                    e.detail === 0 ? onNote(c.path, c.after ?? c.before) : onPick({ path: c.path })
                  }
                  onDoubleClick={() => onNote(c.path, c.after ?? c.before)}
                >
                  <span className="rv-sign" aria-hidden="true">
                    {c.status === 'add' ? '+' : c.status === 'remove' ? '−' : '~'}
                  </span>
                  <code className="rv-path">{c.path}</code>
                  <span className="rv-vals">
                    {c.before !== undefined ? (
                      <del>
                        <Said what={c.status === 'remove' ? 'removed' : 'before'} />
                        {c.before}
                      </del>
                    ) : null}
                    {c.after !== undefined ? (
                      <ins>
                        <Said what={c.status === 'add' ? 'added' : 'now'} />
                        {c.after}
                      </ins>
                    ) : null}
                  </span>
                  {number ? <sup>{number}</sup> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function Tree({
  json,
  toggled,
  onToggle,
  noteOf,
  onPick,
  onNote,
  wanted,
  onReached,
}: {
  json: JsonDiff;
  toggled: ReadonlySet<string>;
  onToggle: (path: string) => void;
  noteOf: (path: string) => number | undefined;
  onPick: (chosen: Chosen) => void;
  onNote: (path: string, value: string | undefined) => void;
  wanted: string | null;
  onReached: () => void;
}) {
  const lines = useMemo(() => jsonLines(json, toggled), [json, toggled]);
  const rows = useRows(lines.length, LINE);
  const grid = useGrid(lines.length, 1, rows.reveal);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new list is one more step there
  useEffect(() => {
    if (wanted === null) return;
    const at = lines.findIndex((l) => l.path === wanted && !l.close);
    if (at >= 0) {
      grid.go({ row: at, col: 0 });
      return onReached();
    }
    // Folded away: the branches above it are opened one at a time.
    const above = lines.findLast((l) => l.folded !== undefined && wanted.startsWith(l.path));
    if (above) onToggle(above.path);
    else onReached();
  }, [wanted, lines]);
  const open = (line: JsonLine) => line.branch && line.folded === undefined;
  return (
    <section>
      <h4>{rv('data.tree')}</h4>
      <div
        className="rv-tree"
        ref={grid.root}
        role="tree"
        aria-label={rv('data.tree')}
        tabIndex={-1}
        onKeyDown={(e) => {
          const line = lines[grid.cursor.row];
          const wants = e.key === 'ArrowRight' ? false : e.key === 'ArrowLeft' ? true : null;
          if (line?.branch && wants !== null) {
            e.preventDefault();
            e.stopPropagation();
            if (open(line) === wants) onToggle(line.path);
            return;
          }
          grid.onKeyDown(e);
        }}
      >
        <div ref={rows.ref} className="rv-rows" style={{ height: rows.height }}>
          <div style={{ transform: `translateY(${rows.offset}px)` }}>
            {lines.slice(rows.first, rows.end).map((l, i) => {
              const at = rows.first + i;
              const number = l.close ? undefined : noteOf(l.path);
              return (
                <div
                  key={`${l.path}${l.close ? ']' : ''}`}
                  className="rv-jl"
                  data-status={l.status === 'same' ? undefined : l.status}
                  style={{ paddingLeft: `${Math.min(l.depth, 24) * 16 + 8}px` }}
                >
                  {l.branch ? (
                    <button
                      type="button"
                      className="rv-jfold"
                      tabIndex={-1}
                      aria-expanded={l.folded === undefined}
                      aria-label={`${cw(l.folded === undefined ? 'data.close' : 'data.open')} ${l.path}`}
                      onClick={() => onToggle(l.path)}
                    >
                      {l.folded === undefined ? '▾' : '▸'}
                    </button>
                  ) : (
                    <span className="rv-jfold" />
                  )}
                  <button
                    type="button"
                    className="rv-jbtn"
                    role="treeitem"
                    aria-level={l.depth + 1}
                    {...(l.branch && !l.close ? { 'aria-expanded': l.folded === undefined } : {})}
                    disabled={l.close}
                    data-at={`${at}:0`}
                    tabIndex={grid.cursor.row === at ? 0 : -1}
                    title={l.text}
                    // A line is cut to the box: the one the keyboard is on is shown whole above.
                    onFocus={() => {
                      grid.setCursor({ row: at, col: 0 });
                      onPick({ path: l.path, text: l.text, value: valueIn(l) });
                    }}
                    onClick={(e) =>
                      e.detail === 0
                        ? onNote(l.path, valueIn(l))
                        : onPick({ path: l.path, text: l.text, value: valueIn(l) })
                    }
                    onDoubleClick={() => onNote(l.path, valueIn(l))}
                  >
                    {l.status === 'add' && !l.close ? <Said what="added" /> : null}
                    {l.status === 'remove' && !l.close ? <Said what="removed" /> : null}
                    {l.key !== undefined ? <span className="rv-key">"{l.key}"</span> : null}
                    {l.key !== undefined ? ': ' : ''}
                    {l.before !== undefined ? (
                      <del>
                        <Said what="before" />
                        {l.before}
                      </del>
                    ) : null}
                    {l.before !== undefined ? <Said what="now" /> : null}
                    <span className="rv-val">{l.text}</span>
                    {l.folded !== undefined ? (
                      <em className="rv-dim">
                        {' '}
                        {l.status === 'same' && json.hasBefore
                          ? l.text.startsWith('[')
                            ? cw('data.items', { count: l.folded })
                            : rv('data.keys', { count: l.folded })
                          : l.folded}
                      </em>
                    ) : null}
                    {number ? <sup>{number}</sup> : null}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

const valueIn = (l: JsonLine) => (l.branch ? undefined : l.text);

function JsonView({ item, json }: { item: ReviewItem; json: JsonDiff }) {
  const review = useReview();
  const notes = review.notesOf(item);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<Chosen | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const toggle = (path: string) =>
    setToggled((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const reached = useCallback(() => setWanted(null), []);
  const pin = (path: string, value?: string) =>
    review.pin(item, item.after, { t: 'path', path, ...(value ? { value } : {}) });

  // Where each note is: the server may have cut a long path, so it is found again.
  const numbers = new Map<string, number>();
  const list: Noted[] = notes.flatMap((note) => {
    const a = note.anchor;
    if (a.t !== 'path') return [];
    const place = pathPlace(json, a);
    const path = place.path ?? a.path;
    numbers.set(path, notes.indexOf(note) + 1);
    const stale = note.evidence !== item.after.id && place.stale;
    return [{ note, where: a.path, stale, show: () => setWanted(path) }];
  });
  const noteOf = (path: string) => numbers.get(path);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new ask moves the view
  useEffect(() => {
    const asked = placeAsked(review.focus, notes);
    if (asked?.t === 'path') setWanted(asked.path);
  }, [review.focus]);

  const change = json.changes.find((c) => c.path === picked?.path);

  return (
    <div className="rv-data rv-json">
      <FileNotes item={item} />
      <Noted item={item} list={list} />
      {json.hasBefore ? (
        <ChangeList json={json} noteOf={noteOf} onPick={setPicked} onNote={pin} />
      ) : null}
      <Tree
        json={json}
        toggled={toggled}
        onToggle={toggle}
        noteOf={noteOf}
        onPick={setPicked}
        onNote={pin}
        wanted={wanted}
        onReached={reached}
      />
      {picked ? (
        <Picked
          where={picked.path}
          before={change?.before}
          after={change ? change.after : picked.text}
          differs={change !== undefined}
          label={cw('data.path.note')}
          onNote={() => pin(picked.path, change ? (change.after ?? change.before) : picked.value)}
        />
      ) : (
        <p className="rv-picked rv-dim">{cw('data.path.pick')}</p>
      )}
    </div>
  );
}

export function DataReview({ item }: { item: ReviewItem }) {
  const review = useReview();
  const { roundOf } = useContext(ItemReview);
  const texts = useTexts(item.after, item.before);
  const isJson = fileViewOf(item.after) === 'json';
  const ready = texts.status === 'ready' ? texts : undefined;
  const table = useMemo(
    () =>
      ready && !isJson
        ? readTable(ready.before, ready.after, separatorOf(item.after.filename, ready.after))
        : null,
    [ready, isJson, item.after.filename],
  );
  const json = useMemo(
    () => (ready && isJson ? readJson(ready.before, ready.after) : null),
    [ready, isJson],
  );
  // One idea for the rail: the rows, by what happened to them when it was only one thing, or the
  // values that changed.
  let label: string | undefined;
  if (ready && table && ready.before !== undefined) {
    const { added, removed, changed } = table;
    const all = added + removed + changed;
    const only = added === all ? 'data.added' : removed === all ? 'data.removed' : undefined;
    label = all === 0 ? '' : rv(only ?? 'data.changed', { count: all });
  } else if (table) label = rv('data.rows', { count: table.length });
  else if (json)
    label = json.hasBefore
      ? rv('data.values', { count: json.changes.length })
      : rv(earlierKey(item));
  useEffect(() => {
    if (label !== undefined) review.size(item, label);
  }, [label, item, review]);
  // Drawn: the file counts as seen if it stands. A JSON that is not one is drawn by the code view,
  // which says so itself.
  const { showing } = review;
  const drawn = texts.status === 'ready' && (!!table || !!json);
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);

  if (texts.status === 'large')
    return (
      <>
        <FileNotes item={item} failed />
        <TooLarge after={item.after} before={item.before} />
      </>
    );
  if (texts.status === 'failed')
    return (
      <>
        <FileNotes item={item} failed />
        <Unreadable file={item.after.id} name={item.after.filename} onRetry={texts.retry} />
      </>
    );
  if (!ready)
    return (
      <p className="rv-wait" role="status">
        {rv('opening')}
      </p>
    );
  if (table) return <TableView item={item} table={table} hasBefore={ready.before !== undefined} />;
  if (json) return <JsonView item={item} json={json} />;
  // With no earlier round of its own, the file before is of this same round.
  const round =
    badJson(ready.before, ready.after) === 'before'
      ? (item.priorRound ?? item.round)
      : fileRound(item, roundOf);
  return (
    <div className="rv-notjson">
      <p className="rv-dim" role="status">
        {round ? cw('data.notJson', { n: round }) : cw('data.notJson.file')}
      </p>
      <CodeView item={item} />
    </div>
  );
}
