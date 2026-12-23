// What of a card is on the screen. A card's files are seen when at least half of the card, or half
// the screen, is in sight and its content is drawn, and never what has not been on screen: a tall
// card or a PDF of several pages is seen once all of its content has passed through the view. A part
// counts once it stood there at two looks, and not while the actions stuck to the foot lie over it.

export type Box = { top: number; bottom: number };
type Span = readonly [number, number];

export type Trace = {
  // What was drawn: another content starts again.
  sig: string;
  last: Span | null;
  wasEnough: boolean;
  spans: readonly Span[];
};

// Rounding, and a border or two.
const SLACK = 8;

// The part of the content in view, in its own pixels; null when none of it is. A box with no height
// was not laid out (there is nothing to measure): it is in view.
function partInView(body: Box, view: Box, under: number): Span | null {
  const height = body.bottom - body.top;
  if (height <= 0 || view.bottom <= view.top) return [0, Math.max(0, height)];
  const from = Math.max(body.top, view.top) - body.top;
  const to = Math.min(body.bottom, view.bottom, under) - body.top;
  return to > from ? [from, to] : null;
}

function enough(card: Box, view: Box): boolean {
  const height = card.bottom - card.top;
  const screen = view.bottom - view.top;
  if (height <= 0 || screen <= 0) return true;
  const shown = Math.min(card.bottom, view.bottom) - Math.max(card.top, view.top);
  return shown >= Math.min(height, screen) / 2 - 1;
}

// A card's content is what is being read: half the screen of it is in sight, or all of it.
export function reading(body: Box, view: Box): boolean {
  const height = body.bottom - body.top;
  const screen = view.bottom - view.top;
  const shown = Math.min(body.bottom, view.bottom) - Math.max(body.top, view.top);
  return shown >= Math.min(height, screen / 2) - SLACK;
}

function join(spans: readonly Span[], [from, to]: Span): Span[] {
  const apart = spans.filter(([a, b]) => b < from - SLACK || a > to + SLACK);
  const met = spans.filter((s) => !apart.includes(s));
  const next: Span = [
    Math.min(from, ...met.map((s) => s[0])),
    Math.max(to, ...met.map((s) => s[1])),
  ];
  return [...apart, next];
}

// One look at a card: what has been on screen so far, and whether it now counts as seen.
export function look(
  was: Trace | undefined,
  sig: string,
  card: Box,
  body: Box,
  view: Box,
  // The top of what lies over the foot of the view.
  under = Number.POSITIVE_INFINITY,
): { trace: Trace; seen: boolean } {
  const kept = was?.sig === sig ? was : undefined;
  const now = partInView(body, view, under);
  const isEnough = enough(card, view);
  const height = Math.max(0, body.bottom - body.top);
  let spans = kept?.spans ?? [];
  const last = kept?.last;
  if (last && now) {
    const from = Math.max(last[0], now[0]);
    const to = Math.min(last[1], now[1]);
    if (to >= from) spans = join(spans, [from, to]);
  }
  const whole =
    !!kept && (height <= SLACK || spans.some(([a, b]) => a <= SLACK && b >= height - SLACK));
  return {
    trace: { sig, last: now, wasEnough: isEnough, spans },
    seen: isEnough && !!kept?.wasEnough && whole,
  };
}
