// A diagram Otea reads, drawn as the live canvas inside the review: what it says comes from the
// server (the comparison with the round before, where the boxes were put) and what is done on it
// goes through the review (notes, proposals, questions, what was seen). Loaded only when a hand-in
// has a diagram to draw, so none of the canvas is in the first load.

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DiagramDoc } from '../../../../../src/core/diagram.ts';
import {
  type DiagramPositions,
  type DiagramView,
  fetchDiagram,
  fetchDiagramLayout,
  postDiagramLayout,
} from '../../../api.ts';
import type { Asking, Mine, Said } from '../../../diagram-live/LiveDiagram.tsx';
import LiveDiagram from '../../../diagram-live/LiveDiagram.tsx';
import { keyOf, type Target, targetOfProposal } from '../../../diagram-live/model.ts';
import { t } from '../../../i18n/i18n.ts';
import { placeAsked, useReview } from '../context.tsx';
import { proposalSay } from '../diagram-say.ts';
import type { ReviewItem } from '../model.ts';
import { type Anchor, anchorWord } from '../notes.ts';
import { rv } from '../words.ts';
import { FileNotes } from './Notes.tsx';

// What the server says of this file and the person's arrangement of it.
function useServer(item: string, file: string, evidence: number) {
  const [view, setView] = useState<DiagramView | 'failed'>();
  const [saved, setSaved] = useState<DiagramPositions>();
  useEffect(() => {
    const stop = new AbortController();
    setView(undefined);
    setSaved(undefined);
    fetchDiagram(item, file, stop.signal).then(
      (read) => !stop.signal.aborted && setView(read.evidence === evidence ? read : 'failed'),
      () => !stop.signal.aborted && setView('failed'),
    );
    fetchDiagramLayout(item, file, stop.signal).then(
      (positions) => !stop.signal.aborted && setSaved(positions ?? {}),
      () => !stop.signal.aborted && setSaved({}),
    );
    return () => stop.abort();
  }, [item, file, evidence]);
  return { view, saved };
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
  const { view, saved } = useServer(id, file, item.after.id);
  const read = view === 'failed' ? undefined : view;
  const was = read?.was;
  const changes = read?.changes;
  // A version of the round before that cannot be compared with says so, never «no change».
  const lost = item.beforeFreed
    ? rv('earlier.freed')
    : item.before && (view === 'failed' || read?.uncompared)
      ? rv('diagram.beforeUnreadable')
      : undefined;

  const all = review.notesOf(item);
  const mine: Mine[] = [];
  const notes: Said[] = [];
  all.forEach((n, i) => {
    const earlier = n.evidence !== item.after.id;
    if (n.anchor.t === 'proposal' && !earlier) {
      mine.push({ note: n.id, proposal: n.anchor.proposal, sent: !n.pending });
      return;
    }
    const target = targetOfAnchor(n.anchor, [doc, was]);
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
      text: n.text || (n.anchor.t === 'proposal' ? proposalSay(n.anchor.proposal) : ''),
      target,
      where: target ? undefined : anchorWord(n.anchor),
      pending: n.pending,
      ...(earlier
        ? {
            earlier: n.round ?? item.priorRound ?? item.round - 1,
            // Elsewhere on the diagram than a box or an arrow, its place is the whole of it.
            stale: target ? !there || !!touched : item.change === 'changed',
          }
        : {}),
    });
  });

  // What changed, in a few words, for the rail.
  useEffect(() => {
    if (!item.before) {
      review.size(item, rv(item.beforeFreed ? 'earlier.freed' : 'state.new'));
      return;
    }
    if (!changes) return;
    const of = (what: 'box' | 'connection') =>
      changes.filter((c) => c.change !== 'retitled' && c.what === what);
    const boxes = of('box');
    const joins = of('connection');
    const only = (change: 'added' | 'removed') => boxes.every((c) => c.change === change);
    review.size(
      item,
      boxes.length
        ? rv(
            only('added')
              ? 'diagram.newPieces'
              : only('removed')
                ? 'diagram.gonePieces'
                : 'diagram.pieces',
            { count: boxes.length },
          )
        : joins.length
          ? rv('diagram.links', { count: joins.length })
          : changes.length
            ? t('live.changes', { count: changes.length })
            : rv('diagram.same'),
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
        ? t('live.ask.toAssistant')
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

  if (!saved || view === undefined)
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
        saved={saved}
        phone={review.phone}
        onPlace={onPlace}
        onPropose={propose ? (p) => propose(item, item.after, p) : undefined}
        onWithdraw={review.withdraw}
        onNote={(target) => review.pin(item, item.after, anchorOfTarget(target))}
        ask={ask}
        focus={focus && keyOf(focus) ? focus : undefined}
        onDrawn={drawnNow}
      />
    </div>
  );
}
