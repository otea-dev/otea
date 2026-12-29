// A diagram of a hand-in as a canvas inside the review: looked at, rearranged, asked about, noted
// and corrected. Moving a box is layout and is kept; every other move is a note or a proposal of the
// round, which goes with the review's one send-back. The agent's file is never edited here, and what
// changed between rounds is the server's comparison, never one worked out on the page.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ItemPicture } from '../../../src/app/diagram-looks.ts';
import type { KeptHand } from '../../../src/core/diagram-hand.ts';
import type { Hue } from '../../../src/core/diagram-look.ts';
import { proposalSay } from '../components/review/diagram-say.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import type { Pin } from './Box.tsx';
import { boxHeight } from './box-size.ts';
import { type Asking, Card, type CardActions, type Mine, type Said, styleWord } from './Card.tsx';
import type { Inset } from './camera.ts';
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import { focusOnce } from './focus.ts';
import type { DiagramChange, DiagramFile, Proposal } from './format.ts';
import { formBoxes, formScene } from './forms/form.ts';
import { carried, type Hand, handsDrawn, madeAt, madeFor } from './hand.ts';
import { ofSystem } from './kinds.ts';
import { type ChosenArrow, type ChosenBox, LookPanel } from './LookPanel.tsx';
import {
  arrange,
  arrangementShape,
  BOX,
  changedZone,
  clearOf,
  isList,
  keptPlaces,
  LARGE,
  type Positions,
  setSpot,
  spotOf,
  zoneRects,
} from './layout.ts';
import {
  type ArrowLook,
  type BoxLook,
  dressArrow,
  dressBox,
  fittingLooks,
  hueIn,
  type LookChanges,
  type Looks,
  lookChanges,
  lookOn,
  NO_LOOKS,
  quietZones,
  wearingPictures,
  withLook,
  withWords,
} from './looks.ts';
import {
  drawn,
  keyOf,
  newEdgeId,
  newNodeId,
  type Pictures,
  type Point,
  pictured,
  type Target,
  targetOf,
  targetOfProposal,
} from './model.ts';
import { ChangesPanel, changeRows, ListPanel } from './Panels.tsx';
import { StyleDots, StylePanel } from './StylePanel.tsx';
import { StoryBar } from './story/StoryBar.tsx';
import { StoryLayer } from './story/StoryLayer.tsx';
import { useStory } from './story/useStory.ts';
import { useLiking } from './style-pref.ts';
import { useUnproposed } from './unproposed.ts';
import './live.css';
import './looks.css';

export type { Asking, Mine, Said };

export type LiveDiagramProps = {
  // Which file and version this is: another one is laid out and arrives afresh.
  id: string;
  // Where words the computer did not take are kept: of this file of this item, whatever version.
  keptAt: string;
  doc: DiagramFile;
  // The version of the round before and the server's comparison with it; none in a first round.
  was?: DiagramFile | undefined;
  changes?: readonly DiagramChange[] | undefined;
  // Why the round before could not be compared with.
  lost?: string | undefined;
  // The pictures its boxes name, and those of the round before: the item's evidence by file name.
  pictures?: Pictures | undefined;
  wasPictures?: Pictures | undefined;
  mine: readonly Mine[];
  notes: readonly Said[];
  // Where the person put the boxes, and how they shaped arrows by hand, as the server keeps them.
  saved: Positions;
  savedPaths?: Readonly<Record<string, KeptHand>> | undefined;
  phone: boolean;
  // Keeps where the boxes stand and how arrows go; null puts one back where the drawing places it.
  onPlace?:
    | ((
        moves: Record<string, Point | null>,
        paths?: Record<string, KeptHand | null>,
      ) => Promise<false | readonly string[]>)
    | undefined;
  // This session may shape arrows: only the computer's signed-in desk, never a paired device.
  mayShape?: boolean | undefined;
  // How the person chose it to look, kept with the arrangement: told only what changes.
  savedLooks?: Looks | undefined;
  onLooks?: ((changes: LookChanges) => Promise<boolean>) | undefined;
  // The item's pictures a box may wear, read when the person asks to see them.
  itemPictures?: ((signal: AbortSignal) => Promise<ItemPicture[]>) | undefined;
  // An agent is at work on the item: what would reach it at once is not offered.
  atWork?: boolean | undefined;
  // True once it is kept; refused, why, in the words to show.
  onPropose?: ((p: Proposal) => Promise<boolean | string>) | undefined;
  onChange?: ((note: number, p: Proposal) => Promise<boolean | string>) | undefined;
  onWithdraw?: ((note: number, ...more: number[]) => Promise<boolean>) | undefined;
  onNote?: ((t: Target) => void) | undefined;
  ask?: Asking | undefined;
  // A place the review was asked to show.
  focus?: Target | undefined;
  // The look of the comparison this review was left in, and told when it changes: it lasts while
  // the person moves between the review's files.
  mode?: DiagramMode | undefined;
  onMode?: ((mode: DiagramMode) => void) | undefined;
  // Told once the diagram stands drawn; answers how to say it left the screen.
  onDrawn?: (() => () => void) | undefined;
};

// The round before with each box as tall as it is now, so that the places it gives leave room for
// what a box has to say today.
function sizedAs(view: ReturnType<typeof drawn>, now: { nodes: DiagramFile['nodes'] }) {
  const says = new Map(now.nodes.map((n) => [n.id, n.description]));
  return {
    ...view,
    nodes: view.nodes.map((n) =>
      says.has(n.id) ? { ...n, description: says.get(n.id) as string } : n,
    ),
  };
}

const placesOf = (at: Positions, ids: readonly string[]): Positions =>
  Object.fromEntries(
    ids.flatMap((id) => {
      const p = spotOf(at, id);
      return p ? [[id, p] as const] : [];
    }),
  );

const NO_PATHS: Readonly<Record<string, KeptHand>> = {};
// Nothing is chosen while a story is told.
const nothing = () => {};

// What one step changed of the arrows: each one's shape as it is kept, or null for none.
type Shapes = ReadonlyMap<string, KeptHand | null>;

export type DiagramMode = 'final' | 'changes';

