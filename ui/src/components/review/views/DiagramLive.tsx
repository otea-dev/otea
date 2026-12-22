// A diagram Otea reads, drawn as the live canvas inside the review: what it says comes from the
// server (the comparison with the round before, where the boxes were put) and what is done on it
// goes through the review (notes, proposals, questions, what was seen). Loaded only when a hand-in
// has a diagram to draw, so none of the canvas is in the first load.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiagramDoc } from '../../../../../src/core/diagram.ts';
import {
  type DiagramPositions,
  type DiagramView,
  fetchDiagram,
  fetchDiagramLayout,
  fetchDiagramLooks,
  postDiagramLayout,
  postDiagramLooks,
} from '../../../api.ts';
import type { Asking, Mine, Said } from '../../../diagram-live/LiveDiagram.tsx';
import LiveDiagram from '../../../diagram-live/LiveDiagram.tsx';
import { type LookChanges, type Looks, NO_LOOKS } from '../../../diagram-live/looks.ts';
import { keyOf, type Target, targetOfProposal } from '../../../diagram-live/model.ts';
import { t } from '../../../i18n/i18n.ts';
import { placeAsked, useReview } from '../context.tsx';
import { addedNow } from '../diagram-say.ts';
import type { ReviewItem } from '../model.ts';
import { type Anchor, anchorWord } from '../notes.ts';
import { rv } from '../words.ts';
import { FileNotes } from './Notes.tsx';

// Why there is no comparison: the computer was not reached, it speaks of a newer version of the
// file, or it could not read one of the two.
type NoView = 'offline' | 'newer' | 'failed';

const NOWHERE: DiagramPositions = {};

// What the server says of this file and the person's arrangement of it.
function useServer(item: string, file: string, evidence: number) {
  const [view, setView] = useState<DiagramView | NoView>();
  const [saved, setSaved] = useState<DiagramPositions | 'unread'>();
  const [looks, setLooks] = useState<Looks | 'unread'>();
  useEffect(() => {
    const stop = new AbortController();
    setView(undefined);
    setSaved(undefined);
    setLooks(undefined);
    fetchDiagramLooks(item, file, stop.signal).then(
      (read) => !stop.signal.aborted && setLooks(read ?? NO_LOOKS),
      () => !stop.signal.aborted && setLooks('unread'),
    );
    fetchDiagram(item, file, stop.signal).then(
      (read) => !stop.signal.aborted && setView(read.evidence === evidence ? read : 'newer'),
      // What `fetch` throws when nothing answered.
      (why) => !stop.signal.aborted && setView(why instanceof TypeError ? 'offline' : 'failed'),
    );
    fetchDiagramLayout(item, file, stop.signal).then(
      (positions) => !stop.signal.aborted && setSaved(positions ?? {}),
      () => !stop.signal.aborted && setSaved('unread'),
    );
    return () => stop.abort();
  }, [item, file, evidence]);
  return { view, saved, looks };
}

// The box or arrow a note is on. One pinned on the still drawing names a box by its label.
function targetOfAnchor(
  anchor: Anchor,
  docs: readonly (DiagramDoc | undefined)[],
): Target | undefined {
  if (anchor.t === 'edge') return { edge: anchor.edge };
  if (anchor.t === 'proposal') return targetOfProposal(anchor.proposal);
  if (anchor.t !== 'node') return undefined;
  const boxes = docs.flatMap((d) => d?.nodes ?? []);
  const found =
    boxes.find((n) => n.id === anchor.node) ?? boxes.find((n) => n.label === anchor.node);
  return { node: found?.id ?? anchor.node };
}

const anchorOfTarget = (target: Target): Anchor =>
  'node' in target ? { t: 'node', node: target.node } : { t: 'edge', edge: target.edge };

