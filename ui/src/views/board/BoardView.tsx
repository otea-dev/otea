import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { viewsOf } from '../../../../src/core/board/analysis.ts';
import { pinItems, setOrder } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { Q } from '../../app/queue.ts';
import { workspace } from '../../app/workspace.ts';
import { type ArchivedBoard, fetchArchivedBoards } from '../../board-studio/api.ts';
import { archivedNamed } from '../../board-studio/home/archive.ts';
import { availableColumns, chosenColumns, filterable, type Sort, type Widths } from '../../grid.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { Count } from '../../kit/Count.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Chevron } from '../../kit/Marks.tsx';
import { announce, cleared, toast } from '../../kit/pop/toast.tsx';
import { redrawLists } from '../../lanes/dom.ts';
import { LaneHead } from '../../lanes/LaneHead.tsx';
import { type LaneBlock, LaneList } from '../../lanes/LaneList.tsx';
import { assistantHereNow, assistantStarts, whoStarts, workingAgents } from '../../listening.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { useStanding } from '../../motion/standing.ts';
import type { Folds } from '../../nesting.ts';
import { studioHash } from '../../selection.ts';
import type { CollectionView, Item } from '../../types.ts';
import type { ViewPrefs } from '../../view-prefs.ts';
import { moveSplit } from '../detail/DetailHost.tsx';
import { universeOf } from '../toca/TocaView.tsx';
import { MatrixView, PhoneMatrix } from './Matrix.tsx';
import { orderedSaid } from './matrix.ts';
import { ColumnMenu, ColumnsMenu, FilterMenu, GroupMenu, ShowOnlyMenu } from './menus.tsx';
import {
  applyFilters,
  type BoardCtx,
  type BoardMode,
  boardEntries,
  defaultGroup,
  filterChoices,
  filterKeys,
  groupOptions,
  isFolded,
  MODES,
  pasosCards,
  pasosColumns,
  phoneChips,
  phonePrefs,
  type StepChip,
  stepsStrip,
  valueText,
} from './model.ts';
import { columnRects, type MorphJob, morph } from './morph-run.ts';
import { Pasos } from './Pasos.tsx';
import { QueueHold } from './QueueHold.tsx';
import { listaBlocks, type RowCtx, tablaBlocks } from './rows.tsx';
import {
  BoardActs,
  emptyStepBlocks,
  type StudioBoard,
  StudioDek,
  Teach,
  useStudioBoard,
} from './studio-board.tsx';
import { relayoutTable, Tabla } from './Tabla.tsx';
import { Tray } from './Tray.tsx';
import { colMenuAfter, headLabel } from './table.ts';
import { reverseTree, runTree, treeRunning } from './tree.ts';
import { useBoardPrefs, useFolds } from './use-board.ts';

// A board (SPEC §10.1): its head and steps strip, the tools (Pasos · Lista · Tabla, Agrupar,
// Filtrar, Columnas, the count, Nuevo ítem), the filter tokens, and the stage where the three views
// morph into each other. Grouping, sort and filters belong to the board: every view honours them.

const KIND = { pasos: 'cards', lista: 'list', tabla: 'table' } as const;

type Menu =
  | { kind: 'group' | 'filter' | 'columns'; anchor: HTMLElement }
  | { kind: 'show' | 'col'; key: string; anchor: HTMLElement };

// A tool that comes and goes with the view: it fades in from the left, and out the same way.
function useToolFade(show: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const [hidden, setHidden] = useState(!show);
  const first = useRef(true);
  const standing = useStanding();
  useLayoutEffect(() => {
    const el = ref.current;
    if (first.current) {
      first.current = false;
      return;
    }
    if (!el) return;
    if (show) {
      setHidden(false);
      if (!reduced()) {
        el.animate(
          [
            { opacity: 0, transform: 'translateX(-4px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 240, delay: 200, easing: C.drift, fill: 'backwards' },
        );
      }
    } else if (reduced()) setHidden(true);
    else {
      el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(-4px)' }], {
        duration: 200,
        easing: C.drift,
      }).finished.then(
        () => {
          if (standing.current) setHidden(true);
        },
        () => undefined,
      );
    }
  }, [show, standing]);
  return { ref, hidden: show ? false : hidden };
}

export function BoardView({ board }: { board: string }) {
  const app = useApp();
  const collection = app.collectionOf(board);
  if (collection) return <Board board={board} key={board} />;
  if (!app.collectionsReady) return <div className="board" />;
  // In Lista's column, so on a wide screen it stands where the board would.
  return (
    <div className="board" data-mode="lista">
      <BoardMissing board={board} />
    </div>
  );
}

// The archived board a link names, read once the page shows it missing.
function useArchivedNamed(board: string): ArchivedBoard | undefined {
  const [found, setFound] = useState<ArchivedBoard | undefined>(undefined);
  useEffect(() => {
    const ctl = new AbortController();
    fetchArchivedBoards(ctl.signal).then(
      (boards) => setFound(archivedNamed(boards, board)),
      () => undefined,
    );
    return () => ctl.abort();
  }, [board]);
  return found;
}

