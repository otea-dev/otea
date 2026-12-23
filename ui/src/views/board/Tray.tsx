import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pickAt } from '../../../../src/core/board/choices.ts';
import { isClosed, positionOf } from '../../../../src/core/board/engine.ts';
import { openBlockers } from '../../actions.ts';
import { fetchItem, pinItems, Refused, undoMove } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { Q } from '../../app/queue.ts';
import { bulkPlan, type Selected } from '../../bulk.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { Count } from '../../kit/Count.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Chevron } from '../../kit/Marks.tsx';
import { anchorAbove } from '../../kit/pop/anchors.ts';
import { MenuItem, MenuLabel } from '../../kit/pop/Menu.tsx';
import { Pop } from '../../kit/pop/Pop.tsx';
import { announce, cleared, noticeDwell, toast } from '../../kit/pop/toast.tsx';
import { Swap } from '../../kit/Swap.tsx';
import { motionBus } from '../../motion/bus.ts';
import { Choreo, part } from '../../motion/choreo.ts';
import { useStanding } from '../../motion/standing.ts';
import { stateWordIn } from '../../preset-words.ts';
import type { CollectionView, Item, Move } from '../../types.ts';
import { useStudioBoard } from './studio-board.tsx';
import {
  stateSaid,
  type TrayButton,
  takesWork,
  trayButtons,
  trayGroups,
  trayNotice,
  trayStates,
} from './tray.ts';

// The tray (SPEC §10.1, mock:478-494, 3738-3844): docked at the foot of the table while rows are
// ticked, centred on the board's column and carried with it. A line leads, the surface unrolls.
// The count leads as its title, the steps under it; the moves every ticked item can take are
// buttons, the main one filled, the closing ones behind Cerrar como; one plain sentence says what
// the selection shares, the moves left out behind "por qué"; Limpiar sits in the corner. Devolver
// asks its reason once; a run moves one item at a time through the handoff, then a receipt stays
// as long as the toast that offers Deshacer.

type Phase =
  | { kind: 'idle' }
  | { kind: 'reason'; button: TrayButton }
  | { kind: 'run'; state: string; total: number; done: number }
  | { kind: 'receipt'; text: string; seconds: number };

// The moves each ticked item can take where it stands, read from the server as the detail reads
// them; keyed by id, state and hand-in, so a move reads them again, and so does a new hand-in,
// whose files are others.
type Moves = ReadonlyMap<string, { moves: Move[]; blockers: number; altered: boolean }>;
const at = (it: Item) => `${it.id}@${it.state}@${it.handIn ?? ''}`;

function useMoves(items: readonly Item[]): Moves {
  const [got, setGot] = useState<Moves>(new Map());
  const key = items.map(at).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the items, by id and state
  useEffect(() => {
    const missing = items.filter((it) => !got.has(at(it)));
    if (!missing.length) return;
    const ctl = new AbortController();
    for (const it of missing) {
      fetchItem(it.id, ctl.signal).then(
        (view) => {
          if (!view) return;
          const one = {
            moves: view.transitions,
            blockers: openBlockers(view.relations),
            altered: view.altered !== undefined,
          };
          setGot((m) => new Map(m).set(at({ ...it, state: view.state }), one));
        },
        () => undefined,
      );
    }
    return () => ctl.abort();
  }, [key]);
  return got;
}

// A move lands through the handoff: the next one waits until the list has carried this one (the
// data arrives, the handoff begins and ends), or gives up after a while.
function handedOff(): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let off = () => undefined as unknown;
    const done = () => {
      off();
      resolve();
    };
    const look = () => {
      if (motionBus.inFlight()) {
        off = motionBus.onIdle(done);
        return;
      }
      if (performance.now() - t0 > 1600) done();
      else requestAnimationFrame(look);
    };
    look();
  });
}

