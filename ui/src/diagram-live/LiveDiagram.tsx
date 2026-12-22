// A hand-in's diagram as a canvas inside the review: looked at, rearranged, asked about, noted and
// corrected. Moving a box is layout and is kept; every other move is a proposal or a note that the
// person sends together, and the agent's file is never edited here.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { ChangeBar, RoundPanel, roundItems, targetOfChange } from './Bars.tsx';
import type { Pin } from './Box.tsx';
import { Card, type CardActions } from './Card.tsx';
import type { Inset } from './camera.ts';
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import type { DiagramFile } from './format.ts';
import { arrange, BOX, clearOf, LARGE, type Positions, zoneRects } from './layout.ts';
import {
  type Change,
  drawn,
  keyOf,
  newEdgeId,
  noteStanding,
  type Point,
  type Proposal,
  placeKey,
  proposalStanding,
  type ReviewState,
  STYLE_WORD,
  type Target,
  targetOf,
} from './model.ts';
import './live.css';

export type LiveDiagramProps = {
  // Every round handed in so far, in order, and the one on screen (1-based).
  rounds: readonly DiagramFile[];
  round: number;
  // Which diagram this is: another one is laid out and arrives afresh.
  id: string;
  state: ReviewState;
  onState: (next: ReviewState) => void;
  phone: boolean;
  agent: string;
  // No colour by kind.
  sober?: boolean;
  onNext?: (() => void) | undefined;
};

type History = { past: Snap[]; future: Snap[] };
type Snap = Pick<ReviewState, 'positions' | 'changes' | 'notes'>;

const snap = (s: ReviewState): Snap => ({
  positions: s.positions,
  changes: s.changes,
  notes: s.notes,
});

let serial = 0;
const newId = (kind: string) => `p-${kind}-${Date.now().toString(36)}-${serial++}`;

