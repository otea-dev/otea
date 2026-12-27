import { compareDiagrams, type DiagramChange, type DiagramDoc, pairedEdges } from './diagram.ts';

// What a new version of a diagram did to the ids of the one before. What the person did to a box
// (its place, its looks) is kept by its id, so a box that only got another id is followed where
// nothing else could be meant, and every other change of id is said.

export type IdChange = { from: string; to: string; name: string; now: string };

export type SinceFacts = {
  // The boxes of the version before, and how many of them still answer to an id that is theirs
  // (their own, or the one they are followed to).
  of: number;
  kept: number;
  // Only the id differs: the same words, kind, zone and arrows, and no other box has those words.
  followed: IdChange[];
  // The same words, or the same place among the arrows, under another id: not sure enough to follow.
  changedIds: IdChange[];
  // What changed, with the followed boxes read as the same ones.
  changes: DiagramChange[];
  // The version before with the followed boxes under their new ids.
  was: DiagramDoc;
};

type Box = DiagramDoc['nodes'][number];

// The boxes each box has arrows with, by their words, and which way each goes. Read once for the
// whole diagram: every box is weighed against every other, and the arrows are many.
function around(doc: DiagramDoc): (id: string) => string {
  const words = new Map(doc.nodes.map(({ id, label }) => [id, label]));
  const arrows = new Map<string, string[]>();
  const add = (id: string, arrow: string) => {
    const list = arrows.get(id);
    if (list) list.push(arrow);
    else arrows.set(id, [arrow]);
  };
  for (const { from, to } of doc.edges) {
    add(from, `> ${words.get(to) ?? to}`);
    add(to, `< ${words.get(from) ?? from}`);
  }
  const said = new Map([...arrows].map(([id, list]) => [id, JSON.stringify(list.sort())]));
  return (id) => said.get(id) ?? '[]';
}

// The zones a box stands in, by their words, innermost first.
function within(doc: DiagramDoc, zone: string | undefined): string {
  const names: string[] = [];
  for (let at = zone; at !== undefined && names.length <= doc.zones.length; ) {
    const found = doc.zones.find(({ id }) => id === at);
    names.push(found?.label ?? at);
    at = found?.parent;
  }
  return JSON.stringify(names);
}

// The boxes whose words no other box of the diagram has.
function byWords(doc: DiagramDoc): Map<string, Box> {
  const count = new Map<string, number>();
  for (const { label } of doc.nodes) count.set(label, (count.get(label) ?? 0) + 1);
  return new Map(
    doc.nodes.filter(({ label }) => count.get(label) === 1).map((node) => [node.label, node]),
  );
}

// The pairs where each side has one candidate and no other.
function oneToOne(
  gone: readonly Box[],
  come: readonly Box[],
  same: (then: Box, now: Box) => boolean,
): [Box, Box][] {
  return gone.flatMap((then): [Box, Box][] => {
    const found = come.filter((now) => same(then, now));
    const [now] = found;
    if (!now || found.length !== 1) return [];
    return gone.filter((other) => same(other, now)).length === 1 ? [[then, now]] : [];
  });
}