// The moves some ticked items could take but not all, named as the buttons are: two, and how many
// more.
function hiddenSaid(
  selected: readonly Selected[],
  hidden: readonly { moves: string[] }[],
  word: (s: string) => string,
): string {
  const tos = new Set(hidden.flatMap((h) => h.moves));
  const union: Move[] = [];
  for (const { moves } of selected) {
    for (const m of moves ?? [])
      if (tos.has(m.to) && !union.some((u) => u.to === m.to)) union.push(m);
  }
  const labels = [...new Set(trayButtons(union, word).map((b) => b.label))];
  const rest = labels.length - 2;
  return rest > 0
    ? `${labels.slice(0, 2).join(', ')} ${t('boardView.tray.andMore', { count: rest })}`
    : labels.join(t('boardView.tray.and'));
}

// What "por qué" says: the moves only some ticked items take, in one sentence; a decision's
// approval, kept out for the pick it needs, says so on its own.
function whyLines(
  selected: readonly Selected[],
  hidden: readonly { moves: string[]; why: string; pick?: true }[],
  word: (s: string) => string,
): string[] {
  const rest = hidden.filter(({ pick }) => !pick);
  const picks = hidden
    .filter(({ pick }) => pick)
    .map(({ moves, why }) =>
      t('bulk.hiddenMoves', { moves: hiddenSaid(selected, [{ moves }], word), why }),
    );
  const some = rest.length
    ? [t('boardView.tray.hiddenSaid', { moves: hiddenSaid(selected, rest, word) })]
    : [];
  return [...some, ...picks.map((line) => `${line}.`)];
}

// The step a state stands on: a closed one is its own.
const stepOf = (state: string): string => {
  const at = positionOf(state);
  return isClosed(at) ? state : at.step;
};

// Why one did not move, after its id: a newer hand-in, or another step, in the tray's own words,
// whether the tray saw it or the server did.
const whyNot = (e: unknown): string => {
  if (e instanceof Refused && e.kind === 'handed_again') return t('boardView.tray.handedAgain');
  if (e instanceof Refused && e.kind === 'moved_since') return t('boardView.tray.movedSince');
  return e instanceof Error ? e.message : String(e);
};