export default function DiagramLive({ item, doc }: { item: ReviewItem; doc: DiagramDoc }) {
  const review = useReview();
  const file = item.after.filename;
  const id = item.after.itemId;
  const { view, saved, looks } = useServer(id, file, item.after.id);
  const read = typeof view === 'object' ? view : undefined;
  const was = read?.was;
  const changes = read?.changes;
  // A version of the round before that cannot be compared with says so, never «no change».
  const lost = item.beforeFreed
    ? rv('earlier.freed')
    : !item.before
      ? undefined
      : view === 'offline'
        ? t('live.lost.offline')
        : view === 'newer'
          ? t('live.lost.newer')
          : view === 'failed' || read?.uncompared
            ? rv('diagram.beforeUnreadable')
            : undefined;

  const all = review.notesOf(item);
  // Which of them cannot be taken back from here.
  const held = all.map((n) => !review.withdraw || review.canWithdraw?.(n.id) === false);
  // The canvas is given the same notes until one of them changes: what is typed around it, a
  // question too, lays nothing out again.
  const asSaid = JSON.stringify([
    held,
    all.map((n) => [n.id, n.evidence, n.anchor, n.text, n.pending, n.round]),
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `asSaid` is what `all` and `held` say
  const { mine, notes } = useMemo(() => {
    const mine: Mine[] = [];
    const notes: Said[] = [];
    all.forEach((n, i) => {
      const earlier = n.evidence !== item.after.id;
      const fixed = held[i] ? { fixed: true } : {};
      if (n.anchor.t === 'proposal' && !earlier) {
        mine.push({ note: n.id, proposal: n.anchor.proposal, sent: !n.pending, ...fixed });
        return;
      }
      // What an earlier round asked to add is judged by whether it is there now.
      const added =
        earlier && n.anchor.t === 'proposal' ? addedNow(n.anchor.proposal, doc) : undefined;
      const target =
        added === undefined ? targetOfAnchor(n.anchor, [doc, was]) : added || undefined;
      // One on the whole file is said above the canvas, and one of this round with no box of its
      // own is in the review's list.
      if (!target && (!earlier || n.anchor.t === 'item')) return;
      const there =
        !!target &&
        ('node' in target
          ? doc.nodes.some((x) => x.id === target.node)
          : doc.edges.some((x) => x.id === target.edge));
      const touched =
        !!target &&
        changes?.some(
          (c) =>
            c.change !== 'retitled' &&
            c.change !== 'added' &&
            c.id === ('node' in target ? target.node : target.edge) &&
            c.what === ('node' in target ? 'box' : 'connection'),
        );
      notes.push({
        id: n.id,
        number: i + 1,
        text: n.text,
        target,
        where: target || added === false ? undefined : anchorWord(n.anchor),
        pending: n.pending,
        ...fixed,
        ...(earlier
          ? {
              earlier: n.round ?? item.priorRound ?? item.round - 1,
              // Elsewhere on the diagram than a box or an arrow, its place is the whole of it.
              stale:
                added === undefined && (target ? !there || !!touched : item.change === 'changed'),
              there: !!added,
            }
          : {}),
      });
    });
    return { mine, notes };
  }, [asSaid, doc, was, changes, item]);

  // What changed, in a few words, for the rail.
  useEffect(() => {
    if (!item.before) {
      review.size(item, rv(item.beforeFreed ? 'earlier.freed' : 'state.new'));
      return;
    }
    if (!changes) return;
    // The same count as the list, the canvas and `otea show`.
    review.size(
      item,
      changes.length ? t('live.changes', { count: changes.length }) : rv('diagram.same'),
    );
  }, [changes, item, review]);

  const onPlace = useCallback(
    (moves: Parameters<typeof postDiagramLayout>[2]) =>
      postDiagramLayout(id, file, moves).then(
        () => true,
        () => false,
      ),
    [id, file],
  );

  // One after the other, so a later choice is never overtaken by an earlier one.
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const onLooks = useCallback(
    (changes: LookChanges) => {
      const sent = sending.current.then(() =>
        postDiagramLooks(id, file, changes).then(
          () => true,
          () => false,
        ),
      );
      sending.current = sent;
      return sent;
    },
    [id, file],
  );

  const asking = review.ask;
  const name = (target: Target) => {
    const node = (of: string) => doc.nodes.find((n) => n.id === of)?.label ?? of;
    if ('node' in target) return `“${node(target.node)}” [${target.node}]`;
    const e = doc.edges.find((x) => x.id === target.edge);
    return e ? `“${node(e.from)}” → “${node(e.to)}” [${target.edge}]` : `[${target.edge}]`;
  };
  const ask: Asking | undefined = asking && {
    hint:
      asking.to === 'assistant'
        ? t(asking.unheard ? 'live.ask.toNoAssistant' : 'live.ask.toAssistant')
        : asking.agent
          ? t('live.ask.toAgent', { agent: asking.agent })
          : t('live.ask.toAnyAgent'),
    words: (target) => asking.words(item, item.after, anchorOfTarget(target)),
    keep: (target, text) => asking.keep(item, item.after, anchorOfTarget(target), text),
    send: (target, text) =>
      asking.send(
        item,
        item.after,
        anchorOfTarget(target),
        text,
        `${file} · ${name(target)}`.slice(0, 200),
      ),
  };

  const asked = placeAsked(review.focus, all);
  const focusKey = asked ? JSON.stringify(asked) : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the same place is the same ask
  const focus = useMemo(
    () => (asked ? targetOfAnchor(asked, [doc, was]) : undefined),
    [focusKey, doc, was],
  );

  const { showing } = review;
  const evidence = item.after.id;
  const drawnNow = useCallback(() => showing(evidence), [showing, evidence]);
  const propose = review.propose;

  if (!saved || !looks || view === undefined)
    return (
      <p className="rv-wait" role="status">
        {rv('opening')}
      </p>
    );
  return (
    <div className="rv-diagram-live">
      <FileNotes item={item} />
      <LiveDiagram
        key={evidence}
        id={`${evidence}`}
        doc={doc}
        was={was}
        changes={changes}
        lost={lost}
        mine={mine}
        notes={notes}
        saved={saved === 'unread' ? NOWHERE : saved}
        phone={review.phone}
        // An arrangement that could not be read is never written over.
        onPlace={saved === 'unread' ? undefined : onPlace}
        savedLooks={looks === 'unread' ? undefined : looks}
        onLooks={looks === 'unread' ? undefined : onLooks}
        atWork={review.atWork}
        onPropose={propose ? (p) => propose(item, item.after, p) : undefined}
        onChange={review.change}
        onWithdraw={review.withdraw}
        onNote={(target) => review.pin(item, item.after, anchorOfTarget(target))}
        ask={ask}
        focus={focus && keyOf(focus) ? focus : undefined}
        onDrawn={drawnNow}
      />
    </div>
  );
}
