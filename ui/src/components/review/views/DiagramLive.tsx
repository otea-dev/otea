// A diagram Otea reads, drawn as the live canvas inside the review: what it says comes from the
// server (the comparison with the round before, where the boxes were put) and what is done on it
// goes through the review (notes, proposals, questions, what was seen). Loaded only when a hand-in
// has a diagram to draw, so none of the canvas is in the first load.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiagramDoc } from '../../../../../src/core/diagram.ts';
import {
  type DiagramLayout,
  type DiagramView,
  fetchDiagram,
  fetchDiagramLayout,
  fetchDiagramLooks,
  fetchDiagramPictures,
  postDiagramLayout,
  postDiagramLooks,
} from '../../../api.ts';
import { useAppAround } from '../../../app/context.tsx';
import type { Asking } from '../../../diagram-live/LiveDiagram.tsx';
import LiveDiagram from '../../../diagram-live/LiveDiagram.tsx';
import { type LookChanges, type Looks, NO_LOOKS } from '../../../diagram-live/looks.ts';
import { keyOf, type Target } from '../../../diagram-live/model.ts';
import { t } from '../../../i18n/i18n.ts';
import { placeAsked, useReview } from '../context.tsx';
import { diagramNotes, targetOfAnchor } from '../diagram-notes.ts';
import { earlierKey, type ReviewItem } from '../model.ts';
import type { Anchor } from '../notes.ts';
import { rv } from '../words.ts';
import { FileNotes } from './Notes.tsx';

// Why there is no comparison: the computer was not reached, it speaks of a newer version of the
// file, or it could not read one of the two.
type NoView = 'offline' | 'newer' | 'failed';

const NOWHERE: DiagramLayout = { positions: {}, paths: {} };

// What the server says of this file and the person's arrangement of it.
function useServer(item: string, file: string, evidence: number) {
  const [view, setView] = useState<DiagramView | NoView>();
  const [saved, setSaved] = useState<DiagramLayout | 'unread'>();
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
      (layout) => !stop.signal.aborted && setSaved(layout),
      () => !stop.signal.aborted && setSaved('unread'),
    );
    return () => stop.abort();
  }, [item, file, evidence]);
  return { view, saved, looks };
}

// With the box's name, where the file has it: what a note says it is on.
const anchorOfTarget = (target: Target, doc?: DiagramDoc): Anchor => {
  if (!('node' in target)) {
    const at = doc?.view === 'sequence' ? doc.edges.findIndex((e) => e.id === target.edge) : -1;
    const says = doc?.edges[at]?.label;
    return {
      t: 'edge',
      edge: target.edge,
      ...(at < 0 ? {} : { message: at + 1, ...(says ? { says } : {}) }),
    };
  }
  const name = doc?.nodes.find((n) => n.id === target.node)?.label;
  return { t: 'node', node: target.node, ...(name ? { name } : {}) };
};

export default function DiagramLive({ item, doc }: { item: ReviewItem; doc: DiagramDoc }) {
  const review = useReview();
  const app = useAppAround();
  const project = app?.project?.id;
  const file = item.after.filename;
  const id = item.after.itemId;
  const { view, saved, looks } = useServer(id, file, item.after.id);
  const read = typeof view === 'object' ? view : undefined;
  const was = read?.was;
  const changes = read?.changes;
  // A version of the round before that cannot be compared with says so, never «no change».
  const lost =
    item.beforeFreed || item.beforeChanged
      ? rv(earlierKey(item))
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
  const { mine, notes } = useMemo(
    () => diagramNotes(all, { item, doc, was, changes, held }),
    [asSaid, doc, was, changes, item],
  );

  // What changed, in a few words, for the rail.
  useEffect(() => {
    if (!item.before) {
      review.size(item, rv(earlierKey(item)));
      return;
    }
    if (!changes) return;
    // The same count as the list, the canvas and `otea show`.
    review.size(
      item,
      changes.length ? t('live.changes', { count: changes.length }) : rv('diagram.same'),
    );
  }, [changes, item, review]);

  // One after the other, so a later choice or move is never overtaken by an earlier one.
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  // False where the write did not go through.
  const send = useCallback(<T,>(write: () => Promise<T>) => {
    const sent = sending.current.then(() => write().catch(() => false as const));
    sending.current = sent;
    return sent;
  }, []);
  const onPlace = useCallback(
    (
      moves: Parameters<typeof postDiagramLayout>[2],
      paths?: Parameters<typeof postDiagramLayout>[3],
    ) => send(() => postDiagramLayout(id, file, moves, paths)),
    [id, file, send],
  );
  const onLooks = useCallback(
    (changes: LookChanges) =>
      send(() => postDiagramLooks(id, file, changes)).then((went) => went !== false),
    [id, file, send],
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
    box: (target) => `diagram-ask:${id}:${file}:${keyOf(target)}`,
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
      {item.before && item.before.filename !== file ? (
        <p className="rv-dim">{rv('diagram.formerly', { name: item.before.filename })}</p>
      ) : null}
      <LiveDiagram
        key={evidence}
        id={`${evidence}`}
        keptAt={`${project ?? ''}.${id}.${file}`}
        doc={doc}
        was={was}
        changes={changes}
        mode={review.diagramMode?.current}
        onMode={(mode) => {
          if (review.diagramMode) review.diagramMode.current = mode;
        }}
        lost={lost}
        pictures={read?.pictures}
        wasPictures={read?.wasPictures}
        mine={mine}
        notes={notes}
        saved={saved === 'unread' ? NOWHERE.positions : saved.positions}
        savedPaths={saved === 'unread' ? NOWHERE.paths : saved.paths}
        phone={review.phone}
        // An arrangement that could not be read is never written over.
        onPlace={saved === 'unread' ? undefined : onPlace}
        // As the server judges it: a paired device moves boxes and shapes no arrow.
        mayShape={app?.session.canConfigure === true}
        savedLooks={looks === 'unread' ? undefined : looks}
        onLooks={looks === 'unread' ? undefined : onLooks}
        itemPictures={(signal) => fetchDiagramPictures(id, signal)}
        atWork={review.atWork}
        onPropose={propose ? (p) => propose(item, item.after, p) : undefined}
        onChange={review.change}
        onWithdraw={review.withdraw}
        onNote={(target) => review.pin(item, item.after, anchorOfTarget(target, doc))}
        ask={ask}
        focus={focus && keyOf(focus) ? focus : undefined}
        onDrawn={drawnNow}
      />
    </div>
  );
}
