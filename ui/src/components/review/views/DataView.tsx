import { useEffect, useMemo, useState } from 'react';
import { useReview } from '../context.tsx';
import { diffJson, diffTable, type TableDiff } from '../data-diff.ts';
import type { ReviewItem } from '../model.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';

// Data at its best: rows found by their key and cells that changed, or the paths of a JSON that
// differ, never a line diff. A note goes on a cell (the row by its key) or on a path.

function Table({
  item,
  diff,
  hasBefore,
}: {
  item: ReviewItem;
  diff: TableDiff;
  hasBefore: boolean;
}) {
  const review = useReview();
  const [only, setOnly] = useState(hasBefore);
  const notes = review.notesOf(item);
  const rows = only ? diff.rows.filter((r) => r.status !== 'same') : diff.rows;
  const noteAt = (row: string, col: string) =>
    notes.find((n) => n.anchor.t === 'cell' && n.anchor.row === row && n.anchor.col === col);
  const drafted = (row: string, col: string) =>
    review.draft?.item === item.key &&
    review.draft.anchor.t === 'cell' &&
    review.draft.anchor.row === row &&
    review.draft.anchor.col === col;
  return (
    <div className="rv-data">
      <div className="rv-bar">
        <span className="rv-sum">
          {hasBefore ? (
            <>
              {diff.added > 0 ? (
                <i className="rv-add">{rv('data.added', { count: diff.added })}</i>
              ) : null}
              {diff.removed > 0 ? (
                <i className="rv-del">{rv('data.removed', { count: diff.removed })}</i>
              ) : null}
              {diff.changed > 0 ? (
                <i className="rv-chg">{rv('data.changed', { count: diff.changed })}</i>
              ) : null}
              {diff.colsAdded.length > 0 ? (
                <span className="rv-dim">
                  {rv('data.cols.added')}: {diff.colsAdded.join(', ')}
                </span>
              ) : null}
              {diff.colsRemoved.length > 0 ? (
                <span className="rv-dim">
                  {rv('data.cols.removed')}: {diff.colsRemoved.join(', ')}
                </span>
              ) : null}
            </>
          ) : (
            <b>{rv('data.rows', { count: diff.rows.length })}</b>
          )}
        </span>
        {hasBefore ? (
          <fieldset className="vw-mini rv-seg" aria-label="Filas">
            <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>
              {rv('data.onlyChanged')}
            </button>
            <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>
              {rv('data.all')}
            </button>
          </fieldset>
        ) : null}
      </div>
      <div className="rv-tablewrap">
        <table>
          <thead>
            <tr>
              <th aria-label="Estado" />
              {diff.cols.map((c) => (
                <th
                  key={c}
                  scope="col"
                  data-key={c === diff.keyCol ? 'true' : undefined}
                  data-new={diff.colsAdded.includes(c) ? 'true' : undefined}
                  data-gone={diff.colsRemoved.includes(c) ? 'true' : undefined}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.key}:${row.status}`} data-status={row.status}>
                <td className="rv-state" aria-label={row.status}>
                  {row.status === 'added'
                    ? '+'
                    : row.status === 'removed'
                      ? '−'
                      : row.status === 'changed'
                        ? '~'
                        : ''}
                </td>
                {row.cells.map((cell) => {
                  const note = noteAt(row.key, cell.col);
                  return (
                    <td
                      key={cell.col}
                      data-changed={cell.changed ? 'true' : undefined}
                      data-noted={note || drafted(row.key, cell.col) ? 'true' : undefined}
                    >
                      <button
                        type="button"
                        className="rv-cell"
                        title={rv('data.cell')}
                        onClick={() =>
                          review.pin(item, item.after, {
                            t: 'cell',
                            row: row.key,
                            col: cell.col,
                            value: cell.after ?? cell.before ?? '',
                          })
                        }
                      >
                        {cell.changed ? (
                          <>
                            <del>{cell.before}</del> <ins>{cell.after}</ins>
                          </>
                        ) : (
                          (cell.after ?? cell.before)
                        )}
                        {note ? <sup>{notes.indexOf(note) + 1}</sup> : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notes
        .filter((n) => n.anchor.t === 'cell')
        .map((n) => (
          <div key={n.id} className="rv-noterow">
            <b>{notes.indexOf(n) + 1}</b>
            <span>{n.text}</span>
          </div>
        ))}
    </div>
  );
}

function Json({
  item,
  before,
  after,
}: {
  item: ReviewItem;
  before: string | undefined;
  after: string;
}) {
  const review = useReview();
  const notes = review.notesOf(item);
  const diff = useMemo(() => diffJson(before, after), [before, after]);
  if (!diff) return <p className="rv-wait">{rv('failed')}</p>;
  const hasBefore = before !== undefined;
  const pin = (path: string, value?: string) =>
    review.pin(item, item.after, { t: 'path', path, ...(value ? { value } : {}) });
  return (
    <div className="rv-data rv-json">
      {hasBefore ? (
        <section className="rv-changes">
          <h4>{rv('data.changes')}</h4>
          {diff.changes.length === 0 ? <p className="rv-dim">{rv('diagram.same')}</p> : null}
          <ul>
            {diff.changes.map((c) => (
              <li key={`${c.status}${c.path}`} data-status={c.status}>
                <button type="button" onClick={() => pin(c.path, c.after ?? c.before)}>
                  <span className="rv-sign" aria-hidden="true">
                    {c.status === 'add' ? '+' : c.status === 'remove' ? '−' : '~'}
                  </span>
                  <code className="rv-path">{c.path}</code>
                  <span className="rv-vals">
                    {c.before !== undefined ? <del>{c.before}</del> : null}
                    {c.after !== undefined ? <ins>{c.after}</ins> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h4>{rv('data.tree')}</h4>
        <div className="rv-tree">
          {diff.lines.map((l, i) => {
            const note = notes.find((n) => n.anchor.t === 'path' && n.anchor.path === l.path);
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: lines are positions
                key={i}
                className="rv-jl"
                data-status={l.status}
                style={{ paddingLeft: `${l.depth * 18 + 8}px` }}
              >
                <button
                  type="button"
                  className="rv-jbtn"
                  disabled={l.close}
                  onClick={() => pin(l.path)}
                >
                  {l.key !== undefined ? <span className="rv-key">"{l.key}"</span> : null}
                  {l.key !== undefined ? ': ' : ''}
                  {l.before !== undefined ? <del>{l.before}</del> : null}{' '}
                  <span className="rv-val">{l.text}</span>
                  {l.folded !== undefined ? (
                    <em className="rv-dim"> {rv('data.keys', { count: l.folded })}</em>
                  ) : null}
                </button>
                {note ? (
                  <span className="rv-noterow inline">
                    <b>{notes.indexOf(note) + 1}</b> {note.text}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function DataReview({ item }: { item: ReviewItem }) {
  const review = useReview();
  const texts = useTexts(item.after, item.before);
  const isJson = /\.json$/i.test(item.after.filename);
  const sep = /\.tsv$/i.test(item.after.filename) ? '\t' : ',';
  const table = useMemo(
    () => (texts.status === 'ready' && !isJson ? diffTable(texts.before, texts.after, sep) : null),
    [texts, isJson, sep],
  );
  const json = useMemo(
    () => (texts.status === 'ready' && isJson ? diffJson(texts.before, texts.after) : null),
    [texts, isJson],
  );
  useEffect(() => {
    if (table && texts.status === 'ready' && texts.before !== undefined) {
      // One idea: the rows, by what happened to them when it was only one thing.
      const { added, removed, changed } = table;
      const all = added + removed + changed;
      const only = added === all ? 'data.added' : removed === all ? 'data.removed' : undefined;
      review.size(item, all === 0 ? '' : rv(only ?? 'data.changed', { count: all }));
    } else if (table) review.size(item, rv('data.rows', { count: table.rows.length }));
    if (json && texts.status === 'ready')
      review.size(
        item,
        texts.before === undefined
          ? rv(item.beforeFreed ? 'earlier.freed' : 'state.new')
          : rv('data.values', { count: json.changes.length }),
      );
  }, [table, json, texts, item, review]);
  // Drawn: the file counts as seen if it stands.
  const { showing } = review;
  const drawn = texts.status === 'ready' && (!!table || !!json);
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);
  if (texts.status === 'loading') return <p className="rv-wait">{rv('opening')}</p>;
  if (texts.status === 'failed') return <p className="rv-wait">{rv('failed')}</p>;
  if (isJson) return <Json item={item} before={texts.before} after={texts.after} />;
  return table ? <Table item={item} diff={table} hasBefore={texts.before !== undefined} /> : null;
}
