import type { MouseEvent, ReactNode } from 'react';
import type { FeedEvent } from '../../activity.ts';
import { approvedWord } from '../../approved-word.ts';
import { SetAsideMark, UnheardMark } from '../../components/Unheard.tsx';
import { agentOf, isStuck } from '../../derive/toca.ts';
import { whenText } from '../../derive/when.ts';
import type { GridColumn } from '../../grid.ts';
import { t } from '../../i18n/i18n.ts';
import { AgentMark, Checkbox, EnumChip, SeverityBars, StepPill } from '../../kit/Marks.tsx';
import { laneOf } from '../../lanes/geometry.ts';
import type { LaneBlock } from '../../lanes/LaneList.tsx';
import { lookOf } from '../../lanes/looks.ts';
import {
  type AssistantHere,
  connectedAgents,
  noAgents,
  speakingOf,
  spokenNames,
  unheard,
} from '../../listening.ts';
import { parentOf } from '../../nesting.ts';
import { hushLine, noticeLine, sessionWord } from '../../notice.ts';
import type { Agent } from '../../presence.ts';
import { stateWordIn, typeWord, valueWordIn } from '../../preset-words.ts';
import { openLabel } from '../../relations.ts';
import { roundOf } from '../../rounds.ts';
import type { CollectionView, Item } from '../../types.ts';
import { type Entry, rowWords, severityOf, signalOf, tablaCells } from './model.ts';
import { cellClass } from './table.ts';

// The rows of Lista (board rows on the lanes, mock:1725-1733) and Tabla (40 px rows whose cells
// share the table's tracks, mock:1694-1710), built as LaneList blocks from the board's entries.

export type RowCtx = {
  collection: CollectionView;
  now: number;
  feed: readonly FeedEvent[];
  selected: string | undefined;
  ticked: ReadonlySet<string>;
  // Whether a parent's children show (the fold button's state, which leads the rows').
  open: (id: string) => boolean;
  onFold: (id: string) => void;
  onTick: (id: string, shift: boolean) => void;
  // The agents seen, to mark what waits for an agent while none listens; absent, nothing is marked.
  agents?: readonly Agent[] | null | undefined;
  // The agents at work (workingAgents): what nobody hears then waits in the queue.
  busy?: readonly string[];
  // Where the assistant stands (assistantHere of `app.assistant`): «no worker», never «no agent»,
  // while it is there (D-596db5).
  assistant?: AssistantHere | undefined;
  // The on-screen guide's name for the step headings of a board of the person's own (Studio's).
  guide?: string | undefined;
};

const MIN = 60_000;

// How long, as a row says it: 12 min, 3 h, 2 días.
export function since(iso: string, now: number): string {
  const m = (now - Date.parse(iso)) / MIN;
  if (m < 1) return t('when.now');
  if (m < 60) return t('when.minutes', { minutes: Math.floor(m) });
  if (m < 1440) return t('when.hours', { hours: Math.round(m / 60) });
  if (m < 2880) return t('when.yesterday');
  return t('when.days', { count: Math.round(m / 1440) });
}

export function Who({ item, feed }: { item: Item; feed: readonly FeedEvent[] }) {
  if (item.turn === 'human') return <AgentMark you />;
  return <AgentMark name={agentOf(item, feed)} />;
}

export function FoldButton({
  item,
  n,
  open,
  onFold,
}: {
  item: Item;
  n: number;
  open: boolean;
  onFold: (id: string) => void;
}) {
  const click = (e: MouseEvent) => {
    e.stopPropagation();
    onFold(item.id);
  };
  return (
    <button
      type="button"
      className="fold"
      data-fold={item.id}
      aria-expanded={open}
      aria-label={t(open ? 'list.fold' : 'list.show', { count: n, id: item.id })}
      onClick={click}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <svg className="fg" viewBox="0 0 8 8" aria-hidden="true">
        <path d="M1.5 2.75 4 5.25l2.5-2.5" />
      </svg>
      {t('boardView.inside', { count: n })}
    </button>
  );
}

// Children's progress: one bar each, in the colour of whose turn it is (yours, an agent's, closed),
// and how many are open. kids: the children listed under it; the summary counts the rest.
function Progress({ item, kids }: { item: Item; kids: readonly Item[] }) {
  const c = item.children;
  if (!c || c.total === 0) return null;
  const turns: string[] = kids.map((k) =>
    k.turn === 'human' ? 'you' : k.turn === 'none' ? 'done' : 'ag',
  );
  const closedLeft = Math.max(0, c.done + c.discarded - turns.filter((x) => x === 'done').length);
  const openLeft = Math.max(0, c.total - turns.length - closedLeft);
  for (let i = 0; i < openLeft; i++) turns.push('ag');
  for (let i = 0; i < closedLeft; i++) turns.push('done');
  const order = { you: 0, ag: 1, done: 2 } as Record<string, number>;
  turns.sort((x, y) => (order[x] ?? 1) - (order[y] ?? 1));
  const bars: ReactNode[] = turns.map((cls, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: bars only differ by colour, in a fixed order
    <i key={i} className={cls} />
  ));
  return (
    <span className="mpt">
      <span className="sep">·</span>
      <span className="prog">{bars}</span>
      <span className="po">{openLabel(c)}</span>
    </span>
  );
}