// A board the project does not have (a mistyped or renamed link, or one archived since): the board's own head saying so,
// and the way home, in the empty states' grammar.
function BoardMissing({ board }: { board: string }) {
  const app = useApp();
  const archived = useArchivedNamed(board);
  return (
    <>
      <header className="bhead" data-enter="head">
        <div>
          <div className="kicker" data-leaf="">
            <b>{t('boardView.kicker')}</b> &nbsp;·&nbsp; {app.project?.name ?? ''}
          </div>
          <h1 className="display" data-leaf="">
            {t(archived ? 'boardView.archived.title' : 'boardView.missing.title')}
          </h1>
        </div>
      </header>
      <div className="empty empty-big empty-missing" data-enter="fade" data-leaf="">
        <p>
          {archived
            ? t('boardView.archived.text', { board: archived.name })
            : t('boardView.missing.text', { board })}
        </p>
        <div className="acts2">
          {archived && app.session.canConfigure ? (
            <Button
              variant="primary"
              onClick={() => {
                window.location.hash = studioHash();
              }}
            >
              {t('boardView.archived.open')}
            </Button>
          ) : null}
          <Button
            variant={archived && app.session.canConfigure ? 'quiet' : 'primary'}
            onClick={() => app.go({ view: 'toca' })}
          >
            {t('boardView.missing.home')}
          </Button>
        </div>
      </div>
    </>
  );
}