export default function LiveDiagram({
  id,
  keptAt,
  doc,
  was,
  changes,
  lost,
  pictures,
  wasPictures,
  mine,
  notes,
  saved,
  savedPaths = NO_PATHS,
  phone,
  onPlace,
  mayShape,
  savedLooks,
  onLooks,
  itemPictures,
  atWork,
  onPropose,
  onChange,
  onWithdraw,
  onNote,
  ask,
  focus,
  mode: kept_mode,
  onMode,
  onDrawn,
}: LiveDiagramProps) {
  // With something to compare, the file as it is opens first; its changes are one press away.
  const compares = !!changes?.length;
  // A previous version stands beside this one, whatever it marks.
  const comparing = changes !== undefined;
  const [mode, setMode] = useState<DiagramMode>(kept_mode ?? 'final');
  const final = compares && mode === 'final';
  const canvas = useRef<CanvasHandle>(null);
  const search = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<Target>();
  // A box carried into another zone, waiting for the person to say it; `again` is what was drawn
  // before it was carried, to save it again if they do.
  const [drop, setDrop] = useState<{
    node: string;
    zone: string;
    at: Point;
    again: (next: Positions, moves: Positions) => Shapes;
  }>();
  // A new box before it has a name: nothing is proposed until it has one.
  const [fresh, setFresh] = useState<Extract<Proposal, { op: 'add-node' }>>();
  // Where boxes were put in this sitting, over what was kept.
  const [local, setLocal] = useState<Positions>({});
  // The boxes the person moved in this sitting; with those kept, the only places that are theirs.
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  // What was kept when it opened, held here so that Rearrange can empty it.
  const [stored, setStored] = useState(saved);
  useEffect(() => setStored(saved), [saved]);
  // The arrows shaped by hand, as kept when it opened and as shaped in this sitting.
  const [storedPaths, setStoredPaths] = useState(savedPaths);
  useEffect(() => setStoredPaths(savedPaths), [savedPaths]);
  const [shaped, setShaped] = useState<Shapes>(new Map());
  // The arrows whose shape the server would not keep: not drawn, shaped or sent again.
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  // Every shape kept for the file, drawn or set aside.
  const keptHands = useMemo(() => {
    const out = new Map<string, KeptHand>(Object.entries(storedPaths));
    for (const [id, hand] of shaped) {
      if (hand) out.set(id, hand);
      else out.delete(id);
    }
    for (const id of refused) out.delete(id);
    return out;
  }, [storedPaths, shaped, refused]);
  // On the desk the list of what changed stands open when there is something to say in it.
  const toSay = changes !== undefined || !!lost || notes.some((n) => n.earlier !== undefined);
  const [panel, setPanel] = useState<'changes' | 'list' | undefined>(
    !phone && toSay ? 'changes' : undefined,
  );
  // «What changed» belongs to the changes: it does not stand over the file alone.
  const stands = panel === 'changes' && final ? undefined : panel;
  const [dim, setDim] = useState(false);
  const [found, setFound] = useState('');
  const [percent, setPercent] = useState(100);
  const [said, setSaid] = useState<{ text: string; key: number }>();
  // What each step changed, to be undone: places and arrows' shapes, or looks.
  const past = useRef<
    (
      | {
          places: Positions;
          local: Positions;
          shapes: Shapes;
          sent: string[];
          theirs: ReadonlySet<string>;
        }
      | {
          looks: Looks;
        }
    )[]
  >([]);
  // How it was made to look in this sitting, over what was kept.
  const [chosen, setChosen] = useState<Looks>();
  const [styling, setStyling] = useState(false);
  const told = useRef(false);
  // Boxes are carried on the desk, but not where the order places them (a sequence, a timeline, a
  // comparison); changes are asked for only where the round can take them.
  const movable = !phone && !doc.view;
  const editable = !phone && !!onPropose;

  // Another file or version: nothing held from the last one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when the picture changes
  useEffect(() => {
    setSelection(new Set());
    setRenaming(undefined);
    setDrop(undefined);
    setFresh(undefined);
    setLocal({});
    setMoved(new Set());
    setShaped(new Map());
    setRefused(new Set());
    setFound('');
    setSaid(undefined);
    setChosen(undefined);
    setStyling(false);
    past.current = [];
  }, [id]);
  const compared = changes !== undefined;
  // What there is to say may arrive after the file: the list opens with it, on the desk.
  useEffect(() => {
    if (toSay && !phone) setPanel((p) => p ?? 'changes');
  }, [toSay, phone]);

  const proposals = useMemo(() => {
    const list = mine.map((m) => m.proposal);
    if (fresh) list.push(fresh);
    if (drop) list.push({ op: 'move-zone', node: drop.node, zone: drop.zone });
    return list;
  }, [mine, fresh, drop]);
  const compared_view = useMemo(
    () => pictured(drawn(doc, was, changes ?? [], proposals), pictures, wasPictures),
    [doc, was, changes, proposals, pictures, wasPictures],
  );
  // The file alone: no removed box or line, no mark and no name it had. The person's own stay.
  const final_view = useMemo(
    () => pictured(drawn(doc, undefined, [], proposals), pictures),
    [doc, proposals, pictures],
  );
  const drawnView = final ? final_view : compared_view;
  const looks = chosen ?? savedLooks ?? NO_LOOKS;
  const view = useMemo(
    () => formBoxes(wearingPictures(drawnView, looks.boxes), phone),
    [drawnView, phone, looks.boxes],
  );

  // The story, played on the drawing as it stands. While it is open nothing is chosen, edited or
  // listed: it is all there again on leaving.
  const story = useStory(doc.story, view.edges, id);
  const telling = story.on;
  const open_panel = telling ? undefined : stands;
  useEffect(() => {
    if (!telling) return;
    setSelection(new Set());
    setRenaming(undefined);
    setStyling(false);
    setFound('');
  }, [telling]);

  // A large diagram is laid out once the page has painted: what is seen first is never a blank.
  const large = doc.nodes.length > LARGE;
  const [painted, setPainted] = useState<string>();
  const laid = !large || painted === id;
  const ready = laid;
  useEffect(() => {
    if (laid) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setPainted(id));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [laid, id]);

  useEffect(() => (ready ? onDrawn?.() : undefined), [ready, onDrawn]);

  // ---- where each box stands ----
  const shape = arrangementShape(phone, Object.keys(stored).length > 0);
  // The round before is laid out first, so what both hold stays where it was.
  const base = useMemo(
    () =>
      ready && was
        ? arrange(
            sizedAs(drawn(was, undefined, [], []), doc),
            stored,
            shape,
            new Set(Object.keys(stored)),
          )
        : {},
    [ready, was, doc, stored, shape],
  );
  const kept = useMemo(() => keptPlaces(stored, view, changes ?? []), [stored, view, changes]);
  // A sequence, a timeline and a comparison place their boxes by the order, never by what was kept.
  const scene = useMemo(
    () => (ready ? formScene(quietZones(view, looks.style, comparing), phone) : undefined),
    [ready, view, looks.style, comparing, phone],
  );
  const positions = useMemo<Positions>(() => {
    if (!ready) return {};
    if (scene) return scene.positions;
    // The places of the round before are for comparing with it: the file alone is laid out by
    // itself, so no gap is left where a box was.
    const held: Positions = final ? {} : { ...base };
    for (const c of changes ?? []) if (changedZone(c)) delete held[c.id];
    // Spread, never `Object.assign`: a box may be named `__proto__`.
    const all: Positions = { ...held, ...kept, ...local };
    if (drop) setSpot(all, drop.node, drop.at);
    const theirs = new Set([...Object.keys(kept), ...moved, ...(drop ? [drop.node] : [])]);
    // What is being put somewhere stands there: the others make way.
    return arrange(view, all, shape, theirs, new Set(drop ? [drop.node] : []));
  }, [ready, scene, final, base, kept, local, moved, view, changes, drop, shape]);
  // What a shape of each arrow of the file is made for, as the file has it.
  const madeNow = useMemo(() => madeFor(doc.edges), [doc]);
  // What is drawn of what is kept, and the arrows whose shape is set aside. A path is drawn for the
  // arrow it was made for and only while its two boxes stand where they stood then, or both the same
  // distance from there. The place of the words goes with the arrow, along whatever line it has.
  const { shapes, aside } = useMemo(
    () => handsDrawn(madeNow, keptHands, positions),
    [keptHands, madeNow, positions],
  );

  const say = useCallback((text: string) => setSaid({ text, key: Date.now() }), []);
  useEffect(() => {
    if (!said) return;
    // A reason is read at a reader's pace.
    const timer = window.setTimeout(
      () => setSaid(undefined),
      Math.max(4500, said.text.length * 70),
    );
    return () => window.clearTimeout(timer);
  }, [said]);

  // Said once, on this device, for what is set aside. Not while a box waits to hear its zone.
  const asideKey = ready && !drop && aside.length ? JSON.stringify(aside) : '';
  const asideCount = aside.length;
  useEffect(() => {
    if (!asideKey) return;
    const at = `otea.review.aside.${keptAt}`;
    try {
      if (localStorage.getItem(at) === asideKey) return;
      localStorage.setItem(at, asideKey);
    } catch {
      // No store: it is said again the next time.
    }
    say(t('live.hand.aside', { count: asideCount }));
  }, [asideKey, asideCount, keptAt, say]);

  // ---- moving boxes: layout, kept and asked of nobody ----
  const ofFile = useMemo(() => new Set(doc.nodes.map((n) => n.id)), [doc]);
  // Only an arrow the file has is shaped: never one proposed or taken out, nor one whose shape the
  // server would not keep.
  const arrowsOfFile = useMemo(
    () => new Set(doc.edges.flatMap((e) => (refused.has(e.id) ? [] : [e.id]))),
    [doc, refused],
  );
  const keep = useCallback(
    async (
      next: Positions,
      paths: Shapes,
      failed: 'live.moveFailed' | 'live.hand.notKept',
      // The boxes this step is about: where Otea put the others is never kept as the person's.
      nodes: readonly string[],
      // Those that had no place of the person's before it, and have none after.
      forgotten: ReadonlySet<string> = new Set(),
    ) => {
      if (!onPlace) return;
      const moves = Object.fromEntries(
        nodes.flatMap((node) => {
          const at = forgotten.has(node) ? null : spotOf(next, node);
          return ofFile.has(node) && at !== undefined ? [[node, at] as const] : [];
        }),
      );
      // Of the arrows, only those that changed: another tab's stay as they are.
      const sent = [...paths].filter(([edge]) => !refused.has(edge));
      const went = await onPlace(moves, sent.length ? Object.fromEntries(sent) : undefined);
      if (!went) return say(t(failed));
      if (!went.length) return;
      setRefused((was_) => new Set([...was_, ...went]));
      const name = (node: string) => doc.nodes.find((n) => n.id === node)?.label ?? node;
      const arrows = went.map((edge) => {
        const e = doc.edges.find((x) => x.id === edge);
        return e ? `${name(e.from)} → ${name(e.to)}` : edge;
      });
      say(t('live.hand.refused', { arrows: arrows.join(', ') }));
    },
    [onPlace, ofFile, refused, doc, say],
  );
  const reshape = useCallback((changed: Shapes) => {
    if (changed.size) setShaped((was_) => new Map([...was_, ...changed]));
  }, []);
  // The boxes of a step: those it moves and those its shapes are made between.
  const touched = useCallback(
    (nodes: readonly string[], changed: Shapes) => [
      ...new Set([...nodes, ...[...changed.keys()].flatMap((id) => madeNow.get(id)?.ends ?? [])]),
    ],
    [madeNow],
  );
  const theirs = useMemo(() => new Set([...Object.keys(stored), ...moved]), [stored, moved]);
  // One step of the arrangement, undone as one.
  const arrange_ = useCallback(
    (
      next: Positions,
      changed: Shapes,
      failed: 'live.moveFailed' | 'live.hand.notKept',
      nodes: readonly string[],
    ) => {
      // As it was kept, so that undo gives back a shape that was set aside, still set aside.
      const before = new Map([...changed.keys()].map((id) => [id, keptHands.get(id) ?? null]));
      const sent = touched(nodes, changed);
      past.current.push({ places: positions, local, shapes: before, sent, theirs });
      // Only what this step is about: the rest stands as each view lays it out.
      setLocal((was_) => ({ ...was_, ...placesOf(next, sent) }));
      setMoved((was_) => new Set([...was_, ...sent]));
      reshape(changed);
      void keep(next, changed, failed, sent);
    },
    [positions, local, keptHands, reshape, keep, touched, theirs],
  );
  // A shape drawn at a box the desk moves is saved again, with where its boxes stand now.
  const savedAgain = useCallback(
    (next: Positions, moves: Positions): Shapes => {
      const along = new Map<string, KeptHand>();
      if (!mayShape) return along;
      const gone = carried(view.edges, shapes, (node) => {
        const from = spotOf(positions, node);
        const to = spotOf(next, node);
        return from && to ? { x: to.x - from.x, y: to.y - from.y } : undefined;
      });
      for (const [id, hand] of shapes) {
        const made = madeNow.get(id);
        if (!hand.path || !made?.ends.some((node) => spotOf(moves, node))) continue;
        const now = madeAt(made, next);
        if (now) along.set(id, { ...(gone.get(id) ?? hand), ...now });
      }
      return along;
    },
    [positions, view.edges, shapes, mayShape, madeNow],
  );
  const move = useCallback(
    (moves: Positions) => {
      // What was just moved stays; a box it lands on makes way, and where one of the person's own
      // went is kept too.
      const ids = Object.keys(moves);
      const next = arrange(
        view,
        { ...positions, ...moves },
        shape,
        new Set([...theirs, ...ids]),
        new Set(ids),
      );
      const pushed = [...theirs].filter((id) => {
        const was = spotOf(positions, id);
        const is = spotOf(next, id);
        return !ids.includes(id) && was && is && (was.x !== is.x || was.y !== is.y);
      });
      arrange_(next, savedAgain(next, moves), 'live.moveFailed', [...ids, ...pushed]);
      if (!told.current) {
        told.current = true;
        say(t(onPlace ? 'live.moved' : 'live.moveFailed'));
      }
    },
    [view, positions, shape, theirs, savedAgain, arrange_, say, onPlace],
  );
  const shapeArrow = useCallback(
    (edge: string, hand: Hand | undefined) => {
      const now = madeAt(madeNow.get(edge), positions);
      if (!now) return;
      const set = hand && (hand.path || hand.label !== undefined) ? { ...hand, ...now } : null;
      // The places too: the shape holds between boxes that stand where they are now.
      arrange_(positions, new Map([[edge, set]]), 'live.hand.notKept', []);
    },
    [positions, madeNow, arrange_],
  );
  // ---- how it looks: the person's, kept with the arrangement, never a proposal ----
  const liking = useLiking();
  // This diagram's own style, where the person gave it one.
  const style = looks.style;
  const keepLooks = useCallback(
    (next: Looks) => {
      setChosen(next);
      const changes = lookChanges(looks, next);
      if (Object.keys(changes).length === 0) return;
      void onLooks?.(changes).then((went) => !went && say(t('look.notKept')));
    },
    [looks, onLooks, say],
  );
  const changeLooks = (next: Looks) => {
    past.current.push({ looks });
    keepLooks(next);
  };
  const dressed = useMemo(
    () =>
      new Map(
        view.nodes.map((n) => [
          n.id,
          dressBox(n, lookOn(looks.boxes, n.id), style, liking, comparing),
        ]),
      ),
    [view.nodes, looks.boxes, style, liking, comparing],
  );
  // The looks chosen for the arrows the file has at those ids.
  const worn = useMemo(() => fittingLooks(looks.arrows, madeNow), [looks.arrows, madeNow]);
  const arrowLooks = useMemo(
    () =>
      new Map(view.edges.map((e) => [e.id, dressArrow(e, lookOn(worn, e.id), style, comparing)])),
    [view.edges, worn, style, comparing],
  );
  const zoneHues = useMemo(
    () =>
      new Map<string, Hue>(
        view.zones.flatMap((z) => {
          const hue = style?.colour === false ? undefined : hueIn(z.color, comparing);
          return hue ? [[z.id, hue]] : [];
        }),
      ),
    [view.zones, style, comparing],
  );
  const picked = [...selection].map(targetOf);
  const chosenBoxes: ChosenBox[] = picked.flatMap((p) => {
    const n =
      'node' in p && ofFile.has(p.node) ? view.nodes.find((x) => x.id === p.node) : undefined;
    return n
      ? [
          {
            id: n.id,
            kind: n.kind,
            dressed: dressed.get(n.id) ?? {},
            own: !!lookOn(looks.boxes, n.id),
            picture: n.picture,
          },
        ]
      : [];
  });
  const chosenArrows: ChosenArrow[] = picked.flatMap((p) => {
    // One that is not in the file (proposed, removed) is offered no look: nothing would keep it.
    const inFile = 'edge' in p && doc.edges.some((e) => e.id === p.edge);
    const d = 'edge' in p && inFile ? arrowLooks.get(p.edge) : undefined;
    return d && 'edge' in p ? [{ id: p.edge, dressed: d, own: !!lookOn(worn, p.edge) }] : [];
  });
  const boxIds = chosenBoxes.map((b) => b.id);
  const arrowIds = chosenArrows.map((a) => a.id);
  // The chosen arrows with one more choice, never built on a look kept for another arrow.
  const dressArrows = (change: { [K in keyof ArrowLook]?: ArrowLook[K] | undefined }) => {
    const base = { ...looks.arrows };
    for (const id of arrowIds) if (!lookOn(worn, id)) delete base[id];
    return withWords(withLook<ArrowLook>(base, arrowIds, change), arrowIds, madeNow);
  };
  const lookPanel =
    !phone && (boxIds.length || arrowIds.length) ? (
      <LookPanel
        comparing={comparing}
        boxes={chosenBoxes}
        arrows={chosenArrows}
        pictures={itemPictures}
        onBoxes={(change) =>
          changeLooks({ ...looks, boxes: withLook<BoxLook>(looks.boxes, boxIds, change) })
        }
        onArrows={(change) => changeLooks({ ...looks, arrows: dressArrows(change) })}
        onColour={(color) =>
          changeLooks({
            ...looks,
            boxes: withLook<BoxLook>(looks.boxes, boxIds, { color }),
            arrows: dressArrows({ color }),
          })
        }
        onOriginal={() => {
          const boxes = { ...looks.boxes };
          const arrows = { ...looks.arrows };
          for (const id of boxIds) delete boxes[id];
          for (const id of arrowIds) delete arrows[id];
          changeLooks({ ...looks, boxes, arrows });
        }}
      />
    ) : undefined;

  const undo = () => {
    const before = past.current.pop();
    if (!before) return;
    if ('looks' in before) keepLooks(before.looks);
    else {
      // A move of the desk's like any other; what the step itself had of the shapes goes on top.
      const back = Object.fromEntries(
        Object.entries(before.places).filter(([node, to]) => {
          const at = spotOf(positions, node);
          return at && (at.x !== to.x || at.y !== to.y);
        }),
      );
      const shapesThen = new Map([...savedAgain(before.places, back), ...before.shapes]);
      setLocal(before.local);
      setMoved(new Set([...before.theirs].filter((node) => !Object.hasOwn(stored, node))));
      reshape(shapesThen);
      const forgotten = new Set(before.sent.filter((node) => !before.theirs.has(node)));
      void keep(before.places, shapesThen, 'live.moveFailed', before.sent, forgotten);
    }
  };
  // Something of the person's own to undo: a place in use of a box of the file, or a shape drawn. A
  // place kept for a box that is gone, or set aside, changes nothing on screen.
  const rearrangeable =
    shapes.size > 0 || Object.keys({ ...kept, ...local }).some((id) => ofFile.has(id));
  const rearrange = () => {
    past.current = [];
    setLocal({});
    setMoved(new Set());
    setStored({});
    const none = Object.fromEntries(doc.nodes.map((n) => [n.id, null]));
    let paths: Record<string, null> | undefined;
    // Who may not shape forgets no shape: it stays for the desk.
    if (mayShape) {
      // Every arrow of the file, and every shape kept: one set aside goes too.
      const all = [...doc.edges.map((e) => e.id), ...keptHands.keys()];
      paths = Object.fromEntries(all.map((id) => [id, null]));
      setStoredPaths({});
      setShaped(new Map());
    }
    // Only places and nulls are sent: there is no shape to refuse.
    void onPlace?.(none, paths).then((went) => !went && say(t('live.moveFailed')));
    canvas.current?.fit();
  };

  // The boxes and arrows of this file the person dressed by hand, and taking just those back.
  const dressedBoxes = Object.keys(looks.boxes).filter((id) => ofFile.has(id));
  const dressedArrows = Object.keys(worn).filter((id) => madeNow.has(id));
  const undress = () => {
    const boxes = { ...looks.boxes };
    const arrows = { ...looks.arrows };
    for (const id of dressedBoxes) delete boxes[id];
    for (const id of dressedArrows) delete arrows[id];
    changeLooks({ ...looks, boxes, arrows });
  };

  // ---- proposals: notes of the round with no words ----
  const about = (target: Target) =>
    mine.filter((m) => {
      const of = targetOfProposal(m.proposal);
      return of && keyOf(of) === keyOf(target);
    });
  // Said by the canvas itself: nothing of the page's is seen over an open review.
  const answered = useCallback(
    (went: boolean | string) => {
      say(went === true ? t('live.proposed') : went || t('live.proposeFailed'));
      return went === true;
    },
    [say],
  );
  const propose = useCallback(
    async (p: Proposal) => (onPropose ? answered(await onPropose(p)) : false),
    [onPropose, answered],
  );
  // In one call, so whatever is asked about them is asked once.
  const withdraw = async ([first, ...more]: readonly number[]) => {
    if (first !== undefined) await onWithdraw?.(first, ...more);
  };
  // One proposal of a kind for a place: the new one is said in the old one's note. Never taken back
  // and asked for again: what failed half way would leave two of them, or what hung from it gone.
  const replace = async (old: readonly Mine[], next: Proposal | undefined) => {
    const [first, ...more] = old;
    if (!first) return next ? propose(next) : true;
    if (!next) {
      await withdraw(old.map((m) => m.note));
      return true;
    }
    const went = answered((await onChange?.(first.note, next)) ?? false);
    if (went) await withdraw(more.map((m) => m.note));
    return went;
  };

  // Words typed into a name are never dropped: not taken, they stay in sight.
  const { unsent, hold, drop: discard } = useUnproposed(keptAt);
  const typed = (words: string, asked: Promise<boolean>) =>
    void asked.then((went) => (went ? discard(words) : hold(words)));

  const nodeNow = (node: string) => view.nodes.find((n) => n.id === node);

  function moveZone(
    node: string,
    zone: string | undefined,
    dropped?: { at: Point; again: (next: Positions, moves: Positions) => Shapes },
  ) {
    const n = nodeNow(node);
    if (!n) return;
    const added = about({ node }).find((m) => m.proposal.op === 'add-node');
    const into = zone ? { zone } : {};
    if (dropped) {
      // Kept as it is seen: the box where it was dropped, and one of the person's own that made
      // way where it went.
      const places: Positions = { ...stored, ...local };
      const pushed = [...theirs].filter((id) => {
        const was = spotOf(places, id);
        const is = spotOf(positions, id);
        return id !== node && was && is && (was.x !== is.x || was.y !== is.y);
      });
      const along = dropped.again(positions, { [node]: spotOf(positions, node) as Point });
      const sent = [node, ...pushed];
      setLocal((was_) => ({ ...was_, ...placesOf(positions, sent) }));
      setMoved((was_) => new Set([...was_, ...sent]));
      reshape(along);
      void keep(positions, along, 'live.moveFailed', touched(sent, along));
    }
    if (added && added.proposal.op === 'add-node') {
      const { zone: _, zoneName: __, ...rest } = added.proposal;
      void replace([added], { ...rest, ...into });
      return;
    }
    const before = about({ node }).filter((m) => m.proposal.op === 'move-zone');
    const own = doc.nodes.find((x) => x.id === node)?.zone;
    void replace(before, own === zone ? undefined : { op: 'move-zone', node, ...into });
  }

  function remove(targets: readonly Target[]) {
    const all = targets.every((target) => {
      const x =
        'node' in target ? nodeNow(target.node) : view.edges.find((e) => e.id === target.edge);
      return x?.mine.includes('removed');
    });
    const boxes = new Set(
      targets.flatMap((target) =>
        'node' in target && nodeNow(target.node)?.mine.includes('new') ? [target.node] : [],
      ),
    );
    const taken: number[] = [];
    for (const target of targets) {
      const x =
        'node' in target ? nodeNow(target.node) : view.edges.find((e) => e.id === target.edge);
      if (!x || x.mark === 'removed') continue;
      if (x.mine.includes('new')) {
        // Their own new thing just goes: what hangs from it goes with it where the notes are kept,
        // and so does an arrow to a new box picked with it.
        if ('from' in x && (boxes.has(x.from) || boxes.has(x.to))) continue;
        taken.push(...about(target).map((m) => m.note));
        continue;
      }
      const marked = about(target).filter((m) => m.proposal.op === 'remove');
      if (all) taken.push(...marked.map((m) => m.note));
      else if (!marked.length) void propose({ op: 'remove', ...target });
    }
    void withdraw(taken);
  }

  function rename(target: Target, label: string | undefined) {
    setRenaming(undefined);
    if (fresh && 'node' in target && target.node === fresh.id) {
      setFresh(undefined);
      if (label === undefined) return;
      const own = label.trim();
      const asked = propose({ ...fresh, label: own || fresh.label });
      if (own && own !== fresh.label) typed(own, asked);
      return;
    }
    if (label === undefined) return;
    const words = label.trim();
    const added = about(target).find(
      (m) => m.proposal.op === 'add-node' || m.proposal.op === 'add-edge',
    );
    if (added) {
      const p = added.proposal;
      if (p.op === 'add-node') {
        if (words && words !== p.label) typed(words, replace([added], { ...p, label: words }));
      } else if (p.op === 'add-edge' && words !== (p.label ?? '')) {
        const { label: _, ...rest } = p;
        const went = replace([added], { ...rest, ...(words ? { label: words } : {}) });
        if (words) typed(words, went);
      }
      return;
    }
    const before = about(target).filter((m) => m.proposal.op === 'rename');
    const own =
      'node' in target
        ? doc.nodes.find((n) => n.id === target.node)?.label
        : doc.edges.find((e) => e.id === target.edge)?.label;
    const same = !words || words === (own ?? '');
    const asked = before[0]?.proposal;
    if (asked?.op === 'rename' && asked.to === words) return;
    const went = replace(before, same ? undefined : { op: 'rename', ...target, to: words });
    if (!same) typed(words, went);
  }

  function connect(from: string, to: string) {
    const existing = view.edges.find((e) => e.from === from && e.to === to && e.mark !== 'removed');
    if (existing) {
      setSelection(new Set([keyOf({ edge: existing.id })]));
      say(t('live.joined'));
      return;
    }
    setSelection(new Set([keyOf({ edge: newEdgeId({ from, to }) })]));
    void propose({ op: 'add-edge', from, to, style: 'sync' });
  }

  function addBox(where: Point) {
    if (fresh) return;
    const grounds: [string, { x: number; y: number; w: number; h: number }][] = scene
      ? scene.grounds.map((g) => [g.zone, g.rect])
      : [...zoneRects(view.nodes, view.zones, positions)];
    const zone = grounds
      .filter(
        ([, r]) => where.x > r.x && where.x < r.x + r.w && where.y > r.y && where.y < r.y + r.h,
      )
      .sort((a, b) => a[1].w * a[1].h - b[1].w * b[1].h)[0]?.[0];
    const node = {
      op: 'add-node',
      id: `new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label: t('live.newBox'),
      nodeKind: 'service',
      ...(zone ? { zone } : {}),
    } as const;
    // Where it was asked for, or just below what is already there.
    const at = clearOf(
      { x: Math.round(where.x - BOX.w / 2), y: Math.round(where.y - BOX.h / 2) },
      view.nodes.flatMap((x) => {
        const p = spotOf(positions, x.id);
        return p ? [{ ...p, h: boxHeight(x) }] : [];
      }),
    );
    const added = newNodeId(node);
    setLocal((was_) => ({ ...was_, [added]: at }));
    setMoved((was_) => new Set([...was_, added]));
    setFresh(node);
    setSelection(new Set([keyOf({ node: node.id })]));
    setRenaming({ node: node.id });
  }

  // What is to be shown once the other look stands.
  const wanted = useRef<Target>(undefined);
  const switched = useRef(false);
  const switchTo = useCallback(
    (to: DiagramMode) => {
      switched.current = true;
      setMode(to);
      onMode?.(to);
      setSelection(new Set());
      if (to === 'changes' && !phone) setPanel('changes');
    },
    [onMode, phone],
  );
  const there = useCallback(
    (in_: ReturnType<typeof drawn>, target: Target) =>
      'node' in target
        ? in_.nodes.some((n) => n.id === target.node)
        : in_.edges.some((e) => e.id === target.edge),
    [],
  );
  const go = useCallback(
    (target: Target) => {
      // What was removed is only seen among the changes.
      if (final && !there(final_view, target) && there(compared_view, target)) {
        wanted.current = target;
        switchTo('changes');
        return;
      }
      setSelection(new Set([keyOf(target)]));
      canvas.current?.focus(target);
    },
    [final, final_view, compared_view, there, switchTo],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each switch of the look
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    const target = wanted.current;
    wanted.current = undefined;
    if (target) {
      setSelection(new Set([keyOf(target)]));
      canvas.current?.focus(target);
    } else canvas.current?.keepInSight();
  }, [final]);
  // The place asked for, once the boxes stand.
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focus || !ready) return;
    const key = `${id}:${keyOf(focus)}`;
    if (shown.current === key) return;
    shown.current = key;
    go(focus);
  }, [focus, ready, id, go]);

  const select = useCallback((keys: Set<string>) => {
    setSelection(keys);
    setRenaming(undefined);
    setStyling(false);
  }, []);

  const single = selection.size === 1 ? targetOf([...selection][0] as string) : undefined;
  const singleThere =
    !!single &&
    ('node' in single
      ? view.nodes.some((n) => n.id === single.node)
      : view.edges.some((e) => e.id === single.edge));
  // The card never covers the box it speaks of.
  const singleBox = single && 'node' in single ? single.node : undefined;
  useEffect(() => {
    if (singleBox) canvas.current?.reveal(singleBox);
  }, [singleBox]);

  const current = notes.filter((n) => n.earlier === undefined);
  const earlier = notes.filter((n) => n.earlier !== undefined);

  const actions: CardActions = {
    close: () => setSelection(new Set()),
    go,
    note: onNote,
    withdraw: (note) => void withdraw([note]),
    rename: (target) => setRenaming(target),
    relabel: rename,
    restyle: (edge, style) => {
      const added = about({ edge }).find((m) => m.proposal.op === 'add-edge');
      if (added && added.proposal.op === 'add-edge' && added.proposal.style !== style)
        void replace([added], { ...added.proposal, style });
    },
    remove: (target) => remove([target]),
    moveZone: (node, zone) => moveZone(node, zone),
    connect,
    asked: () => say(t('live.ask.sent')),
  };

  // ---- pins: the notes, numbered as the review numbers them ----
  const pins = useMemo(() => {
    const m = new Map<string, Pin[]>();
    for (const n of notes) {
      if (!n.target) continue;
      const key = keyOf(n.target);
      const look =
        n.earlier !== undefined ? (n.stale ? 'moved' : 'sent') : n.pending ? 'mine' : 'sent';
      m.set(key, [
        ...(m.get(key) ?? []),
        { key: `${n.id}`, text: `${n.number}`, kind: 'note', look },
      ]);
    }
    return m;
  }, [notes]);

  const styleButton = useRef<HTMLButtonElement>(null);
  const closeStyle = () => {
    setStyling(false);
    styleButton.current?.focus({ preventScroll: true });
  };

  // ---- keys ----
  function keys(e: React.KeyboardEvent) {
    const from = e.target as HTMLElement;
    // A menu is drawn apart and keeps its own keys, though its events still pass through here.
    if (from.closest('input, textarea, select, .pop')) return;
    const command = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const picked = [...selection].map(targetOf);
    // While the story is told the drawing is only looked at (its own keys are StoryBar's).
    if (telling && (command || !['+', '=', '-', '0'].includes(e.key))) return;
    // What is taken here is marked as taken, so the review around does not act on it too.
    if (command && key === 'z') {
      e.preventDefault();
      undo();
    } else if (command && key === 'a') {
      e.preventDefault();
      setSelection(new Set(view.nodes.map((n) => keyOf({ node: n.id }))));
    } else if (command) return;
    else if (e.key === 'Escape') {
      if (!drop && !styling && !selection.size && !panel) return;
      e.preventDefault();
      if (drop) setDrop(undefined);
      else if (styling) closeStyle();
      else if (selection.size) setSelection(new Set());
      else setPanel(undefined);
      // (a hidden «What changed» is already closed to the eye)
    } else if (from.closest('.dl-look, .dl-style')) {
      // The panels of the look keep the rest of their keys.
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editable && picked.length) {
      e.preventDefault();
      remove(picked);
    } else if (e.key === 'F2' && editable && single) {
      e.preventDefault();
      setRenaming(single);
    } else if (e.key === 'Enter' || e.key === ' ') {
      const box = from.closest<HTMLElement>('.dl-box, .dl-edge')?.dataset.id;
      if (!box) return;
      e.preventDefault();
      const chosen = keyOf(from.closest('.dl-edge') ? { edge: box } : { node: box });
      setSelection((was_) => {
        if (!e.shiftKey) return new Set([chosen]);
        const next = new Set(was_);
        if (next.has(chosen)) next.delete(chosen);
        else next.add(chosen);
        return next;
      });
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      const boxes = picked.filter((p) => 'node' in p) as { node: string }[];
      if (boxes.length && movable) {
        const step = e.shiftKey ? 40 : 8;
        const moves: Positions = {};
        for (const b of boxes) {
          const p = spotOf(positions, b.node);
          if (p) setSpot(moves, b.node, { x: p.x + dx * step, y: p.y + dy * step });
        }
        canvas.current?.settled(moves);
        move(moves);
      } else canvas.current?.pan(-dx * 90, -dy * 90);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      canvas.current?.zoom(1.3);
    } else if (e.key === '-') {
      e.preventDefault();
      canvas.current?.zoom(1 / 1.3);
    } else if (e.key === '0') {
      e.preventDefault();
      canvas.current?.fit();
    } else if (e.key === '/') {
      e.preventDefault();
      search.current?.focus();
    }
  }

  // A button that goes away with what it closed leaves the focus on the page, where the next
  // Escape would close the whole review: the canvas takes it back.
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | null>(null);
  useEffect(() => {
    const el = focused.current;
    if (!el || el.isConnected || document.activeElement !== document.body) return;
    focused.current = null;
    root.current?.focus({ preventScroll: true });
  });

  // ---- the frame ----
  const cardOpen = (!!single && singleThere) || (!phone && selection.size > 1);
  // Arrows the person drew otherwise no longer tell what the file meant by their line.
  const asWritten = view.edges.filter((e) => !lookOn(worn, e.id)?.line && !e.line);
  // Over the file alone the switch says it all.
  const hasChanges = !final && (compared || !!lost || mine.length > 0 || earlier.length > 0);
  // The notes on what the file alone no longer draws: said, so none is lost from sight.
  const onRemoved = final
    ? notes.flatMap((n) =>
        n.target && !there(final_view, n.target) && there(compared_view, n.target)
          ? [n.target]
          : [],
      )
    : [];
  // On its side (live.css) there is one row on top, the card stands at the side and the pill below.
  const low =
    phone && window.matchMedia?.('(orientation: landscape) and (max-height: 520px)').matches;
  const inset: Inset = phone
    ? {
        // under the switch and, when there is one, the pill to the panel
        top: low ? 64 : compares ? (final && !onRemoved.length ? 114 : 166) : 64,
        right: low && cardOpen ? Math.min(370, Math.round(window.innerWidth * 0.48) + 10) : 10,
        bottom: low ? 66 : cardOpen ? Math.round(window.innerHeight * 0.46) : 66,
        left: 10,
      }
    : {
        // Under the bar with the switch, so the first fit leaves the first group clear of it.
        top: compares ? 62 : 22,
        right: cardOpen ? 372 : 28,
        bottom: 22,
        left: open_panel ? 332 : 28,
      };
  const matches = found
    ? view.nodes.filter((n) => n.label.toLowerCase().includes(found.toLowerCase())).slice(0, 6)
    : [];
  const rows = useMemo(
    () => changeRows(changes ?? [], compared_view, was?.zones),
    [changes, compared_view, was],
  );

  if (!ready)
    return (
      <div className="dl-root" data-phone={phone || undefined} ref={root}>
        {laid ? null : (
          <p className="dl-laying" role="status">
            {t('live.laying', { count: doc.nodes.length })}
          </p>
        )}
      </div>
    );

  // What each stroke in use is has its own strip under the drawing, so it covers none of it; a
  // Mermaid flowchart's dashes say nothing Otea knows.
  const keyed =
    !phone &&
    (view.form === 'sequence' || !view.mermaid) &&
    asWritten.some((e) =>
      view.form === 'sequence' || ofSystem(view.nodes)
        ? e.style && e.style !== 'sync'
        : e.style === 'secret',
    );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the canvas's keys, wherever the focus stands in it
    <div
      className="dl-root"
      data-phone={phone || undefined}
      data-keyed={keyed || undefined}
      data-card={cardOpen || undefined}
      data-panel={open_panel ? true : undefined}
      data-story={telling || undefined}
      onKeyDown={keys}
      onFocus={(e) => {
        focused.current = e.target;
      }}
      ref={root}
      tabIndex={-1}
    >
      <DiagramCanvas
        ref={canvas}
        arranged={Object.keys(stored).length > 0}
        drawn={view}
        dressed={dressed}
        arrows={arrowLooks}
        zoneHues={zoneHues}
        positions={positions}
        scene={scene}
        narrow={phone}
        stage={`${id}`}
        selection={selection}
        pins={pins}
        editable={editable && !telling}
        movable={movable && !telling}
        dimSame={dim && !final}
        renaming={renaming}
        inset={inset}
        column={phone && isList(view.nodes, view.edges, view.zones)}
        map={!phone && !telling}
        onSelect={telling ? nothing : select}
        onByHand={telling ? story.pause : undefined}
        overlay={
          telling ? (
            <StoryLayer story={story} canvas={canvas} form={view.form} drawing={positions} />
          ) : undefined
        }
        onMove={move}
        hands={shapes}
        shapeable={arrowsOfFile}
        onHand={movable && mayShape && onPlace ? shapeArrow : undefined}
        onRefused={say}
        onDropZone={(node, zone, where) => setDrop({ node, zone, at: where, again: savedAgain })}
        onConnect={connect}
        onRename={(target) => {
          if (!editable) return;
          setSelection(new Set([keyOf(target)]));
          setRenaming(target);
        }}
        onRenamed={rename}
        onAddBox={(where) => editable && addBox(where)}
        onZoom={setPercent}
      />

      {open_panel === 'changes' ? (
        <ChangesPanel
          rows={rows}
          lost={lost}
          compared={compared}
          mine={mine}
          earlier={earlier}
          drawn={view}
          dim={dim}
          onDim={setDim}
          onGo={(target) => {
            if (phone) setPanel(undefined);
            go(target);
          }}
          onWithdraw={(note) => void withdraw([note])}
          onClose={() => setPanel(undefined)}
        />
      ) : open_panel === 'list' ? (
        <ListPanel
          drawn={view}
          onGo={(target) => {
            if (phone) setPanel(undefined);
            go(target);
          }}
          onClose={() => setPanel(undefined)}
        />
      ) : hasChanges ? (
        <button
          type="button"
          className="dl-panel-pill dl-float"
          onClick={() => setPanel('changes')}
        >
          <Icon name="list" />
          {[
            rows.length ? t('live.changes', { count: rows.length }) : undefined,
            mine.length ? t('live.proposals', { count: mine.length }) : undefined,
          ]
            .filter(Boolean)
            .join(' · ') || t('live.changesTitle')}
        </button>
      ) : onRemoved[0] ? (
        <button
          type="button"
          className="dl-panel-pill dl-float"
          onClick={() => go(onRemoved[0] as Target)}
        >
          {t('live.removedNotes', { count: onRemoved.length })}
        </button>
      ) : null}

      <div className="dl-top dl-float">
        {compares ? (
          <fieldset className="dl-mode" aria-label={t('live.view.label')}>
            <button type="button" aria-pressed={final} onClick={() => switchTo('final')}>
              {t('live.view.final')}
            </button>
            <button type="button" aria-pressed={!final} onClick={() => switchTo('changes')}>
              {t('live.view.changes')} <b>{rows.length}</b>
            </button>
          </fieldset>
        ) : null}
        <Button
          size="sm"
          aria-expanded={panel === 'list'}
          onClick={() => setPanel(panel === 'list' ? undefined : 'list')}
        >
          <Icon name="list" />
          {t('live.list')}
        </Button>
        <div className="dl-search">
          <input
            ref={search}
            type="search"
            aria-label={t('live.search')}
            placeholder={t('live.search')}
            value={found}
            onChange={(e) => setFound(e.target.value)}
            onKeyDown={(e) => {
              const first = matches[0];
              if (e.key === 'Enter' && first) {
                go({ node: first.id });
                setFound('');
              }
              if (e.key === 'Escape') {
                e.preventDefault();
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
              {matches.length ? null : <li className="dl-none">{t('live.searchNone')}</li>}
            </ul>
          ) : null}
        </div>
        {editable ? (
          <Button size="sm" onClick={() => addBox(canvas.current?.center() ?? { x: 0, y: 0 })}>
            <Icon name="plus" />
            {t('live.addBox')}
          </Button>
        ) : null}
        <Button
          ref={styleButton}
          size="sm"
          className="dl-style-open"
          aria-expanded={styling}
          aria-label={phone ? t('style.button') : undefined}
          onClick={() => {
            if (!styling) setSelection(new Set());
            setStyling(!styling);
          }}
        >
          <StyleDots
            colour={style ? style.colour : liking !== 'sober' || view.nodes.some((n) => n.color)}
          />
          {phone ? null : t('style.button')}
        </Button>
      </div>

      <StoryBar story={story} />

      {styling ? (
        <StylePanel
          style={style}
          boxes={dressedBoxes.length}
          arrows={dressedArrows.length}
          phone={phone}
          onStyle={(next) => changeLooks({ ...looks, style: next })}
          onUndress={undress}
          onClose={closeStyle}
        />
      ) : null}

      {(movable && atWork) || unsent.length ? (
        <div className="dl-held">
          {movable && atWork ? <span>{t('live.held')}</span> : null}
          {unsent.map((words) => (
            <span key={words} className="dl-unsent">
              {t('live.unsent', { words })}{' '}
              <button type="button" onClick={() => discard(words)}>
                {t('live.unsent.drop')}
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {keyed ? (
        <ul className="dl-key" aria-label={t('live.keysTitle')}>
          {(['sync', 'async', 'secret'] as const)
            .filter((s) => asWritten.some((e) => (e.style ?? 'sync') === s))
            .map((s) => (
              <li key={s} data-style={s}>
                <svg width="26" height="4" aria-hidden="true">
                  <line x1="1" y1="2" x2="25" y2="2" />
                </svg>
                {styleWord(s, view)}
              </li>
            ))}
        </ul>
      ) : null}

      <div className="dl-zoom dl-float">
        {/* Shown only while part of the diagram is out of sight (live.css). */}
        <button type="button" className="dl-more" onClick={() => canvas.current?.fit()}>
          {t('live.more')}
        </button>
        <button
          type="button"
          aria-label={t('live.zoomOut')}
          onClick={() => canvas.current?.zoom(1 / 1.3)}
        >
          −
        </button>
        <span className="dl-percent">{percent}%</span>
        <button
          type="button"
          aria-label={t('live.zoomIn')}
          onClick={() => canvas.current?.zoom(1.3)}
        >
          +
        </button>
        <button type="button" className="dl-fit" onClick={() => canvas.current?.fit()}>
          {t('live.fit')}
        </button>
        {movable && onPlace && rearrangeable ? (
          <button type="button" className="dl-fit" onClick={rearrange}>
            {t('live.rearrange')}
          </button>
        ) : null}
      </div>

      {telling ? null : single && singleThere ? (
        <Card
          key={keyOf(single)}
          target={single}
          drawn={view}
          zones={view.zones}
          mine={about(single)}
          notes={[...earlier, ...current].filter(
            (n) => n.target && keyOf(n.target) === keyOf(single),
          )}
          editable={editable}
          phone={phone}
          ask={ask}
          actions={actions}
          dressed={'node' in single ? dressed.get(single.node) : undefined}
          look={lookPanel}
        />
      ) : selection.size > 1 && !phone ? (
        <section className="dl-many-look dl-float" aria-label={t('live.selection')}>
          <header>
            <h2>{t('live.selected', { count: selection.size })}</h2>
            <Button size="sm" variant="text" onClick={() => setSelection(new Set())}>
              {t('live.release')}
            </Button>
          </header>
          {lookPanel}
          <footer>
            {movable ? <p className="dl-hint">{t('live.dragTogether')}</p> : null}
            {editable ? (
              <Button size="sm" variant="text" onClick={() => remove([...selection].map(targetOf))}>
                {t('live.card.remove')}
              </Button>
            ) : null}
          </footer>
        </section>
      ) : selection.size > 1 ? (
        <section className="dl-many dl-float" aria-label={t('live.selection')}>
          <b>{t('live.selected', { count: selection.size })}</b>
          <Button size="sm" variant="text" onClick={() => setSelection(new Set())}>
            {t('live.release')}
          </Button>
        </section>
      ) : null}

      {drop ? (
        <div className="dl-ask dl-float" role="alertdialog" aria-label={t('live.zone.title')}>
          <p>
            {proposalSay({
              op: 'move-zone',
              node: drop.node,
              name: nodeNow(drop.node)?.label ?? drop.node,
              zone: drop.zone,
              zoneName: view.zones.find((z) => z.id === drop.zone)?.label ?? drop.zone,
            })}
          </p>
          <p className="dl-hint">{t('live.zone.hint')}</p>
          <div className="dl-row">
            <Button size="sm" variant="text" onClick={() => setDrop(undefined)}>
              {t('live.zone.back')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              ref={focusOnce}
              onClick={() => {
                const d = drop;
                setDrop(undefined);
                moveZone(d.node, d.zone, d);
              }}
            >
              {t('live.zone.propose')}
            </Button>
          </div>
        </div>
      ) : null}

      <p className="dl-said-toast" role="status" data-on={said ? true : undefined}>
        {said ? <span key={said.key}>{said.text}</span> : null}
      </p>
    </div>
  );
}