const rowBase = (e: Extract<Entry, { kind: 'row' }>, ctx: RowCtx) => ({
  kind: 'row' as const,
  key: e.item.id,
  lane: laneOf(e.item.turn),
  look: lookOf(e.item, ctx.now),
  sec: `g:${e.sec}`,
  child: e.child,
  selected: ctx.selected === e.item.id,
});

function groupBlock(e: Extract<Entry, { kind: 'group' }>, ctx: RowCtx): LaneBlock {
  return {
    kind: 'sec',
    key: `sec:${e.key}`,
    title: e.title,
    count: e.count,
    ...(ctx.guide ? { guide: ctx.guide } : {}),
  };
}

// ---- Lista ----

// The children of each parent listed, wherever each sits (under it, or on another step's group).
function kidsUnder(entries: readonly Entry[]): Map<string, Item[]> {
  const out = new Map<string, Item[]>();
  for (const e of entries) {
    if (e.kind !== 'row') continue;
    const parent = parentOf(e.item);
    if (parent) out.set(parent, [...(out.get(parent) ?? []), e.item]);
  }
  return out;
}

export function listaBlocks(entries: readonly Entry[], ctx: RowCtx): LaneBlock[] {
  const kids = kidsUnder(entries);
  return entries.map((e): LaneBlock => {
    if (e.kind === 'group') return groupBlock(e, ctx);
    const it = e.item;
    // Done with its branch not merged yet reads as approved, never as Done (P6-12).
    const word =
      it.merge === 'waiting'
        ? t('boardView.approvedUnmerged')
        : (approvedWord(it) ?? stateWordIn(ctx.collection.types, it.state));
    const when = whenText(it, ctx.now);
    const stuck = isStuck(it, ctx.now);
    const round = roundOf(it, ctx.feed);
    // What the board's row shows (a repo, a branch, a kind), else the first choice set off its default.
    const placed = rowWords(it, ctx.collection);
    const signals =
      placed.length > 0 ? placed : [signalOf(it, ctx.collection)].filter((x): x is string => !!x);
    const sev = severityOf(it, ctx.collection);
    return {
      ...rowBase(e, ctx),
      ...(e.hidden ? { className: 'ghost folded' } : {}),
      content: (
        <>
          <div className="main-c">
            <div className="t" data-leaf="" data-title="">
              <span className="tt" data-s={`${it.id}:t`}>
                {it.title}
              </span>
              {e.kids > 0 ? (
                <FoldButton item={it} n={e.kids} open={ctx.open(it.id)} onFold={ctx.onFold} />
              ) : null}
            </div>
            <div className="m" data-leaf="">
              <span className="id" data-s={`${it.id}:id`}>
                {it.id}
              </span>
              <span className="mpt">
                <span className="sep">·</span>
                <span className={it.turn === 'human' ? 'stp you' : 'stp'}>{word}</span>
              </span>
              {it.merge === 'merged' ? (
                <span className="mpt">
                  <span className="sep">·</span>
                  <span>{t('boardView.merged')}</span>
                </span>
              ) : null}
              {kids.has(it.id) ? <Progress item={it} kids={kids.get(it.id) ?? []} /> : null}
              {/* An agent that left is said by the age column («left at 04:32»), which keeps its
                  whole words beside an item's panel; the line says it too only for one gone quiet
                  (D-d4d0e3: said twice, the parts of the line shrank to «F…» and «lef…»). */}
              {stuck && it.expiredLease && !it.expiredLease.gone ? (
                <span className="mpt">
                  <span className="sep">·</span>
                  <span className="warn">
                    {t('boardView.quiet', {
                      time: since(it.expiredLease.expiresAt, ctx.now),
                      session: sessionWord(it.expiredLease.session),
                    })}
                  </span>
                </span>
              ) : noticeLine(it) ? (
                <span className="mpt" data-notice="">
                  <span className="sep">·</span>
                  {/* Cut to the row's width, it says the whole in its tooltip. */}
                  <span data-tip={noticeLine(it) ?? ''}>{noticeLine(it)}</span>
                </span>
              ) : hushLine(it, ctx.now) ? (
                <span className="mpt" data-notice="">
                  <span className="sep">·</span>
                  <span data-tip={hushLine(it, ctx.now) ?? ''}>{hushLine(it, ctx.now)}</span>
                </span>
              ) : round > 1 ? (
                <span className="mpt">
                  <span className="sep">·</span>
                  <span className="round">{t('boardView.round', { n: round })}</span>
                </span>
              ) : null}
              {signals.map((signal) => (
                <span key={signal} className="mpt sig">
                  <span className="sep">·</span>
                  <span>{signal}</span>
                </span>
              ))}
              {it.setAside ? <SetAsideMark by={it.setAside.by} /> : null}
              {unheard(it, ctx.agents, ctx.now) ? (
                <UnheardMark
                  busy={spokenNames(ctx.busy ?? [], ctx.agents, it.answerFor)}
                  nobody={noAgents(ctx.agents)}
                  connected={connectedAgents(speakingOf(ctx.agents, it.answerFor))}
                  assistant={ctx.assistant}
                  board={it.collection}
                />
              ) : null}
            </div>
          </div>
          <span className="sev" data-leaf="">
            {sev === null ? null : <SeverityBars level={sev} />}
          </span>
          <span className="who" data-leaf="" data-s={`${it.id}:who`}>
            <Who item={it} feed={ctx.feed} />
          </span>
          <span className={when.warn ? 'age warn' : 'age'} data-leaf="" data-s={`${it.id}:when`}>
            {when.text}
          </span>
        </>
      ),
    };
  });
}

