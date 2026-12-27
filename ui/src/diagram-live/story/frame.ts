// What one step of a story shows: a pure reading of the file and the step's number, so going back
// gives exactly the same picture. Nothing here knows where anything stands on screen.

import type { StoryStep } from '../../../../src/core/diagram-forms.ts';

export type StoryEdge = { id: string; from: string; to: string };

// What happens in a step, in order. `travel`: the datum rides these arrows as one run. `change`:
// it turns into something else at a box (`via`: the arrow that brought it there, or takes it away).
// `here`: it has no arrow, and stands at a box.
export type Beat =
  | { t: 'travel'; edges: string[]; from: string; to: string; name: string }
  | { t: 'change'; box: string; before?: string; after: string; via?: Via }
  | { t: 'here'; box: string; name: string };

export type Via = { edge: string; end: 'from' | 'to' };

export type StoryFrame = {
  step: number;
  count: number;
  say: string;
  // Everything the step names, and the ends of its arrows.
  nodes: string[];
  edges: string[];
  // What the datum is called, before and after, when the step has one.
  datum?: { before?: string; after: string; moves: boolean };
  beats: Beat[];
};

// Which leg the datum changes at, and on which side of it.
type Turn = { box: string; at: number; before: boolean };

function turnOf(nodes: readonly string[], legs: readonly StoryEdge[]): Turn | undefined {
  if (!legs.length)
    return nodes[0] === undefined ? undefined : { box: nodes[0], at: -1, before: true };
  const into = nodes.find((n) => legs.some((l) => l.to === n));
  if (into !== undefined)
    return { box: into, at: legs.findLastIndex((l) => l.to === into), before: false };
  const out = nodes.find((n) => legs.some((l) => l.from === n));
  if (out !== undefined)
    return { box: out, at: legs.findIndex((l) => l.from === out), before: true };
  const last = legs.length - 1;
  return { box: (legs[last] as StoryEdge).to, at: last, before: false };
}

// The beats of one step, over what each box held after the steps before it (which it updates).
function beatsOf(
  step: StoryStep,
  legs: readonly StoryEdge[],
  held: Map<string, string>,
): { beats: Beat[]; datum?: StoryFrame['datum'] } {
  const { carries, becomes } = step;
  if (carries === undefined && becomes === undefined) return { beats: [] };
  const nodes = step.nodes ?? [];
  const turn = becomes === undefined ? undefined : turnOf(nodes, legs);
  const source = legs[0] ? held.get(legs[0].from) : undefined;
  // What it was: what the step says it carries, else what an earlier step left where it changes.
  const was = carries ?? (turn ? held.get(turn.box) : undefined) ?? source;
  const changes = becomes !== undefined && becomes !== was;
  const beats: Beat[] = [];
  const travel = (leg: StoryEdge, name: string | undefined) => {
    if (name === undefined) return;
    const last = beats.at(-1);
    if (last?.t === 'travel' && last.name === name && last.to === leg.from) {
      last.edges.push(leg.id);
      last.to = leg.to;
    } else beats.push({ t: 'travel', edges: [leg.id], from: leg.from, to: leg.to, name });
    held.delete(leg.from);
    held.set(leg.to, name);
  };
  const change = (box: string, via: Via | undefined) => {
    beats.push({
      t: 'change',
      box,
      ...(was === undefined ? {} : { before: was }),
      after: becomes as string,
      ...(via ? { via } : {}),
    });
    held.set(box, becomes as string);
  };

  if (!legs.length) {
    const box = turn?.box ?? nodes[0];
    if (box !== undefined) {
      if (changes) change(box, undefined);
      else {
        const name = becomes ?? (carries as string);
        beats.push({ t: 'here', box, name });
        held.set(box, name);
      }
    }
  } else {
    let name = was;
    legs.forEach((leg, i) => {
      if (changes && turn?.before && turn.at === i) {
        change(turn.box, { edge: leg.id, end: 'from' });
        name = becomes;
      }
      travel(leg, changes && turn && !turn.before && i > turn.at ? becomes : name);
      if (changes && turn && !turn.before && turn.at === i) {
        change(turn.box, { edge: leg.id, end: 'to' });
        name = becomes;
      }
    });
  }

  const after = becomes ?? (carries as string);
  return {
    beats,
    datum: {
      ...(changes && was !== undefined ? { before: was } : {}),
      after,
      moves: beats.some((b) => b.t === 'travel'),
    },
  };
}

export function storyFrame(
  story: readonly StoryStep[],
  drawing: readonly StoryEdge[],
  step: number,
): StoryFrame {
  const at = Math.max(0, Math.min(step, story.length - 1));
  const byId = new Map(drawing.map((e) => [e.id, e]));
  const held = new Map<string, string>();
  let frame: StoryFrame = {
    step: at,
    count: story.length,
    say: '',
    nodes: [],
    edges: [],
    beats: [],
  };
  for (let n = 0; n <= at && story[n]; n++) {
    const each = story[n] as StoryStep;
    const legs = (each.edges ?? []).flatMap((id) => byId.get(id) ?? []);
    const { beats, datum } = beatsOf(each, legs, held);
    if (n !== at) continue;
    const nodes = new Set(each.nodes ?? []);
    for (const leg of legs) nodes.add(leg.from).add(leg.to);
    frame = {
      ...frame,
      say: each.say,
      nodes: [...nodes],
      edges: legs.map((l) => l.id),
      beats,
      ...(datum ? { datum } : {}),
    };
  }
  return frame;
}