export default function LiveDiagram({
  rounds,
  round,
  id,
  state,
  onState,
  phone,
  agent,
  sober = false,
  onNext,
}: LiveDiagramProps) {
  const canvas = useRef<CanvasHandle>(null);
  const search = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<Target>();
  const [drop, setDrop] = useState<{ node: string; zone: string; at: Point }>();
  const [panel, setPanel] = useState(!phone);
  const [dimSame, setDimSame] = useState(false);
  const [found, setFound] = useState('');
  const [percent, setPercent] = useState(100);
  const [said, setSaid] = useState<{ text: string; undo?: boolean; key: number }>();
  const history = useRef<History>({ past: [], future: [] });
  const told = useRef(false);
  const stateNow = useRef(state);
  stateNow.current = state;

  const at = Math.max(0, Math.min(round, rounds.length) - 1);
  const after = rounds[at] as DiagramFile;
  const before = at > 0 ? rounds[at - 1] : undefined;
  const sent = state.sent.includes(round);
  const editable = !phone && !sent;

  // Another round or diagram: nothing held from the last one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when the picture changes
  useEffect(() => {
    setSelection(new Set());
    setRenaming(undefined);
    setDrop(undefined);
    setFound('');
    setSaid(undefined);
    history.current = { past: [], future: [] };
    setPanel(!phone);
    setDimSame(false);
  }, [id, round, phone]);

  const mine = useMemo(
    () => state.changes.filter((c) => c.round === round),
    [state.changes, round],
  );
  const notes = useMemo(() => state.notes.filter((n) => n.round === round), [state.notes, round]);
  const proposals = useMemo(() => {
    const list = mine.map((c) => c.proposal);
    if (drop) list.push({ op: 'move-zone', node: drop.node, zone: drop.zone });
    return list;
  }, [mine, drop]);
  const view = useMemo(() => drawn(before, after, proposals), [before, after, proposals]);

  // A large diagram is laid out once the page has painted: what is seen first is never a blank.
  const large = after.nodes.length > LARGE;
  const [painted, setPainted] = useState<string>();
  const ready = !large || painted === id;
  useEffect(() => {
    if (ready) {
      if (!large) setPainted(undefined);
      return;
    }
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setPainted(id));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [ready, large, id]);

  // ---- where each box stands ----
  // A phone stands its boxes in its own tall arrangement; the desk's is left as it was.
  const keyFor = useCallback(
    (n: { id: string; zone?: string }) => (phone ? `${placeKey(n)}:phone` : placeKey(n)),
    [phone],
  );
  const positions = useMemo<Positions>(() => {
    // Round by round, so a later round keeps the places of the earlier ones and only lays out
    // what is new, even when it is the first one opened.
    if (!ready) return {};
    const shape = phone ? 0.55 : 1.8;
    const held: Record<string, Point> = { ...state.positions };
    for (let i = 0; i < at; i++) {
      const past = drawn(rounds[i - 1], rounds[i] as DiagramFile, []);
      const placed = arrange(past, held, keyFor, shape);
      for (const n of past.nodes) held[keyFor(n)] ??= placed[n.id] as Point;
    }
    if (drop) held[keyFor({ id: drop.node, zone: drop.zone })] = drop.at;
    return arrange(view, held, keyFor, shape);
  }, [ready, state.positions, rounds, at, view, drop, keyFor, phone]);

  // What was laid out is kept, so nothing shifts on its own later.
  useEffect(() => {
    if (drop) return;
    const missing = view.nodes.filter((n) => !state.positions[keyFor(n)] && positions[n.id]);
    if (!missing.length) return;
    const next = { ...stateNow.current.positions };
    for (const n of missing) next[keyFor(n)] = positions[n.id] as Point;
    stateNow.current = { ...stateNow.current, positions: next };
    onState(stateNow.current);
  }, [view, positions, state.positions, drop, onState, keyFor]);

  const say = useCallback((text: string, undo = false) => {
    setSaid({ text, undo, key: Date.now() });
  }, []);
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(undefined), said.undo ? 9000 : 4500);
    return () => window.clearTimeout(timer);
  }, [said]);

  // ---- what the person does ----
  const commit = useCallback(
    (next: Partial<Snap>) => {
      history.current.past.push(snap(stateNow.current));
      history.current.future = [];
      if (history.current.past.length > 200) history.current.past.shift();
      stateNow.current = { ...stateNow.current, ...next };
      onState(stateNow.current);
    },
    [onState],
  );
  const travel = useCallback(
    (back: boolean) => {
      const from = back ? history.current.past : history.current.future;
      const to = back ? history.current.future : history.current.past;
      const s = from.pop();
      if (!s) return;
      to.push(snap(stateNow.current));
      stateNow.current = { ...stateNow.current, ...s };
      onState(stateNow.current);
      setSaid(undefined);
    },
    [onState],
  );

  const nodeNow = (node: string) => view.nodes.find((n) => n.id === node);

  const move = useCallback(
    (moves: Positions) => {
      const next = { ...stateNow.current.positions };
      for (const [node, p] of Object.entries(moves)) {
        const n = view.nodes.find((x) => x.id === node);
        if (n) next[keyFor(n)] = p;
      }
      commit({ positions: next });
      if (!told.current) {
        told.current = true;
        say('Mover es solo acomodo: se guarda y no se le pide nada al agente.', true);
      }
    },
    [view, commit, say, keyFor],
  );

  const own = (p: Proposal) => p.op === 'add-node' || p.op === 'add-edge';

  // `zone` undefined: out of all zones.
  function moveZone(node: string, zone: string | undefined, where?: Point) {
    const n = nodeNow(node);
    if (!n) return;
    const changes = stateNow.current.changes;
    const added = changes.find(
      (c) => c.round === round && c.proposal.op === 'add-node' && c.proposal.id === node,
    );
    const into = zone ? { zone } : {};
    let nextChanges: Change[];
    if (added && added.proposal.op === 'add-node') {
      const { zone: _, ...rest } = added.proposal;
      const moved: Proposal = { ...rest, ...into };
      nextChanges = changes.map((c) => (c === added ? { ...c, proposal: moved } : c));
    } else {
      const rest = changes.filter(
        (c) => !(c.round === round && c.proposal.op === 'move-zone' && c.proposal.node === node),
      );
      const original = after.nodes.find((x) => x.id === node)?.zone;
      nextChanges =
        original === zone
          ? rest
          : [...rest, { id: newId('m'), round, proposal: { op: 'move-zone', node, ...into } }];
    }
    const positionsNext = { ...stateNow.current.positions };
    // Dropped on top of another box, it steps to the nearest free spot. From the card there is no
    // `where`: a spot is found in the zone, unless it already had one.
    if (where) {
      const others = view.nodes.flatMap((x) => (x.id === node ? [] : (positions[x.id] ?? [])));
      positionsNext[keyFor({ id: node, ...(zone ? { zone } : {}) })] = clearOf(where, others);
    }
    commit({ changes: nextChanges, positions: positionsNext });
  }

  function remove(targets: readonly Target[]) {
    let changes = stateNow.current.changes;
    let notesNext = stateNow.current.notes;
    let gone = 0;
    const all = targets.every((t) => {
      const x =
        'node' in t
          ? nodeNow(t.node)
          : view.edges.find((e) => e.id === (t as { edge: string }).edge);
      return x?.mine.includes('removed');
    });
    for (const t of targets) {
      const key = keyOf(t);
      const added = changes.find(
        (c) => c.round === round && own(c.proposal) && keyOf(targetOfChange(c)) === key,
      );
      if (added) {
        // Their own new thing just goes, with what hangs from it.
        changes = changes.filter(
          (c) =>
            keyOf(targetOfChange(c)) !== key &&
            !(
              'node' in t &&
              c.proposal.op === 'add-edge' &&
              (c.proposal.from === t.node || c.proposal.to === t.node)
            ),
        );
        notesNext = notesNext.filter((n) => keyOf(n.target) !== key);
        gone++;
        continue;
      }
      const x = 'node' in t ? nodeNow(t.node) : view.edges.find((e) => e.id === t.edge);
      if (!x || x.mark === 'removed') continue;
      const without = changes.filter(
        (c) =>
          !(c.round === round && c.proposal.op === 'remove' && keyOf(targetOfChange(c)) === key),
      );
      if (all) changes = without;
      else if (without.length === changes.length) {
        changes = [...changes, { id: newId('r'), round, proposal: { op: 'remove', ...t } }];
        gone++;
      }
    }
    if (changes === stateNow.current.changes) return;
    commit({ changes, notes: notesNext });
    if (gone) say(gone === 1 ? 'Marcada para quitar.' : `${gone} marcadas para quitar.`, true);
  }

  function rename(t: Target, label: string | undefined) {
    setRenaming(undefined);
    if (label === undefined) return;
    const words = label.trim();
    const key = keyOf(t);
    const changes = stateNow.current.changes;
    const added = changes.find(
      (c) => c.round === round && own(c.proposal) && keyOf(targetOfChange(c)) === key,
    );
    if (added) {
      const p = added.proposal;
      let next: Proposal = p;
      if (p.op === 'add-node') {
        if (!words || words === p.label) return;
        next = { ...p, label: words };
      } else if (p.op === 'add-edge') {
        if (words === (p.label ?? '')) return;
        const { label: _, ...rest } = p;
        next = { ...rest, ...(words ? { label: words } : {}) };
      }
      commit({ changes: changes.map((c) => (c === added ? { ...c, proposal: next } : c)) });
      return;
    }
    const original =
      'node' in t
        ? after.nodes.find((n) => n.id === t.node)?.label
        : after.edges.find((e) => e.id === t.edge)?.label;
    const rest = changes.filter(
      (c) => !(c.round === round && c.proposal.op === 'rename' && keyOf(targetOfChange(c)) === key),
    );
    const next: Change[] =
      !words || words === (original ?? '')
        ? rest
        : [...rest, { id: newId('n'), round, proposal: { op: 'rename', ...t, to: words } }];
    if (next.length === changes.length && next.every((c, i) => c === changes[i])) return;
    commit({ changes: next });
  }

  function connect(from: string, to: string) {
    const existing = view.edges.find((e) => e.from === from && e.to === to && e.mark !== 'removed');
    if (existing) {
      setSelection(new Set([keyOf({ edge: existing.id })]));
      say('Ya están conectadas en ese sentido.');
      return;
    }
    const proposal = { op: 'add-edge', from, to, style: 'sync' } as const;
    commit({
      changes: [...stateNow.current.changes, { id: newId('c'), round, proposal }],
    });
    setSelection(new Set([keyOf({ edge: newEdgeId(proposal) })]));
  }

  function addBox(where: Point) {
    const rects = zoneRects(view.nodes, view.zones, positions);
    const zone = [...rects]
      .filter(
        ([, r]) => where.x > r.x && where.x < r.x + r.w && where.y > r.y && where.y < r.y + r.h,
      )
      .sort((a, b) => a[1].w * a[1].h - b[1].w * b[1].h)[0]?.[0];
    const node = {
      id: newId('b'),
      label: 'Caja nueva',
      nodeKind: 'service',
      ...(zone ? { zone } : {}),
    };
    // Where it was asked for, or just below what is already there.
    const p = { x: Math.round(where.x - BOX.w / 2), y: Math.round(where.y - BOX.h / 2) };
    const taken = () =>
      Object.values(positions).some(
        (q) => Math.abs(q.x - p.x) < BOX.w + 16 && Math.abs(q.y - p.y) < BOX.h + 16,
      );
    for (let i = 0; i < 40 && taken(); i++) p.y += 40;
    commit({
      changes: [
        ...stateNow.current.changes,
        { id: newId('c'), round, proposal: { op: 'add-node', ...node } },
      ],
      positions: { ...stateNow.current.positions, [keyFor(node)]: p },
    });
    setSelection(new Set([keyOf({ node: node.id })]));
    setRenaming({ node: node.id });
  }

  const go = useCallback((t: Target) => {
    setSelection(new Set([keyOf(t)]));
    canvas.current?.focus(t);
  }, []);

  const select = useCallback((keys: Set<string>) => {
    setSelection(keys);
    setRenaming(undefined);
  }, []);

  const single = selection.size === 1 ? targetOf([...selection][0] as string) : undefined;
  // The card never covers the box it speaks of.
  const singleBox = single && 'node' in single ? single.node : undefined;
  useEffect(() => {
    if (singleBox) canvas.current?.reveal(singleBox);
  }, [singleBox]);

  const actions: CardActions = {
    close: () => setSelection(new Set()),
    go,
    ask: (target, text) => {
      onState({
        ...stateNow.current,
        questions: [...stateNow.current.questions, { id: newId('q'), round, target, text }],
      });
      say(`Pregunta enviada a ${agent}.`);
    },
    note: (target, text) =>
      commit({
        notes: [...stateNow.current.notes, { id: newId('note'), round, target, text }],
      }),
    dropNote: (note) => commit({ notes: stateNow.current.notes.filter((n) => n.id !== note) }),
    dropChange: (change) =>
      commit({ changes: stateNow.current.changes.filter((c) => c.id !== change) }),
    rename: (t) => setRenaming(t),
    relabel: rename,
    restyle: (edgeId, style) =>
      commit({
        changes: stateNow.current.changes.map((c) =>
          c.proposal.op === 'add-edge' && newEdgeId(c.proposal) === edgeId
            ? { ...c, proposal: { ...c.proposal, style } }
            : c,
        ),
      }),
    remove: (t) => remove([t]),
    moveZone: (node, zone) => moveZone(node, zone),
  };

  // ---- pins ----
  const pins = useMemo(() => {
    const m = new Map<string, Pin[]>();
    const put = (t: Target, pin: Pin) => {
      const k = keyOf(t);
      m.set(k, [...(m.get(k) ?? []), pin]);
    };
    let n = 0;
    if (before) {
      // What was asked in the round before, numbered as the list numbers it.
      for (const c of state.changes.filter((x) => x.round === round - 1))
        put(targetOfChange(c), {
          key: c.id,
          text: `${++n}`,
          kind: 'note',
          look: proposalStanding(c.proposal, before, after),
        });
      for (const note of state.notes.filter((x) => x.round === round - 1))
        put(note.target, {
          key: note.id,
          text: `${++n}`,
          kind: 'note',
          look: noteStanding(note, before, after),
        });
    }
    for (const note of notes)
      put(note.target, {
        key: note.id,
        text: `${++n}`,
        kind: 'note',
        look: sent ? 'sent' : 'mine',
      });
    for (const q of state.questions.filter((x) => x.round === round || x.round === round - 1))
      put(q.target, {
        key: q.id,
        text: '?',
        kind: 'question',
        look: q.answer ? 'attended' : 'sent',
      });
    return m;
  }, [state.changes, state.notes, state.questions, notes, before, after, round, sent]);

  // ---- keys ----
  function keys(e: React.KeyboardEvent) {
    const t = e.target as HTMLElement;
    // A menu is drawn apart and keeps its own keys, though its events still pass through here.
    if (t.closest('input, textarea, select, .pop')) return;
    const command = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const picked = [...selection].map(targetOf);
    if (command && key === 'z') {
      e.preventDefault();
      travel(!e.shiftKey);
    } else if (command && key === 'y') {
      e.preventDefault();
      travel(false);
    } else if (command && key === 'a') {
      e.preventDefault();
      setSelection(new Set(view.nodes.map((n) => keyOf({ node: n.id }))));
    } else if (command) return;
    else if (e.key === 'Escape') {
      if (drop) setDrop(undefined);
      else setSelection(new Set());
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editable && picked.length) {
      e.preventDefault();
      remove(picked);
    } else if (e.key === 'F2' && editable && single) {
      e.preventDefault();
      setRenaming(single);
    } else if ((e.key === 'Enter' || e.key === ' ') && t.classList.contains('dl-box')) {
      e.preventDefault();
      const box = keyOf({ node: t.dataset.id as string });
      setSelection((was) => {
        if (!e.shiftKey) return new Set([box]);
        const next = new Set(was);
        if (next.has(box)) next.delete(box);
        else next.add(box);
        return next;
      });
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      const boxes = picked.filter((p) => 'node' in p) as { node: string }[];
      if (boxes.length && editable) {
        const step = e.shiftKey ? 40 : 8;
        const moves: Positions = {};
        for (const b of boxes) {
          const p = positions[b.node];
          if (p) moves[b.node] = { x: p.x + dx * step, y: p.y + dy * step };
        }
        canvas.current?.settled(moves);
        move(moves);
      } else canvas.current?.pan(-dx * 90, -dy * 90);
    } else if (e.key === '+' || e.key === '=') canvas.current?.zoom(1.3);
    else if (e.key === '-') canvas.current?.zoom(1 / 1.3);
    else if (e.key === '0') canvas.current?.fit();
    else if (e.key === '/') {
      e.preventDefault();
      search.current?.focus();
    }
  }

  // ---- the frame ----
  const hasPanel = !!before;
  const cardOpen = !!single;
  // The bar of changes takes a strip at the foot only once there is something to send.
  const bar = mine.length + notes.length ? 58 : 0;
  const inset: Inset = phone
    ? {
        top: before ? 116 : 64,
        right: 10,
        bottom: cardOpen ? Math.round(window.innerHeight * 0.46) : 66 + bar,
        left: 10,
      }
    : {
        top: 22,
        right: cardOpen ? 372 : 28,
        bottom: 22 + bar,
        left: hasPanel && panel ? 332 : 28,
      };
  const matches = found
    ? view.nodes.filter((n) => n.label.toLowerCase().includes(found.toLowerCase())).slice(0, 6)
    : [];
  const changed = before ? roundItems(before, after).length : 0;
  const moved = history.current.past.some((s) => s.positions !== state.positions);

  if (!ready)
    return (
      <div className="dl" data-phone={phone || undefined}>
        <p className="dl-laying" role="status">
          Acomodando {after.nodes.length} cajas…
        </p>
      </div>
    );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the canvas's keys, wherever the focus stands in it
    <div
      className="dl"
      data-phone={phone || undefined}
      data-card={cardOpen || undefined}
      data-sober={sober || undefined}
      data-panel={(hasPanel && panel) || undefined}
      onKeyDown={keys}
    >
      <DiagramCanvas
        ref={canvas}
        drawn={view}
        positions={positions}
        stage={`${id}/${round}`}
        selection={selection}
        pins={pins}
        sent={sent}
        editable={editable}
        dimSame={dimSame}
        renaming={renaming}
        inset={inset}
        map={!phone}
        onSelect={select}
        onMove={move}
        onDropZone={(node, zone, where) => setDrop({ node, zone, at: where })}
        onConnect={connect}
        onRename={(t) => {
          if (!editable) return;
          setSelection(new Set([keyOf(t)]));
          setRenaming(t);
        }}
        onRenamed={rename}
        onAddBox={(where) => editable && addBox(where)}
        onZoom={setPercent}
      />

      {hasPanel && before ? (
        panel ? (
          <RoundPanel
            round={round}
            before={before}
            after={after}
            changes={state.changes.filter((c) => c.round === round - 1)}
            notes={state.notes.filter((n) => n.round === round - 1)}
            general={state.general[round - 1] ?? ''}
            agent={agent}
            dimSame={dimSame}
            onDimSame={setDimSame}
            onGo={(t) => {
              if (phone) setPanel(false);
              go(t);
            }}
            onClose={() => setPanel(false)}
          />
        ) : (
          <button type="button" className="dl-panel-pill dl-float" onClick={() => setPanel(true)}>
            <Icon name="list" />
            Ronda {round} · {changed} cambios
          </button>
        )
      ) : null}

      <div className="dl-top dl-float">
        <div className="dl-search">
          <input
            ref={search}
            type="search"
            aria-label="Buscar una caja"
            placeholder="Buscar una caja"
            value={found}
            onChange={(e) => setFound(e.target.value)}
            onKeyDown={(e) => {
              const first = matches[0];
              if (e.key === 'Enter' && first) {
                go({ node: first.id });
                setFound('');
              }
              if (e.key === 'Escape') {
                setFound('');
                e.currentTarget.blur();
              }
              e.stopPropagation();
            }}
          />
          {found ? (
            <ul>
              {matches.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      go({ node: n.id });
                      setFound('');
                    }}
                  >
                    {n.label}
                    <i>{view.zones.find((z) => z.id === n.zone)?.label}</i>
                  </button>
                </li>
              ))}
              {matches.length ? null : <li className="dl-none">Ninguna caja se llama así</li>}
            </ul>
          ) : null}
        </div>
        {editable ? (
          <Button size="sm" onClick={() => addBox(canvas.current?.center() ?? { x: 0, y: 0 })}>
            <Icon name="plus" />
            Caja
          </Button>
        ) : null}
      </div>

      {!phone && view.edges.some((e) => e.style && e.style !== 'sync') ? (
        <ul className="dl-key" aria-label="Tipos de conexión">
          {(['sync', 'async', 'secret'] as const)
            .filter((s) => view.edges.some((e) => (e.style ?? 'sync') === s))
            .map((s) => (
              <li key={s} data-style={s}>
                <svg width="26" height="4" aria-hidden="true">
                  <line x1="1" y1="2" x2="25" y2="2" />
                </svg>
                {STYLE_WORD[s].split(' (')[0]}
              </li>
            ))}
        </ul>
      ) : null}

      <div className="dl-zoom dl-float">
        <button type="button" aria-label="Alejar" onClick={() => canvas.current?.zoom(1 / 1.3)}>
          −
        </button>
        <span className="dl-percent">{percent}%</span>
        <button type="button" aria-label="Acercar" onClick={() => canvas.current?.zoom(1.3)}>
          +
        </button>
        <button type="button" className="dl-fit" onClick={() => canvas.current?.fit()}>
          Encajar
        </button>
        {moved && editable ? (
          <button
            type="button"
            className="dl-fit"
            onClick={() => {
              commit({ positions: {} });
              canvas.current?.fit();
            }}
          >
            Reacomodar
          </button>
        ) : null}
      </div>

      {single ? (
        <Card
          key={keyOf(single)}
          target={single}
          drawn={view}
          files={rounds.slice(0, at + 1)}
          before={before}
          zones={view.zones}
          changes={mine}
          // What was said in the round before stays on its place, with what was answered.
          notes={state.notes.filter((n) => n.round === round || n.round === round - 1)}
          round={round}
          questions={state.questions.filter((q) => q.round <= round)}
          agent={agent}
          editable={editable}
          phone={phone}
          sent={sent}
          actions={actions}
        />
      ) : selection.size > 1 ? (
        <section className="dl-many dl-float" aria-label="Selección">
          <b>{selection.size} seleccionadas</b>
          <span>{editable ? 'Arrastra una para moverlas juntas.' : ''}</span>
          {editable ? (
            <Button size="sm" variant="text" onClick={() => remove([...selection].map(targetOf))}>
              Quitar
            </Button>
          ) : null}
          <Button size="sm" variant="text" onClick={() => setSelection(new Set())}>
            Soltar
          </Button>
        </section>
      ) : null}

      {drop ? (
        <div className="dl-ask dl-float" role="alertdialog" aria-label="Cambiar de zona">
          <p>
            ¿Mover <b>{nodeNow(drop.node)?.label}</b> a{' '}
            <b>{view.zones.find((z) => z.id === drop.zone)?.label}</b>?
          </p>
          <p className="dl-hint">Cambiar de zona cambia el diagrama: es un pedido para {agent}.</p>
          <div className="dl-row">
            <Button size="sm" variant="text" onClick={() => setDrop(undefined)}>
              Devolverla
            </Button>
            <Button
              size="sm"
              variant="primary"
              ref={(el) => el?.focus({ preventScroll: true })}
              onClick={() => {
                const d = drop;
                setDrop(undefined);
                moveZone(d.node, d.zone, d.at);
              }}
            >
              Proponer el cambio
            </Button>
          </div>
        </div>
      ) : null}

      <ChangeBar
        files={rounds.slice(0, at + 1)}
        changes={mine}
        notes={notes}
        sent={sent}
        general={state.general[round] ?? ''}
        agent={agent}
        onGeneral={(text) =>
          onState({
            ...stateNow.current,
            general: { ...stateNow.current.general, [round]: text },
          })
        }
        onGo={go}
        onDropChange={actions.dropChange}
        onDropNote={actions.dropNote}
        onDiscard={() => {
          commit({
            changes: stateNow.current.changes.filter((c) => c.round !== round),
            notes: stateNow.current.notes.filter((n) => n.round !== round),
          });
          say('Descartaste los cambios.', true);
        }}
        onSend={() => {
          onState({ ...stateNow.current, sent: [...stateNow.current.sent, round] });
          history.current = { past: [], future: [] };
          say(`Enviado a ${agent}. Nada se editó: son notas sobre su archivo.`);
        }}
        onNext={round < rounds.length ? onNext : undefined}
      />

      <p className="dl-said-toast" role="status" data-on={said ? true : undefined}>
        {said ? (
          <span key={said.key}>
            {said.text}
            {said.undo && history.current.past.length ? (
              <button type="button" onClick={() => travel(true)}>
                Deshacer
              </button>
            ) : null}
          </span>
        ) : null}
      </p>
    </div>
  );
}