function Board({ board }: { board: string }) {
  const app = useApp();
  const collection = app.collectionOf(board);
  // biome-ignore lint/style/noNonNullAssertion: BoardView renders this only with the collection
  const col = collection!;
  const [prefs0, setPrefs] = useBoardPrefs(col);
  // biome-ignore lint/style/noNonNullAssertion: read for a known collection
  const prefs = prefs0!;
  const [folds, setFolds] = useFolds();
  const [shownFolds, setShownFolds] = useState<Folds>(folds);
  const [ticked, setTicked] = useState<string[]>([]);
  const lastTick = useRef<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [noRoom, setNoRoom] = useState<string[]>([]);
  const [morphing, setMorphing] = useState<{ from: BoardMode; to: BoardMode } | null>(null);
  const job = useRef<MorphJob | null>(null);
  const pending = useRef<{
    from: BoardMode;
    to: BoardMode;
    w: number;
    before: Map<HTMLElement, DOMRect>;
  } | null>(null);
  const turned = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const born = useRef(true);
  const [stageW, setStageW] = useState(0);

  const studio = useStudioBoard(board);
  // The Matrix, a fourth way to look at a Studio board that mapped two scale roles (desk only).
  const hasMatrix = studio !== null && viewsOf(studio.live).includes('matrix');
  const canMatrix = !app.phone && hasMatrix;
  // On the phone the Matrix is a chip beside the steps: its index and zones replace the list.
  const [phoneMatrix, setPhoneMatrix] = useState(false);
  const [matrixOn, setMatrixOn] = useState(() => readMatrix(board));
  const matrix = canMatrix && matrixOn;
  const showMatrix = (on: boolean) => {
    setMatrixOn(on);
    keepMatrix(board, on);
    setTicked([]);
    setMenu(null);
  };
  // The phone reads a board in Lista only, by step: the step chip it shows, or every step.
  const phone = app.phone;
  const [step, setStep] = useState<string | null>(null);
  const mode: BoardMode = phone ? 'lista' : prefs.mode;
  const items = useMemo(() => app.all.filter((it) => it.collection === board), [app.all, board]);
  const ctx: BoardCtx = { collection: col, now: app.now, feed: app.feed };
  const universe = useMemo(() => universeOf(app.all, app.now), [app.all, app.now]);
  const available = useMemo(() => availableColumns(col), [col]);
  const columns = useMemo(() => chosenColumns(col, prefs.columns), [col, prefs.columns]);
  const selected = app.route.item;

  // The detail reads what the view lists to size itself.
  useLayoutEffect(() => {
    workspace.set({ listKind: KIND[mode] });
  }, [mode]);

  useLayoutEffect(() => {
    born.current = false;
    const el = stage.current;
    if (!el) return;
    const measure = () => setStageW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- choices ----
  const choose = useCallback((next: Partial<ViewPrefs>) => setPrefs(next), [setPrefs]);
  const setFilter = (key: string, values: string[]) => {
    const filters: Record<string, string[]> = { ...(prefs.filters as Record<string, string[]>) };
    if (values.length) filters[key] = values;
    else delete filters[key];
    choose({ filters });
  };
  const toggleValue = (key: string, value: string) => {
    const now = new Set(prefs.filters[key] ?? []);
    if (now.has(value)) now.delete(value);
    else now.add(value);
    setFilter(key, [...now]);
  };
  const clearFilters = () => (phone ? setStep(null) : choose({ filters: {} }));

  // ---- the tree ----
  const listEl = () =>
    [...(stage.current?.querySelectorAll<HTMLElement>('.lanes') ?? [])].find(
      (l) => !l.closest('.mghost'),
    ) ?? null;
  const toggleFold = (id: string) => {
    const it = items.find((x) => x.id === id);
    if (!it) return;
    const wasOpen = !isFolded(it, folds);
    const settled = !!it.children && it.children.total > 0 && it.children.open === 0;
    const flip = (f: Folds): Folds => {
      const key = settled ? 'expanded' : 'collapsed';
      const set = new Set(f[key]);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...f, [key]: set };
    };
    const next = flip(folds);
    const list = listEl();
    if (treeRunning(id)) {
      setFolds(next);
      reverseTree(id);
      return;
    }
    if (wasOpen) {
      // Folding: the button turns now; the rows go when the head is back.
      flushSync(() => setFolds(next));
      if (list) {
        runTree(list, id, false, () =>
          flushSync(() => setShownFolds((s) => withFold(s, next, id))),
        );
      } else setShownFolds(next);
    } else {
      flushSync(() => {
        setFolds(next);
        setShownFolds((s) => withFold(s, next, id));
      });
      if (list)
        runTree(list, id, true, () =>
          flushSync(() => setShownFolds((s) => withFold(s, flip(next), id))),
        );
    }
  };

  // ---- ticks ----
  // The range is read before the update: an updater runs twice in StrictMode and must stay pure.
  const onTick = (id: string, shift: boolean) => {
    let range: string[] | null = null;
    if (shift && lastTick.current) {
      const order = [
        ...(stage.current?.querySelectorAll<HTMLElement>('.tabla:not(.mghost) .trow:not(.ghost)') ??
          []),
      ].map((r) => r.dataset.k ?? '');
      const a = order.indexOf(lastTick.current);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    }
    lastTick.current = id;
    setTicked((cur) => {
      if (range) return [...cur, ...range.filter((k) => !cur.includes(k))];
      return cur.includes(id) ? cur.filter((k) => k !== id) : [...cur, id];
    });
  };

  // ---- the model ----
  const { entries, shown, total } = boardEntries(
    items,
    phone ? phonePrefs(step) : prefs,
    shownFolds,
    ctx,
  );
  const filtered = applyFilters(items, prefs.filters, ctx);
  const rowCtx: RowCtx = {
    collection: col,
    now: app.now,
    feed: app.feed,
    selected,
    ticked: new Set(ticked),
    open: (id) => {
      const it = items.find((x) => x.id === id);
      return it ? !isFolded(it, folds) : true;
    },
    onFold: toggleFold,
    onTick,
    agents: app.agents,
    busy: workingAgents(app.agents, app.all, app.now, board),
    assistant: assistantHereNow(app),
    guide: studio && !phone ? 'board-steps' : undefined,
  };
  const empty: LaneBlock[] | null = !items.length
    ? [
        {
          kind: 'empty',
          key: 'empty:all',
          big: true,
          content: studio ? (
            <Teach board={board} studio={studio} />
          ) : phone ? (
            // On the phone, Nuevo in the bottom bar creates here; agents connect on the computer.
            <p>{t('boardView.empty', { board })}</p>
          ) : (
            <>
              <p>{t('boardView.empty', { board })}</p>
              <div className="acts2">
                <Button variant="primary" onClick={() => app.newItem({ board })}>
                  {t('boardView.newIn', { board })}
                </Button>
                <Button
                  variant={assistantStarts(whoStarts(app)) ? 'text' : 'quiet'}
                  onClick={() => app.openConnect()}
                >
                  {t(assistantStarts(whoStarts(app)) ? 'connect.byHand' : 'boardView.connect')}
                </Button>
              </div>
            </>
          ),
        },
        ...(studio ? emptyStepBlocks(studio, !phone) : []),
      ]
    : !shown
      ? [
          {
            kind: 'empty',
            key: 'empty:nomatch',
            content: (
              <>
                {t('boardView.noMatch')}{' '}
                <Button variant="text" onClick={clearFilters}>
                  {t('boardView.clearFilters')}
                </Button>
              </>
            ),
          },
        ]
      : null;
  const visibleRows = entries
    .filter((e) => e.kind === 'row' && !e.hidden)
    .map((e) => (e.kind === 'row' ? e.item.id : ''));
  const tickedShown = visibleRows.filter((id) => ticked.includes(id));
  const ticks = {
    all: tickedShown.length > 0 && tickedShown.length === visibleRows.length,
    some: tickedShown.length > 0,
    toggleAll: () =>
      setTicked((cur) =>
        visibleRows.every((id) => cur.includes(id))
          ? cur.filter((id) => !visibleRows.includes(id))
          : [...cur, ...visibleRows.filter((id) => !cur.includes(id))],
      ),
  };
  const tickedItems = ticked
    .map((id) => items.find((it) => it.id === id))
    .filter((it): it is Item => !!it);

  const open = (id: string) => (app.route.item === id ? app.closeItem() : app.openItem(id));

  // ---- the views and the morph ----
  const setMode = (m: BoardMode) => choose({ mode: m });
  // What moves when the column changes width (board.css): its head, tools and filter tokens, and
  // the stage, which carries the views.
  const columnPieces = (): HTMLElement[] => {
    const b = viewRef.current;
    const s = stage.current;
    if (!b || !s) return [];
    const leaves = [...b.querySelectorAll<HTMLElement>('[data-leaf]')].filter(
      (e) => !s.contains(e) && !e.parentElement?.closest('[data-leaf]'),
    );
    return [s, ...leaves];
  };
  const switchMode = (next: BoardMode) => {
    const j = job.current;
    if (j && !j.done) {
      if ((next === j.from && j.target === 1) || (next === j.to && j.target === 0)) {
        // Turned back, the column takes the other width again: the side it was going to keeps the
        // width it was laid out at, and the column glides back from where it is.
        turned.current = columnRects(columnPieces());
        const B = stage.current?.querySelector<HTMLElement>(
          `:scope > [data-mode="${j.to}"]:not(.mghost)`,
        );
        if (B) B.style.width = `${B.offsetWidth}px`;
        j.reverse();
        setMode(next);
        return;
      }
      j.finishNow();
    }
    const cur = mode;
    if (cur === next) return;
    setMenu(null);
    if (cur === 'tabla') setTicked([]);
    const was = stage.current?.querySelector<HTMLElement>(`:scope > [data-mode="${cur}"]`);
    pending.current = {
      from: cur,
      to: next,
      w: was?.offsetWidth ?? 0,
      before: columnRects(columnPieces()),
    };
    setMorphing({ from: cur, to: next });
    setMode(next);
    if (selected) moveSplit();
  };
  useLayoutEffect(() => {
    const t = turned.current;
    turned.current = null;
    if (t) job.current?.reglide(t);
    const p = pending.current;
    const el = stage.current;
    if (!p || !el) return;
    // A view that sets another column width is laid out at it before the morph reads it: the
    // table takes the room it now has first (this render again, before the frame is drawn).
    if (el.clientWidth !== stageW) {
      setStageW(el.clientWidth);
      return;
    }
    pending.current = null;
    const A = el.querySelector<HTMLElement>(`:scope > [data-mode="${p.from}"]`);
    const B = el.querySelector<HTMLElement>(`:scope > [data-mode="${p.to}"]`);
    if (!A || !B) {
      setMorphing(null);
      return;
    }
    job.current = morph(el, A, B, p.from, p.to, onDone(p.from), p.w || undefined, p.before);
  });
  // A morph still running when the board goes ends with it, and touches nothing after; it reads
  // the open item as it is when it ends, not as it was when it began.
  const alive = useRef(true);
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      job.current?.finishNow();
    };
  }, []);
  // The morph ended on one side: the other goes, and the mode is that side's.
  const onDone = (from: BoardMode) => (side: 0 | 1) => {
    if (!alive.current) return;
    flushSync(() => {
      setMorphing(null);
      if (side === 0) setMode(from);
    });
    if (viewRef.current) redrawLists(viewRef.current);
    if (selectedNow.current) moveSplit();
  };

  const modeEl = (m: BoardMode, ghost: boolean): ReactNode => {
    const drawIn = born.current;
    if (m === 'pasos') {
      const cols = pasosColumns(col, items);
      return (
        <Pasos
          key="pasos"
          ghost={ghost}
          collection={col}
          columns={cols}
          cards={pasosCards(filtered, cols, prefs.sort, ctx)}
          now={app.now}
          feed={app.feed}
          all={app.all}
          selected={selected}
          onOpen={open}
          reveal={drawIn}
          guide={studio && !phone ? 'board-steps' : undefined}
        />
      );
    }
    if (m === 'lista') {
      return (
        <div key="lista" className={ghost ? 'lista mghost' : 'lista'} data-mode="lista">
          <LaneHead />
          <LaneList
            list="board"
            blocks={empty ?? listaBlocks(entries, rowCtx)}
            universe={universe}
            drawInOnMount={drawIn}
            onRow={open}
          />
        </div>
      );
    }
    const menuKey = menu?.kind === 'col' ? menu.key : null;
    return (
      <Tabla
        key="tabla"
        ghost={ghost}
        board={board}
        columns={columns}
        available={available}
        widths={prefs.widths}
        sort={prefs.sort}
        filtered={new Set(Object.keys(prefs.filters).filter((k) => prefs.filters[k]?.length))}
        room={stageW}
        blocks={empty ?? tablaBlocks(entries, columns, rowCtx)}
        universe={universe}
        drawIn={drawIn}
        ticks={ticks}
        onRow={open}
        onSort={(sort: Sort) => choose({ sort })}
        onMenu={(key, anchor) => setMenu(colMenuAfter(menu, key, anchor))}
        menuKey={menuKey}
        onWidths={(widths: Widths, flip) => {
          const tbl = stage.current?.querySelector<HTMLElement>('.tabla:not(.mghost)') ?? null;
          if (flip) relayoutTable(tbl, () => flushSync(() => choose({ widths })));
          else choose({ widths });
        }}
        onNoRoom={setNoRoom}
      >
        {ghost ? null : (
          <Tray
            items={tickedItems}
            collection={col}
            onUntick={(id) => setTicked((cur) => cur.filter((k) => k !== id))}
            onKeep={(ids) => setTicked(ids)}
            onClear={() => setTicked([])}
          />
        )}
      </Tabla>
    );
  };
  const modes: BoardMode[] = morphing ? [morphing.from, morphing.to] : [mode];

  return (
    <div className="board" data-mode={mode} ref={viewRef}>
      <Head board={board} items={items} studio={studio} />
      {phone ? (
        // On the phone a board is read: no Crear, no Editar tablero; Nuevo is in the bottom bar.
        <StepChips
          chips={phoneChips(col, items)}
          on={phoneMatrix ? null : step}
          onPick={(k) => {
            setPhoneMatrix(false);
            setTicked([]);
            setStep(k);
          }}
          matrix={
            app.phone && hasMatrix
              ? {
                  on: phoneMatrix,
                  pick: () => {
                    setTicked([]);
                    setPhoneMatrix(true);
                  },
                }
              : undefined
          }
        />
      ) : (
        <>
          {studio ? <BoardActs studio={studio} canWrite={app.session.canWrite} /> : null}
          <Tools
            col={col}
            mode={mode}
            prefs={prefs}
            shown={shown}
            total={total}
            columnsShown={columns.length}
            onMode={(m) => {
              if (matrix) {
                showMatrix(false);
                if (m !== mode) setMode(m);
                return;
              }
              switchMode(m);
            }}
            matrix={canMatrix ? { on: matrix, show: () => showMatrix(true) } : undefined}
            menu={menu}
            setMenu={setMenu}
            // One way to create on a board: the head's «Crear · Ítem» when Studio shapes it, else here.
            onNew={app.session.canWrite && !studio ? () => app.newItem({ board }) : undefined}
          />
          <Tokens
            prefs={prefs}
            ctx={ctx}
            onRemove={(k) => setFilter(k, [])}
            onClear={clearFilters}
          />
        </>
      )}
      <div className="stage" ref={stage}>
        {mode === 'pasos' && !morphing && items.length > 0 && !shown ? (
          <p className="nomatch">
            {t('boardView.noMatch')}
            <button type="button" onClick={clearFilters}>
              {t('boardView.clearFilters')}
            </button>
          </p>
        ) : null}
        {phone && phoneMatrix && studio ? (
          <PhoneMatrix
            def={studio.live}
            items={items.filter((it) => it.turn !== 'none')}
            ticked={ticked}
            onTick={(id) =>
              setTicked((cur) => (cur.includes(id) ? cur.filter((k) => k !== id) : [...cur, id]))
            }
            onOpen={open}
            onPin={(ids, pinned) =>
              Q.run(() => pinItems(ids, pinned)).then(
                () => {
                  // The list shows the pin: only a reader of the screen is told.
                  announce(
                    pinned
                      ? t('boardView.tray.pinned', { count: ids.length })
                      : t('boardView.tray.unpinned', { count: ids.length }),
                  );
                  cleared('pin');
                  setTicked([]);
                },
                () => toast({ msg: t('boardView.tray.pinFailed'), fail: 'pin' }),
              )
            }
            onOrder={(ids) =>
              Q.run(() => setOrder(board, ids)).then(
                () => {
                  announce(orderedSaid(ids, items));
                  cleared('order');
                  setTicked([]);
                },
                () => toast({ msg: t('matrix.orderFailed'), fail: 'order' }),
              )
            }
          />
        ) : matrix && studio ? (
          <MatrixView
            collection={board}
            def={studio.live}
            items={filtered.filter((it) => it.turn !== 'none')}
            ticked={ticked}
            onTick={(id) =>
              setTicked((cur) => (cur.includes(id) ? cur.filter((k) => k !== id) : [...cur, id]))
            }
            onOpen={open}
          >
            <Tray
              items={tickedItems}
              collection={col}
              onUntick={(id) => setTicked((cur) => cur.filter((k) => k !== id))}
              onKeep={(ids) => setTicked(ids)}
              onClear={() => setTicked([])}
              onOrder={(ids) =>
                Q.run(() => setOrder(board, ids)).then(
                  () => {
                    announce(orderedSaid(ids, items));
                    cleared('order');
                    setTicked([]);
                  },
                  () => toast({ msg: t('matrix.orderFailed'), fail: 'order' }),
                )
              }
            />
          </MatrixView>
        ) : (
          modes.map((m) => modeEl(m, !!morphing && m === morphing.from))
        )}
      </div>
      {phone ? (
        <p className="ro" data-enter="fade" data-leaf="">
          <Icon name="sys" />
          <span>{t('phone.readOnly')}</span>
        </p>
      ) : null}
      <BoardMenus
        menu={menu}
        setMenu={setMenu}
        items={items}
        prefs={prefs}
        ctx={ctx}
        columns={columns}
        available={available}
        noRoom={noRoom}
        choose={choose}
        toggleValue={toggleValue}
        setFilter={setFilter}
        onColumns={(cols, flip) => {
          const tbl = stage.current?.querySelector<HTMLElement>('.tabla:not(.mghost)') ?? null;
          if (flip) relayoutTable(tbl, () => flushSync(() => choose(cols)));
          else choose(cols);
        }}
      />
    </div>
  );
}

