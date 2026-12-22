// A route over the diagram: which arrow joins two of its boxes, and the shortest way between two
// that no arrow joins. Pure: it knows only ids.

type Arrow = { id: string; from: string; to: string };

// The arrow a step goes along: the one that points the way it goes, else one the other way round.
export function hop(
  edges: readonly Arrow[],
  from: string,
  to: string,
): { edge: string; back: boolean } | undefined {
  const along = edges.find((e) => e.from === from && e.to === to);
  if (along) return { edge: along.id, back: false };
  const back = edges.find((e) => e.from === to && e.to === from);
  return back ? { edge: back.id, back: true } : undefined;
}

// The boxes from `from` to `to`, both ends in: by the arrows' own way if there is one, else along
// arrows in either direction.
export function pathBetween(
  edges: readonly Arrow[],
  from: string,
  to: string,
): string[] | undefined {
  for (const bothWays of [false, true]) {
    const next = new Map<string, string[]>();
    const join = (a: string, b: string) => next.set(a, [...(next.get(a) ?? []), b]);
    for (const e of edges) {
      join(e.from, e.to);
      if (bothWays) join(e.to, e.from);
    }
    const came = new Map<string, string>([[from, from]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i] as string;
      if (at === to) {
        const path = [to];
        for (let n = to; n !== from; n = came.get(n) as string) path.unshift(came.get(n) as string);
        return path;
      }
      for (const n of next.get(at) ?? [])
        if (!came.has(n)) {
          came.set(n, at);
          queue.push(n);
        }
    }
  }
  return undefined;
}

export type Added = { ok: true; steps: string[]; between: number } | { ok: false };

// The next box of a route: joined boxes follow at once, others by the shortest way.
export function extend(edges: readonly Arrow[], steps: readonly string[], box: string): Added {
  const last = steps[steps.length - 1];
  if (last === undefined) return { ok: true, steps: [box], between: 0 };
  if (last === box) return { ok: true, steps: [...steps], between: 0 };
  if (hop(edges, last, box)) return { ok: true, steps: [...steps, box], between: 0 };
  const path = pathBetween(edges, last, box);
  if (!path) return { ok: false };
  return { ok: true, steps: [...steps, ...path.slice(1)], between: path.length - 2 };
}