// The diagram with its boxes under other ids. A Mermaid arrow is named after its ends, so it is named
// again with them; an arrow of Otea's format keeps the id its file gives it.
function withBoxIds(doc: DiagramDoc, ids: ReadonlyMap<string, string>): DiagramDoc {
  const next = (id: string) => ids.get(id) ?? id;
  const renamed = new Map<string, string>();
  const edges = doc.edges.map((edge) => {
    const named = `${edge.from}->${edge.to}`;
    const rest =
      doc.from === 'mermaid' && edge.id.startsWith(named) ? edge.id.slice(named.length) : undefined;
    const from = next(edge.from);
    const to = next(edge.to);
    const id = rest !== undefined && /^(#\d+)?$/.test(rest) ? `${from}->${to}${rest}` : edge.id;
    renamed.set(edge.id, id);
    return { ...edge, id, from, to };
  });
  // Frames, notes and the story name boxes and arrows by their ids.
  const arrow = (id: string) => renamed.get(id) ?? id;
  const { frames, notes, story } = doc;
  return {
    ...doc,
    nodes: doc.nodes.map((node) => ({ ...node, id: next(node.id) })),
    edges,
    ...(frames && {
      frames: frames.map((frame) => ({
        ...frame,
        from: arrow(frame.from),
        to: arrow(frame.to),
        ...(frame.branches && {
          branches: frame.branches.map((each) => ({ ...each, from: arrow(each.from) })),
        }),
      })),
    }),
    ...(notes && {
      notes: notes.map((note) => ({
        ...note,
        over: note.over.map(next),
        ...(note.after === undefined ? {} : { after: arrow(note.after) }),
      })),
    }),
    ...(story && {
      story: story.map((step) => ({
        ...step,
        ...(step.nodes && { nodes: step.nodes.map(next) }),
        ...(step.edges && { edges: step.edges.map(arrow) }),
      })),
    }),
  };
}

type Arrow = DiagramDoc['edges'][number];

// The arrow of the new version that each earlier one still is, for what the person did to it (`was`
// with the followed boxes under their new ids). An id of its own names it. Where ids only count the
// arrows (a Mermaid file), it is one between the same two boxes with the same words: the only one
// with them in both versions, or else, their order telling them apart, while as many go from the one
// box to the other and as many of those have the words.
export function sameArrows(was: DiagramDoc, now: DiagramDoc): Map<Arrow, Arrow> {
  if (was.from !== 'mermaid' && now.from !== 'mermaid') return pairedEdges(was, now);
  const between = (a: Arrow, b: Arrow) => a.from === b.from && a.to === b.to;
  const alike = (a: Arrow, b: Arrow) => between(a, b) && a.label === b.label;
  const taken = new Set<Arrow>();
  const found = new Map<Arrow, Arrow>();
  // With the same line first.
  for (const lined of [true, false])
    for (const then of was.edges) {
      if (found.has(then)) continue;
      const is = now.edges.find(
        (e) => !taken.has(e) && alike(then, e) && (!lined || then.style === e.style),
      );
      if (!is) continue;
      found.set(then, is);
      taken.add(is);
    }
  const count = (doc: DiagramDoc, of: Arrow, same: typeof alike) =>
    doc.edges.filter((e) => same(of, e)).length;
  for (const [then, is] of found) {
    const [had, has] = [count(was, then, alike), count(now, is, alike)];
    const sole = had === 1 && has === 1;
    if (!sole && !(had === has && count(was, then, between) === count(now, is, between)))
      found.delete(then);
  }
  return found;
}

export function sinceFacts(before: DiagramDoc, after: DiagramDoc): SinceFacts {
  const had = new Set(before.nodes.map(({ id }) => id));
  const has = new Set(after.nodes.map(({ id }) => id));
  const followed: IdChange[] = [];
  const changedIds: IdChange[] = [];
  const said = (then: Box, now: Box): IdChange => ({
    from: then.id,
    to: now.id,
    name: then.label,
    now: now.label,
  });
  const [linked, links] = [around(before), around(after)];
  const sure = (then: Box, now: Box) =>
    !has.has(then.id) &&
    !had.has(now.id) &&
    then.kind === now.kind &&
    within(before, then.zone) === within(after, now.zone) &&
    linked(then.id) === links(now.id);

  // The same words, and no other box has them, under another id.
  const is = byWords(after);
  for (const then of byWords(before).values()) {
    const now = is.get(then.label);
    if (!now || now.id === then.id) continue;
    (sure(then, now) ? followed : changedIds).push(said(then, now));
  }
  // An id that left and one that came: the same words among several, or the same arrows.
  const paired = [...followed, ...changedIds];
  const gone = () =>
    before.nodes.filter(({ id }) => !has.has(id) && !paired.some(({ from }) => from === id));
  const come = () =>
    after.nodes.filter(({ id }) => !had.has(id) && !paired.some(({ to }) => to === id));
  const place = (then: Box, now: Box) =>
    linked(then.id) === links(now.id) && within(before, then.zone) === within(after, now.zone);
  for (const same of [
    (then: Box, now: Box) => then.label === now.label && place(then, now),
    (then: Box, now: Box) => linked(then.id) !== '[]' && place(then, now),
  ])
    for (const [then, now] of oneToOne(gone(), come(), same)) {
      changedIds.push(said(then, now));
      paired.push(said(then, now));
    }

  const was = withBoxIds(before, new Map(followed.map(({ from, to }) => [from, to])));
  const lost = new Set(changedIds.map(({ from }) => from));
  return {
    of: before.nodes.length,
    kept: followed.length + before.nodes.filter(({ id }) => has.has(id) && !lost.has(id)).length,
    followed,
    changedIds,
    changes: compareDiagrams(was, after),
    was,
  };
}
