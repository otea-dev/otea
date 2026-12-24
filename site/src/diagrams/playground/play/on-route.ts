// A route laid over a picture: the arrows it goes along, each as it is travelled, and the plan the
// timeline plays.

import { rounded } from '../../../../../ui/src/diagram-live/route.ts';
import type { Picture } from '../app/view.ts';
import type { Route } from '../format/diagram.ts';
import { type Trail, trailOf } from './path.ts';
import { hop } from './route.ts';
import type { Plan } from './timeline.ts';

export type LegPath = { edge: string; d: string; trail: Trail } | undefined;

export type OnRoute = {
  route: Route;
  legs: LegPath[];
  boxes: Set<string>;
  edges: Set<string>;
};

export function onRoute(picture: Picture, route: Route): OnRoute {
  const legs = route.steps.slice(1).map((step, i): LegPath => {
    const from = route.steps[i]?.box as string;
    const way = hop(picture.drawn.edges, from, step.box);
    const line = way && picture.routes.get(way.edge);
    if (!way || !line) return undefined;
    const d = rounded(way.back ? [...line.points].reverse() : line.points);
    return { edge: way.edge, d, trail: trailOf(d) };
  });
  return {
    route,
    legs,
    boxes: new Set(route.steps.map((s) => s.box)),
    edges: new Set(legs.flatMap((l) => (l ? [l.edge] : []))),
  };
}

export const planOf = (on: OnRoute, speed: number, reduced: boolean): Plan => ({
  steps: on.route.steps.map((s) => ({ words: s.text ?? '' })),
  legs: on.legs.map((l) => ({ length: l?.trail.length })),
  mode: on.route.mode,
  reduced,
  speed,
});