// The folds a parent's rows follow: the target's state for this parent only.
function withFold(shown: Folds, target: Folds, id: string): Folds {
  const pick = (k: 'collapsed' | 'expanded') => {
    const s = new Set(shown[k]);
    if (target[k].has(id)) s.add(id);
    else s.delete(id);
    return s;
  };
  return { collapsed: pick('collapsed'), expanded: pick('expanded') };
}

// ---- the head ----

function Head({
  board,
  items,
  studio,
}: {
  board: string;
  items: readonly Item[];
  studio: StudioBoard | null;
}) {
  const app = useApp();
  // biome-ignore lint/style/noNonNullAssertion: Board renders with its collection
  const col = app.collectionOf(board)!;
  const steps = stepsStrip(col, items);
  // A Studio board's dek is its About; an older collection's, its preset's line.
  const dekKey = `boardView.dek.${col.preset}`;
  const dek = studio ? studio.live.about.trim() : (t as (k: string) => string)(dekKey);
  return (
    <header className="bhead" data-enter="head">
      <div>
        <div className="kicker" data-leaf="">
          <b>{t('boardView.kicker')}</b> &nbsp;·&nbsp; {app.project?.name ?? ''}
          {studio ? <> &nbsp;·&nbsp; {t('bs.board.version', { version: studio.version })}</> : null}
        </div>
        <h1 className="display" data-leaf="">
          {board}
        </h1>
        {studio ? (
          <StudioDek studio={studio} />
        ) : dek && dek !== dekKey ? (
          <p className="dek" data-leaf="">
            {dek}
          </p>
        ) : null}
        <QueueHold ids={items.map(({ id }) => id)} />
      </div>
      {/* A Studio board's steps are its list's sections, as the mock draws it: no strip. */}
      {studio ? null : (
        <div className="steps" data-leaf="">
          {steps.map((s, i) => (
            <StepWord key={s.key} first={i === 0} you={s.you} label={s.label} count={s.count} />
          ))}
        </div>
      )}
    </header>
  );
}