export function Tray({
  items,
  collection,
  onUntick,
  onKeep,
  onClear,
  onOrder,
}: {
  items: readonly Item[];
  collection: CollectionView;
  onUntick: (id: string) => void;
  onKeep: (ids: string[]) => void;
  onClear: () => void;
  // On the matrix: «Fijar el orden», the ticked items in the order they were ticked.
  onOrder?: (ids: string[]) => void;
}) {
  const app = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  // The receipt's time (the toast's); a new run or leaving clears it, so it never cuts a later run.
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(idleTimer.current), []);
  const busy = phase.kind === 'run' || phase.kind === 'receipt';
  const want = items.length > 0 || busy;
  const [present, setPresent] = useState(want);
  const el = useRef<HTMLElement>(null);
  const ch = useRef<Choreo | null>(null);
  const [keepOpen, setKeepOpen] = useState(false);
  const keepBtn = useRef<HTMLButtonElement>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const [whyOpen, setWhyOpen] = useState(false);
  // Another selection asks its own "por qué".
  const ticks = items.map((it) => it.id).join(' ');
  const [whyFor, setWhyFor] = useState(ticks);
  if (whyFor !== ticks) {
    setWhyFor(ticks);
    setWhyOpen(false);
  }
  const [reason, setReason] = useState('');
  // The reason of a move some item did not take, and which: typed once, offered again for them.
  const unsent = useRef<{ why: string; ids: readonly string[] }>({ why: '', ids: [] });
  const word = (s: string) => stateWordIn(collection.types, s);
  const standing = useStanding();

  if (want && !present) setPresent(true);

  // The line leads, the surface unrolls riding its edge; closing is the same, mirrored.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when the tray mounts
  useLayoutEffect(() => {
    const root = el.current;
    if (!root) return;
    if (!ch.current) {
      ch.current = new Choreo([
        part(
          root.querySelector('.tline'),
          { transform: 'scaleX(0.001)' },
          { transform: 'scaleX(1)' },
          360,
          'glide',
          0,
        ),
        part(
          root.querySelector('.tsurf'),
          { clipPath: 'inset(0px -40px 100% -40px)' },
          { clipPath: 'inset(0px -40px -40px -40px)' },
          480,
          'settle',
          50,
        ),
        part(
          root.querySelector('.tsurf'),
          { transform: 'translateY(-10px)' },
          { transform: 'translateY(0px)' },
          480,
          'settle',
          50,
        ),
        part(root, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
      ]);
    }
    if (want && ch.current.dir !== 1) ch.current.go(1);
    else if (!want && ch.current.dir !== 0) {
      ch.current.go(0).then((latest) => {
        if (standing.current && latest) {
          ch.current = null;
          setPresent(false);
        }
      });
    }
  }, [want, present]);

  // The tray takes about half a second to close once nothing is ticked: it says what it said, not
  // a selection of none.
  const last = useRef(items);
  if (items.length > 0) last.current = items;
  const shown = items.length > 0 ? items : last.current;
  // Each ticked item as it was when it was ticked: the delivery the person chose.
  const chosen = useRef(new Map<string, Item>());
  for (const id of chosen.current.keys()) {
    if (!items.some((it) => it.id === id)) chosen.current.delete(id);
  }
  for (const it of items) if (!chosen.current.has(it.id)) chosen.current.set(it.id, it);
  const moves = useMoves(shown);
  const def = useStudioBoard(collection.name)?.live;
  const selected: Selected[] = shown.map((item) => {
    const m = moves.get(at(item));
    const picks = def ? pickAt(def, item)?.forward : undefined;
    return { item, moves: m?.moves, blockers: m?.blockers ?? 0, picks };
  });
  const plan = bulkPlan(selected);
  const buttons = trayButtons(plan.moves, word);
  const { main, closing } = trayGroups(buttons);
  const byState = plan.states;
  const notice = trayNotice(plan, shown.length);
  // The ticked items a move that takes their work leaves out (tray.ts).
  const altered = shown.filter((item) => moves.get(at(item))?.altered).map((item) => item.id);
  const leftOut = (move: Move) => (takesWork(move) ? altered : []);

  if (!present) return null;

  const failed = (id: string, e: unknown) =>
    toast({
      msg: t('boardView.tray.failed', { id, why: whyNot(e) }),
      fail: `tray:${id}`,
    });

  const run = async (b: TrayButton, why: string) => {
    // Two ways to be left out. A changed file is known before the press: the item is not in the
    // run, and the tray says it under the buttons. The rest is what came since it was ticked: each
    // is said with its own reason as the run reaches it.
    const out = new Set(leftOut(b.move));
    const order = items
      .filter((it) => !out.has(it.id))
      .map((it) => {
        const was = chosen.current.get(it.id);
        const on = was?.handIn;
        // Asked since it was ticked (the item is still its agent's: nothing was delivered), or
        // handed in since: either way the person has not chosen anything about it.
        const asked = it.asks !== undefined && it.asks.question !== was?.asks?.question;
        const again = it.turn === 'human' && (was?.turn !== 'human' || on !== it.handIn);
        const moved =
          was !== undefined &&
          stepOf(was.state) !== stepOf(it.state) &&
          (again || was.handIn !== it.handIn);
        const since = asked
          ? t('boardView.tray.askedSince')
          : moved
            ? t('boardView.tray.movedSince')
            : again
              ? t('boardView.tray.handedAgain')
              : undefined;
        return { id: it.id, from: it.state, on, since };
      });
    const state = word(b.move.to);
    clearTimeout(idleTimer.current);
    setPhase({ kind: 'run', state, total: order.length, done: 0 });
    const moved: { id: string; from: string; to: string }[] = [];
    for (let i = 0; i < order.length; i++) {
      const o = order[i];
      if (!o) continue;
      try {
        if (o.since) throw new Error(o.since);
        // The server refuses the move when something else was handed in that this list has not
        // heard of yet.
        await app.move(o.id, b.move.to, why || undefined, undefined, undefined, o.on);
        moved.push({ id: o.id, from: o.from, to: b.move.to });
        onUntick(o.id);
        await handedOff();
      } catch (e) {
        failed(o.id, e);
      }
      setPhase({ kind: 'run', state, total: order.length, done: i + 1 });
    }
    const count = moved.length;
    if (why) {
      const stayed = order.filter((o) => !moved.some((m) => m.id === o.id)).map((o) => o.id);
      unsent.current = { why: stayed.length ? why : '', ids: stayed };
    }
    // The receipt stands as long as the notice beside it, never less: it said 6 s while the toast
    // with Deshacer stood 15 (D-1a3b09).
    const stands = noticeDwell(count > 0 ? { undo: () => undefined } : {});
    setPhase({
      kind: 'receipt',
      text: t('boardView.tray.receipt', { count, state }),
      seconds: Math.round(stands / 1000),
    });
    toast({
      msg: t('boardView.tray.toast', { count, state }),
      ...(count > 0
        ? {
            undo: () => {
              (async () => {
                for (const m of moved) {
                  try {
                    await Q.run(() => undoMove(m.id, m.from));
                  } catch (e) {
                    failed(m.id, e);
                  }
                }
              })();
            },
          }
        : {}),
    });
    idleTimer.current = setTimeout(() => setPhase({ kind: 'idle' }), stands);
  };

  // «Poner arriba»: the ticked items go on top of the agents' work, in the order ticked;
  // «Quitar de arriba» once they all are.
  const allPinned = shown.length > 0 && shown.every((it) => it.priority?.pin !== undefined);
  const pin = (pinned: boolean) => {
    const ids = items.map((it) => it.id);
    Q.run(() => pinItems(ids, pinned)).then(
      () => {
        // The board shows the pin: only a reader of the screen is told.
        announce(
          pinned
            ? t('boardView.tray.pinned', { count: ids.length })
            : t('boardView.tray.unpinned', { count: ids.length }),
        );
        cleared('pin');
        onClear();
      },
      () => toast({ msg: t('boardView.tray.pinFailed'), fail: 'pin' }),
    );
  };

  const press = (b: TrayButton) => {
    if (b.reason) {
      const again = items.some((it) => unsent.current.ids.includes(it.id));
      setReason(again ? unsent.current.why : '');
      setPhase({ kind: 'reason', button: b });
    } else run(b, '');
  };

  let body: ReactNode;
  let k: string;
  if (phase.kind === 'run') {
    k = 'run';
    body = (
      <div className="tgrid">
        <div className="tprog" style={{ gridColumn: '1 / -1' }}>
          <span>{t('boardView.tray.movingTo', { state: phase.state })} </span>
          <Count value={phase.done} /> {t('boardView.tray.ofTotal', { total: phase.total })}
        </div>
      </div>
    );
  } else if (phase.kind === 'receipt') {
    k = 'receipt';
    body = (
      <div className="tgrid">
        <div className="tprog" style={{ gridColumn: '1 / -1' }}>
          <b>{phase.text}</b> {t('boardView.tray.closesIn', { s: phase.seconds })}
        </div>
      </div>
    );
  } else {
    k = phase.kind;
    const count = shown.length;
    // With nothing shared, choosing one step is the way on: it leads.
    const keepMain = !main.length && byState.length > 1;
    body = (
      <div className="tgrid">
        <div className="tcount">
          <h3 className="ttitle">
            <Count value={count} /> {t('boardView.tray.selected', { count })}
          </h3>
          <p className="tsteps">{trayStates(shown, word)}</p>
        </div>
        <div className="tmoves">
          {phase.kind === 'reason' ? (
            <form
              className="tnote"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim()) run(phase.button, reason.trim());
              }}
            >
              <input
                // biome-ignore lint/a11y/noAutofocus: the reason is what the person came to write
                autoFocus
                value={reason}
                placeholder={t('boardView.tray.why')}
                aria-label={t('boardView.tray.why')}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setPhase({ kind: 'idle' });
                  }
                }}
              />
              <Button variant="primary" size="sm" type="submit" disabled={!reason.trim()}>
                {t('boardView.tray.send')}
              </Button>
              <Button variant="text" size="sm" onClick={() => setPhase({ kind: 'idle' })}>
                {t('boardView.tray.cancel')}
              </Button>
            </form>
          ) : (
            <div className="tbtns">
              {main.map((b) => (
                <Button
                  key={b.move.to}
                  variant={b.variant === 'primary' ? 'primary' : 'quiet'}
                  size="sm"
                  disabled={leftOut(b.move).length === count}
                  onClick={() => press(b)}
                >
                  {b.label}
                </Button>
              ))}
              {closing.length ? (
                <button
                  ref={closeBtn}
                  type="button"
                  className="btn quiet sm"
                  aria-haspopup="menu"
                  aria-expanded={closeOpen}
                  onClick={() => setCloseOpen((o) => !o)}
                >
                  {t('boardView.tray.closeAs')}
                  <Chevron />
                </button>
              ) : null}
              {byState.length > 1 ? (
                <button
                  ref={keepBtn}
                  type="button"
                  className={keepMain ? 'btn primary sm' : 'btn quiet sm'}
                  aria-haspopup="menu"
                  aria-expanded={keepOpen}
                  onClick={() => setKeepOpen((o) => !o)}
                >
                  {t('boardView.tray.keepOnly')}
                  <Chevron />
                </button>
              ) : null}
              {onOrder ? (
                <Button variant="quiet" size="sm" onClick={() => onOrder(items.map((it) => it.id))}>
                  {t('boardView.tray.setOrder')}
                </Button>
              ) : null}
              <Button variant="quiet" size="sm" onClick={() => pin(!allPinned)}>
                {allPinned ? t('boardView.tray.unpin') : t('boardView.tray.pin')}
              </Button>
              <Button
                variant="quiet"
                size="sm"
                onClick={() => app.go({ view: 'brief', ids: items.map((it) => it.id) })}
              >
                {t('boardView.tray.brief')}
              </Button>
            </div>
          )}
          {main.some((b) => leftOut(b.move).length > 0) ? (
            <p className="tsay">
              {t('boardView.tray.altered', { count: altered.length, ids: altered.join(', ') })}
            </p>
          ) : null}
          {notice ? (
            <p className="tsay">
              {notice.say}
              {notice.why ? (
                <>
                  {' '}
                  <button
                    type="button"
                    className="twhy"
                    aria-expanded={whyOpen}
                    onClick={() => setWhyOpen((o) => !o)}
                  >
                    {t('boardView.tray.whyShow')}
                  </button>
                  {whyOpen ? (
                    <span className="twhylist">
                      {whyLines(selected, plan.hidden, word).map((line) => ` ${line}`)}
                    </span>
                  ) : null}
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section
      className={phase.kind === 'receipt' ? 'tray lifted' : 'tray'}
      ref={el}
      data-leaf=""
      aria-label={t('boardView.tray.aria')}
    >
      <i className="tline" />
      <div className="tsurf">
        <Swap k={k} as="div" className="tswap">
          {body}
        </Swap>
        {phase.kind === 'idle' || phase.kind === 'reason' ? (
          <Button
            variant="text"
            size="sm"
            className="tclear"
            aria-label={t('boardView.tray.clearAria')}
            onClick={onClear}
          >
            <Icon name="x" />
            {t('boardView.tray.clear')}
          </Button>
        ) : null}
      </div>
      <Pop
        open={keepOpen}
        anchor={keepBtn.current}
        edge="bottom"
        place={keepBtn.current ? anchorAbove(keepBtn.current) : 'above'}
        role="menu"
        label={t('boardView.tray.keepOnlyTitle')}
        onClose={() => setKeepOpen(false)}
      >
        <MenuLabel>{t('boardView.tray.keepOnlyTitle')}</MenuLabel>
        {plan.narrow.map((n) => (
          <MenuItem key={n.state} onPick={() => onKeep(n.ids)}>
            {t('boardView.tray.keepN', {
              count: n.ids.length,
              id: n.ids[0] ?? '',
              state: stateSaid(n.state, word),
            })}
          </MenuItem>
        ))}
      </Pop>
      <Pop
        open={closeOpen}
        anchor={closeBtn.current}
        edge="bottom"
        place={closeBtn.current ? anchorAbove(closeBtn.current) : 'above'}
        role="menu"
        label={t('boardView.tray.closeAs')}
        onClose={() => setCloseOpen(false)}
      >
        <MenuLabel>{t('boardView.tray.closeAs')}</MenuLabel>
        {closing.map((b) => (
          <MenuItem
            key={b.move.to}
            onPick={() => {
              setCloseOpen(false);
              press(b);
            }}
          >
            {b.label}
          </MenuItem>
        ))}
      </Pop>
    </section>
  );
}
