import { compareDiagrams, type DiagramChange, type DiagramDoc } from './diagram.ts';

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

const labelOf = (doc: DiagramDoc, id: string) =>
  doc.nodes.find((node) => node.id === id)?.label ?? id;

// The boxes a box has arrows with, by their words, and which way each goes.
const around = (doc: DiagramDoc, id: string): string =>
  JSON.stringify(
    doc.edges
      .flatMap(({ from, to }) => [
        ...(from === id ? [`> ${labelOf(doc, to)}`] : []),
        ...(to === id ? [`< ${labelOf(doc, from)}`] : []),
      ])
      .sort(),
  );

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
  return {
    ...doc,
    nodes: doc.nodes.map((node) => ({ ...node, id: next(node.id) })),
    edges: doc.edges.map((edge) => {
      const named = `${edge.from}->${edge.to}`;
      const rest =
        doc.from === 'mermaid' && edge.id.startsWith(named)
          ? edge.id.slice(named.length)
          : undefined;
      const from = next(edge.from);
      const to = next(edge.to);
      const id = rest !== undefined && /^(#\d+)?$/.test(rest) ? `${from}->${to}${rest}` : edge.id;
      return { ...edge, id, from, to };
    }),
  };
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
  const sure = (then: Box, now: Box) =>
    !has.has(then.id) &&
    !had.has(now.id) &&
    then.kind === now.kind &&
    within(before, then.zone) === within(after, now.zone) &&
    around(before, then.id) === around(after, now.id);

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
    around(before, then.id) === around(after, now.id) &&
    within(before, then.zone) === within(after, now.zone);
  for (const same of [
    (then: Box, now: Box) => then.label === now.label && place(then, now),
    (then: Box, now: Box) => around(before, then.id) !== '[]' && place(then, now),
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