function StepWord(p: { first: boolean; you: boolean; label: string; count: number }) {
  return (
    <>
      {p.first ? null : <i />}
      <span className={p.you ? 'you' : undefined}>
        {p.label} <Count value={p.count} hold className="sn" />
      </span>
    </>
  );
}

// ---- the tools ----

function Tools({
  col,
  mode,
  prefs,
  shown,
  total,
  columnsShown,
  onMode,
  matrix,
  menu,
  setMenu,
  onNew,
}: {
  col: CollectionView;
  mode: BoardMode;
  prefs: ViewPrefs;
  shown: number;
  total: number;
  columnsShown: number;
  onMode: (m: BoardMode) => void;
  matrix?: { on: boolean; show: () => void } | undefined;
  menu: Menu | null;
  setMenu: (m: Menu | null) => void;
  onNew: (() => void) | undefined;
}) {
  const sw = useRef<HTMLDivElement>(null);
  const uline = useRef<HTMLElement>(null);
  const placed = useRef(false);
  // The underline slides to the view on (translateX + scaleX, 420 settle).
  useLayoutEffect(() => {
    const on = sw.current?.querySelector<HTMLElement>('button.on');
    const u = uline.current;
    if (!on || !u) return;
    const to = `translateX(${on.offsetLeft}px) scaleX(${on.offsetWidth})`;
    const from = getComputedStyle(u).transform;
    for (const a of u.getAnimations()) a.cancel();
    u.style.transform = to;
    if (placed.current && from && from !== 'none' && !reduced()) {
      u.animate([{ transform: from }, { transform: to }], { duration: 420, easing: C.settle });
    }
    placed.current = true;
  });
  // The Matrix has neither groups nor columns: its axes are its own.
  const group = useToolFade(mode !== 'pasos' && !matrix?.on);
  const columns = useToolFade(mode === 'tabla' && !matrix?.on);
  const nFilters = Object.values(prefs.filters).filter((v) => v.length).length;
  const options = groupOptions(col);
  const groupName = options.find((o) => o.key === prefs.group)?.label ?? '';
  const sortCol = prefs.sort
    ? availableColumns(col).find((c) => c.key === prefs.sort?.key)
    : undefined;
  const toggle = (kind: 'group' | 'filter' | 'columns', anchor: HTMLElement) =>
    setMenu(menu?.kind === kind ? null : { kind, anchor });
  return (
    <div className="tools" data-enter="fade">
      <i className="trule" data-leaf="w" />
      <div
        className="switch"
        role="tablist"
        aria-label={t('boardView.modes')}
        ref={sw}
        data-leaf=""
      >
        {MODES.map((m) => {
          const on = mode === m && !matrix?.on;
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={on}
              // The words are not drawn while an item sits beside a narrow list: the name stays.
              aria-label={t(`boardView.mode.${m}`)}
              className={on ? 'on' : undefined}
              onClick={() => onMode(m)}
            >
              <Icon name={m} />
              <span className="wl">{t(`boardView.mode.${m}`)}</span>
            </button>
          );
        })}
        {matrix ? (
          <button
            type="button"
            role="tab"
            aria-selected={matrix.on}
            aria-label={t('boardView.mode.matriz')}
            className={matrix.on ? 'on' : undefined}
            onClick={matrix.show}
          >
            <Icon name="tabla" />
            <span className="wl">{t('boardView.mode.matriz')}</span>
          </button>
        ) : null}
        <i className="uline" ref={uline} />
      </div>
      <span className="spacer" />
      <button
        ref={group.ref}
        type="button"
        className="tool"
        data-leaf=""
        hidden={group.hidden}
        aria-haspopup="menu"
        aria-label={`${t('boardView.tools.group')} · ${groupName}`}
        aria-expanded={menu?.kind === 'group'}
        onClick={(e) => toggle('group', e.currentTarget)}
      >
        <Icon name="group" />
        <span className="wl">{t('boardView.tools.group')}</span> <b>{groupName}</b>
        <Chevron />
      </button>
      <button
        type="button"
        className="tool"
        data-leaf=""
        aria-haspopup="menu"
        aria-label={
          nFilters ? `${t('boardView.tools.filter')} · ${nFilters}` : t('boardView.tools.filter')
        }
        aria-expanded={menu?.kind === 'filter' || menu?.kind === 'show'}
        onClick={(e) => toggle('filter', e.currentTarget)}
      >
        <Icon name="filter" />
        <span className="wl">{t('boardView.tools.filter')}</span>
        {nFilters ? <b className="fcount">{nFilters}</b> : null}
        <Chevron />
      </button>
      <button
        ref={columns.ref}
        type="button"
        className="tool"
        data-leaf=""
        hidden={columns.hidden}
        aria-haspopup="menu"
        aria-label={`${t('boardView.tools.columns')} · ${columnsShown}`}
        aria-expanded={menu?.kind === 'columns'}
        onClick={(e) => toggle('columns', e.currentTarget)}
      >
        <Icon name="tabla" />
        <span className="wl">{t('boardView.tools.columns')}</span>{' '}
        <b className="ccount">{columnsShown}</b>
        <Chevron />
      </button>
      <span className="count" data-leaf="">
        {shown === total
          ? t('boardView.count', { count: total })
          : t('boardView.countOf', { shown, total })}
        {prefs.sort && sortCol ? (
          <span className="sorted">
            {t('boardView.sortedBy', {
              column: sortCol.label.toLowerCase(),
              arrow: prefs.sort.dir === 'asc' ? '↑' : '↓',
            })}
          </span>
        ) : null}
      </span>
      {onNew ? (
        <button
          type="button"
          className="tool newb"
          data-leaf=""
          aria-label={t('boardView.tools.newItem')}
          onClick={onNew}
        >
          <Icon name="plus" />
          <span className="wl">{t('boardView.tools.newItem')}</span>
        </button>
      ) : null}
    </div>
  );
}

