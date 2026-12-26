// The review's notes as one version of a diagram draws them: what the person proposes on it, and
// their other notes with the box or arrow each is on.

import type { DiagramChange, DiagramDoc } from '../../../../src/core/diagram.ts';
import type { Mine, Said } from '../../diagram-live/LiveDiagram.tsx';
import { type Target, targetOfProposal } from '../../diagram-live/model.ts';
import { addedNow } from './diagram-say.ts';
import type { ReviewItem } from './model.ts';
import { type Anchor, anchorWord, type ReviewNote } from './notes.ts';

// The box or arrow a note is on. One pinned on the still drawing names a box by its label.
export function targetOfAnchor(
  anchor: Anchor,
  docs: readonly (DiagramDoc | undefined)[],
): Target | undefined {
  if (anchor.t === 'edge') return { edge: anchor.edge };
  if (anchor.t === 'proposal') return targetOfProposal(anchor.proposal);
  if (anchor.t !== 'node') return undefined;
  const boxes = docs.flatMap((d) => d?.nodes ?? []);
  // An older note on a Mermaid box names its title and subtitle run together.
  const together = (text: string) => text.replace(/[\s·]+/g, '');
  const found =
    boxes.find((n) => n.id === anchor.node) ??
    boxes.find((n) => n.label === anchor.node) ??
    boxes.find((n) => together(n.label + (n.description ?? '')) === together(anchor.node));
  return { node: found?.id ?? anchor.node };
}

export function diagramNotes(
  all: readonly ReviewNote[],
  {
    item,
    doc,
    was,
    changes,
    held,
  }: {
    item: ReviewItem;
    doc: DiagramDoc;
    was: DiagramDoc | undefined;
    changes: readonly DiagramChange[] | undefined;
    // Which of them cannot be taken back from here.
    held: readonly boolean[];
  },
): { mine: Mine[]; notes: Said[] } {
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
    const target = added === undefined ? targetOfAnchor(n.anchor, [doc, was]) : added || undefined;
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
}
