// How each box, arrow and zone is drawn. Five voices, the later one only where the earlier are
// silent:
//   1. what the person chose on that box or arrow,
//   2. «Estilo» of this one diagram (in colour, sober, all boxes alike, no icons),
//   3. what the agent's file asks,
//   4. the person's usual liking, a place to start (sober gives no colour of its own),
//   5. what the kind gives.
// A look belongs to the person as the arrangement does: it is never a proposal, a note or a change
// between rounds.

import { lookFits, lookWords, type Made } from '../../../src/core/diagram-hand.ts';
import {
  type ArrowLook,
  type BoxLook,
  type BoxShape,
  CHANGE_HUES,
  DEFAULT_STYLE,
  type Hue,
  type IconName,
  type Liking,
  type Line,
  type LookChanges,
  type Looks,
  PLAIN_STYLE,
  type Style,
} from '../../../src/core/diagram-look.ts';
import type { EdgeStyle } from './format.ts';
import { kindOf } from './kinds.ts';
import { type Outline, SHAPE_OUTLINES } from './shapes.ts';

export type { ArrowLook, BoxLook, Liking, LookChanges, Looks, Style };
export { DEFAULT_STYLE, PLAIN_STYLE };
export const NO_LOOKS: Looks = { boxes: {}, arrows: {} };