// ---- the phone's step chips ----

// A board on the phone filters by step (mobile mock 4): Todos, then each step with its count, one
// pressed at a time, in a row that scrolls sideways under the finger. Matriz, a view rather than a
// step, leads the row: last, it sat off a 390 px screen until you scrolled to it (P7-R2-11).
export function StepChips({
  chips,
  on,
  onPick,
  matrix,
}: {
  chips: StepChip[];
  on: string | null;
  onPick: (step: string | null) => void;
  matrix?: { on: boolean; pick: () => void } | undefined;
}) {
  return (
    <fieldset
      className="stepchips"
      data-guide="board-steps"
      aria-label={t('phone.steps')}
      data-enter="fade"
      data-toast-clear=""
    >
      {matrix ? (
        <button type="button" aria-pressed={matrix.on} onClick={matrix.pick}>
          {t('matrix.chip')}
        </button>
      ) : null}
      {chips.map((c) => (
        <button
          key={c.key ?? ''}
          type="button"
          aria-pressed={!matrix?.on && c.key === on}
          onClick={() => onPick(c.key)}
        >
          {c.label} <b>{c.count}</b>
        </button>
      ))}
    </fieldset>
  );
}

// ---- filter tokens ----

function Tokens({
  prefs,
  ctx,
  onRemove,
  onClear,
}: {
  prefs: ViewPrefs;
  ctx: BoardCtx;
  onRemove: (key: string) => void;
  onClear: () => void;
}) {
  const names = new Map(filterKeys(ctx.collection).map((k) => [k.key, k.label]));
  const toks = Object.entries(prefs.filters).filter(([, v]) => v.length);
  return (
    <div className="ftoks" data-enter="fade" data-leaf="">
      {toks.map(([k, v]) => {
        const name = (names.get(k) ?? k).replace(/^./, (c) => c.toUpperCase());
        return (
          <span key={k} className="ftok">
            <span className="k">{name}</span>
            {v.map((x) => valueText(k, x, ctx)).join(', ')}
            <button
              type="button"
              aria-label={t('boardView.removeFilter', { what: name })}
              onClick={() => onRemove(k)}
            >
              <Icon name="x" />
            </button>
          </span>
        );
      })}
      {toks.length > 1 ? (
        <button type="button" className="clr" onClick={onClear}>
          {t('boardView.clearAll')}
        </button>
      ) : null}
    </div>
  );
}