// ---- Tabla ----

function Cell({ column, item, ctx }: { column: GridColumn; item: Item; ctx: RowCtx }) {
  const cls = `c ${cellClass(column.key)}`;
  const after = column.kind !== 'id' && column.kind !== 'title';
  const pad = after ? { paddingLeft: 'var(--gap)' } : undefined;
  const word = (v: string) => valueWordIn(ctx.collection.types, column.key, v);
  switch (column.kind) {
    case 'id':
      return (
        <span className={cls} data-leaf="">
          <span className="id" data-s={`${item.id}:id`}>
            {item.id}
          </span>
        </span>
      );
    case 'state': {
      const tone = item.turn === 'human' ? 'you' : item.turn === 'none' ? 'none' : undefined;
      return (
        <span className={cls} style={pad} data-leaf="">
          {/* A discard reads as its motive (Duplicado), plain Descartado without one. */}
          <StepPill {...(tone ? { tone } : {})}>{tablaCells(item, ctx).step}</StepPill>
        </span>
      );
    }
    case 'type': {
      const type = ctx.collection.types.find((ty) => ty.name === item.type);
      return (
        <span className={cls} style={pad} data-leaf="">
          <EnumChip>{typeWord(type, item.type)}</EnumChip>
        </span>
      );
    }
    case 'severity': {
      const sev = severityOf(item, ctx.collection);
      const v = item.fields[column.key];
      return (
        <span className={cls} style={pad} data-leaf="">
          {sev === null ? null : (
            <span className="svw">
              <SeverityBars level={sev} {...(v ? { label: word(v) } : {})} />
              <span className="sw">{v ? word(v) : ''}</span>
            </span>
          )}
        </span>
      );
    }
    case 'enum': {
      const v = item.fields[column.key];
      return (
        <span className={cls} style={pad} data-leaf="">
          {v ? <EnumChip>{word(v)}</EnumChip> : null}
        </span>
      );
    }
    case 'text':
      return (
        <span className={cls} style={pad} data-leaf="">
          {item.fields[column.key] ?? ''}
        </span>
      );
    case 'who': {
      // Whose turn it is; an agent's lease (its time left) is the tooltip.
      const cells = tablaCells(item, ctx);
      return (
        <span
          className={`${cls} who`}
          style={pad}
          data-leaf=""
          data-s={`${item.id}:who`}
          title={cells.lease}
        >
          {cells.ended ? <span className="endt">—</span> : <Who item={item} feed={ctx.feed} />}
        </span>
      );
    }
    case 'age':
      // How long the item has been where it is.
      return (
        <span className={`${cls} age r`} style={pad} data-leaf="" data-s={`${item.id}:when`}>
          {tablaCells(item, ctx).age}
        </span>
      );
    default:
      return null;
  }
}

export function tablaBlocks(
  entries: readonly Entry[],
  columns: readonly GridColumn[],
  ctx: RowCtx,
): LaneBlock[] {
  return entries.map((e): LaneBlock => {
    if (e.kind === 'group') return groupBlock(e, ctx);
    const it = e.item;
    const ticked = ctx.ticked.has(it.id);
    const cls = ['trow', ticked ? 'ticked' : '', e.hidden ? 'ghost folded' : '']
      .filter(Boolean)
      .join(' ');
    return {
      ...rowBase(e, ctx),
      className: cls,
      content: (
        <>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: stops the row opening on a tick */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside takes the keys */}
          <span className="c ckc" data-leaf="" onClick={(ev) => ev.stopPropagation()}>
            <Checkbox
              checked={ticked}
              aria-label={t('grid.select', { id: it.id })}
              onChange={() => undefined}
              onClick={(ev) => {
                ev.stopPropagation();
                ctx.onTick(it.id, ev.shiftKey);
              }}
              onKeyDown={(ev) => ev.stopPropagation()}
            />
          </span>
          {columns.map((c) =>
            c.kind === 'title' ? (
              <span key={c.key} className="c tcell" data-leaf="" data-title="">
                <span className="tt" data-s={`${it.id}:t`}>
                  {it.title}
                </span>
                {e.kids > 0 ? (
                  <FoldButton item={it} n={e.kids} open={ctx.open(it.id)} onFold={ctx.onFold} />
                ) : null}
              </span>
            ) : (
              <Cell key={c.key} column={c} item={it} ctx={ctx} />
            ),
          )}
        </>
      ),
    };
  });
}