// What has to be told to the server to go from one set of looks to another: each box and arrow
// whose choice differs, `null` for the ones that lost theirs.
export function lookChanges(from: Looks, to: Looks): LookChanges {
  const byId = <T extends object>(
    was: Record<string, T>,
    is: Record<string, T>,
  ): Record<string, T | null> =>
    Object.fromEntries(
      [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap((id) => {
        const before = Object.hasOwn(was, id) ? was[id] : undefined;
        const after = Object.hasOwn(is, id) ? is[id] : undefined;
        return sameValues(before, after) ? [] : [[id, after ?? null]];
      }),
    );
  const boxes = byId(from.boxes, to.boxes);
  const arrows = byId(from.arrows, to.arrows);
  return {
    ...(Object.keys(boxes).length ? { boxes } : {}),
    ...(Object.keys(arrows).length ? { arrows } : {}),
    ...(sameValues(from.style, to.style) ? {} : { style: to.style ?? null }),
  };
}

function sameValues(a: object | undefined, b: object | undefined): boolean {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(
    (k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k],
  );
}

export const sameStyle = (a: Style, b: Style) =>
  a.colour === b.colour && a.kinds === b.kinds && a.icons === b.icons;

export const hasLooks = (l: Looks) =>
  !!l.style || Object.keys(l.boxes).length > 0 || Object.keys(l.arrows).length > 0;

export type Dressed = {
  // None: the kind's own silhouette.
  shape?: BoxShape | undefined;
  hue?: Hue | undefined;
  icon?: IconName | undefined;
};

type Box = {
  kind?: string | undefined;
  shape?: BoxShape | undefined;
  color?: Hue | undefined;
  icon?: IconName | undefined;
};

// Comparing is one fact, said by whoever draws: there is a previous version beside this one. It is
// never worked out from the marks, which a colour alone does not make.
// There green and red mean added and removed, so a chosen one is not drawn.
export const hueIn = (hue: Hue | undefined, comparing: boolean): Hue | undefined =>
  hue && comparing && CHANGE_HUES.includes(hue) ? undefined : hue;

export function dressBox(
  node: Box,
  mine: BoxLook | undefined,
  style: Style | undefined,
  liking: Liking = 'agent',
  comparing = false,
): Dressed {
  const kind = kindOf(node.kind);
  const shape = mine?.shape ?? (style?.kinds === false ? 'rounded' : node.shape);
  const asked = style
    ? style.colour
      ? (node.color ?? kind.hue)
      : undefined
    : (node.color ?? (liking === 'sober' ? undefined : kind.hue));
  const color = mine?.color ?? asked;
  // The plain box's own icon tells nothing and reads as a checkbox: drawn only when asked for.
  const own = kind.icon === 'box' ? 'none' : kind.icon;
  const icon = mine?.icon ?? (style?.icons === false ? 'none' : (node.icon ?? own));
  return {
    shape,
    hue: hueIn(color === 'none' ? undefined : color, comparing),
    icon: icon === 'none' ? undefined : icon,
  };
}

// What a box is drawn with: the shape chosen for it, else its kind's.
export function outlineOf(kind: string | undefined, shape: BoxShape | undefined): Outline {
  return shape ? SHAPE_OUTLINES[shape] : kindOf(kind);
}

export const LINE_OF: Record<EdgeStyle, Line> = {
  sync: 'solid',
  async: 'dashed',
  secret: 'dotted',
};

export type DressedArrow = { hue?: Hue | undefined; line: Line; thick: boolean };

export function dressArrow(
  edge: { style?: EdgeStyle | undefined; color?: Hue | undefined; line?: Line | undefined },
  mine: ArrowLook | undefined,
  style: Style | undefined,
  comparing = false,
): DressedArrow {
  const color = mine?.color ?? (style?.colour === false ? undefined : edge.color);
  return {
    hue: hueIn(color === 'none' ? undefined : color, comparing),
    line: mine?.line ?? edge.line ?? LINE_OF[edge.style ?? 'sync'],
    thick: mine?.width === 'thick',
  };
}

// Read as a key of its own: a box may be called anything, `__proto__` too.
export const lookOn = <T>(of: Readonly<Record<string, T>>, id: string): T | undefined =>
  Object.hasOwn(of, id) ? of[id] : undefined;

// The drawing with the picture the person chose on each box in place of the file's, or with none.
export function wearingPictures<V extends { nodes: { id: string; picture?: number | string }[] }>(
  view: V,
  boxes: Readonly<Record<string, BoxLook>>,
): V {
  if (!Object.values(boxes).some((look) => look.picture !== undefined)) return view;
  return {
    ...view,
    nodes: view.nodes.map((node) => {
      const picture = lookOn(boxes, node.id)?.picture;
      if (picture === undefined) return node;
      const { picture: _, ...bare } = node;
      return picture === 'none' ? bare : { ...bare, picture };
    }),
  };
}

// A diagram given «sober» wears no zone colour, in the bands a form draws (a timeline, a
// comparison) as in the zones of a flow; beside a previous version, no green or red one.
export function quietZones<V extends { zones: { color?: Hue | undefined }[] }>(
  view: V,
  style: Style | undefined,
  comparing: boolean,
): V {
  const hue = (color: Hue | undefined) =>
    style?.colour === false ? undefined : hueIn(color, comparing);
  return {
    ...view,
    zones: view.zones.map(({ color, ...zone }) => {
      const kept = hue(color);
      return kept ? { ...zone, color: kept } : zone;
    }),
  };
}

// The arrow looks that are those of the arrows the file has at their ids: one kept for another
// arrow is left out, neither drawn nor built on.
export const fittingLooks = (
  of: Readonly<Record<string, ArrowLook>>,
  arrows: ReadonlyMap<string, Made>,
): Record<string, ArrowLook> =>
  Object.fromEntries(
    Object.entries(of).filter(([id, look]) => {
      const arrow = arrows.get(id);
      return !arrow || lookFits(id, look, arrow);
    }),
  );

// The arrows just given a look, with the words of each kept beside it.
export function withWords(
  of: Record<string, ArrowLook>,
  ids: readonly string[],
  arrows: ReadonlyMap<string, Made>,
): Record<string, ArrowLook> {
  const stamped = ids.flatMap((id): [string, ArrowLook][] => {
    const look = lookOn(of, id);
    const arrow = arrows.get(id);
    return look && arrow ? [[id, { ...look, ...lookWords(id, arrow) }]] : [];
  });
  return Object.fromEntries([...Object.entries(of), ...stamped]);
}

// The same change on several at once. A value of `undefined` takes that choice away, so the box
// goes back to what the file or its kind say.
export function withLook<T extends BoxLook | ArrowLook>(
  of: Record<string, T>,
  ids: readonly string[],
  change: { [K in keyof T]?: T[K] | undefined },
): Record<string, T> {
  const next = { ...of };
  for (const id of ids) {
    const look = { ...lookOn(next, id), ...change } as Record<string, unknown>;
    for (const key of Object.keys(look)) if (look[key] === undefined) delete look[key];
    // The words an arrow's look was chosen for are no choice of their own.
    if (Object.keys(look).some((key) => key !== 'words' && key !== 'among'))
      Object.defineProperty(next, id, {
        value: look as T,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    else delete next[id];
  }
  return next;
}