// ---- the menus ----

function BoardMenus({
  menu,
  setMenu,
  items,
  prefs,
  ctx,
  columns,
  available,
  noRoom,
  choose,
  toggleValue,
  setFilter,
  onColumns,
}: {
  menu: Menu | null;
  setMenu: (m: Menu | null) => void;
  items: readonly Item[];
  prefs: ViewPrefs;
  ctx: BoardCtx;
  columns: ReturnType<typeof chosenColumns>;
  available: ReturnType<typeof availableColumns>;
  noRoom: readonly string[];
  choose: (p: Partial<ViewPrefs>) => void;
  toggleValue: (key: string, value: string) => void;
  setFilter: (key: string, values: string[]) => void;
  onColumns: (p: Partial<ViewPrefs>, flip: boolean) => void;
}) {
  const close = () => setMenu(null);
  const anchor = menu?.anchor ?? null;
  const keys = filterKeys(ctx.collection);
  const showKey = menu?.kind === 'show' ? menu.key : null;
  const colKey = menu?.kind === 'col' ? menu.key : null;
  const colColumn = colKey ? available.find((c) => c.key === colKey) : undefined;
  const colLabel = colColumn ? headLabel(colColumn) : '';
  const groups = groupOptions(ctx.collection);
  return (
    <>
      <GroupMenu
        open={menu?.kind === 'group'}
        anchor={anchor}
        onClose={close}
        options={groups}
        current={prefs.group}
        preset={defaultGroup(ctx.collection)}
        onPick={(group) => choose({ group })}
      />
      <FilterMenu
        open={menu?.kind === 'filter'}
        anchor={anchor}
        onClose={close}
        keys={keys.map((k) => ({
          ...k,
          chosen: (prefs.filters[k.key] ?? []).map((v) => valueText(k.key, v, ctx)).join(', '),
        }))}
        onPick={(key) => {
          if (anchor) setTimeout(() => setMenu({ kind: 'show', key, anchor }), 0);
        }}
      />
      <ShowOnlyMenu
        open={menu?.kind === 'show'}
        anchor={anchor}
        onClose={close}
        what={keys.find((k) => k.key === showKey)?.label ?? ''}
        choices={showKey ? filterChoices(items, showKey, prefs.filters, ctx) : []}
        onToggle={(v) => showKey && toggleValue(showKey, v)}
        onAll={() => showKey && setFilter(showKey, [])}
      />
      <ColumnMenu
        open={menu?.kind === 'col'}
        anchor={anchor}
        onClose={close}
        label={colLabel}
        dir={prefs.sort && prefs.sort.key === colKey ? prefs.sort.dir : null}
        grouped={prefs.group === colKey}
        canGroup={!!colKey && groups.some((g) => g.key === colKey)}
        choices={
          colKey && colColumn && filterable(colColumn)
            ? filterChoices(items, colKey, prefs.filters, ctx)
            : []
        }
        onSort={(dir) => colKey && choose({ sort: dir ? { key: colKey, dir } : null })}
        onGroup={() => colKey && choose({ group: colKey })}
        onToggle={(v) => colKey && toggleValue(colKey, v)}
      />
      <ColumnsMenu
        open={menu?.kind === 'columns'}
        anchor={anchor}
        onClose={close}
        columns={available.map((c) => ({
          key: c.key,
          label: headLabel(c),
          on: columns.some((x) => x.key === c.key),
          always: c.key === 'id' || c.key === 'title',
          noRoom: noRoom.includes(c.key),
        }))}
        onToggle={(key) => {
          const on = columns.some((c) => c.key === key);
          const keys2 = on
            ? columns.filter((c) => c.key !== key).map((c) => c.key)
            : available
                .filter((c) => c.key === key || columns.some((x) => x.key === c.key))
                .map((c) => c.key);
          onColumns({ columns: keys2 }, true);
        }}
        onResetWidths={() => onColumns({ widths: {} }, true)}
        onResetColumns={() => onColumns({ columns: ctx.collection.view.columns, widths: {} }, true)}
      />
    </>
  );
}

// Whether this browser last looked at a board as its Matrix (`otea.matrix.<collection>`).
function readMatrix(collection: string): boolean {
  try {
    return localStorage.getItem(`otea.matrix.${collection}`) === 'on';
  } catch {
    return false;
  }
}

function keepMatrix(collection: string, on: boolean): void {
  try {
    localStorage.setItem(`otea.matrix.${collection}`, on ? 'on' : 'off');
  } catch {
    // A browser that refuses storage opens the board in its view again.
  }
}
