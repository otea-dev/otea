// What a route looks like at each moment: one thing moves at a time. The page plays it and the GIF
// and the video are drawn from it, so they show the same. Pure. The first moment and the last are the
// same quiet one, so a loop joins with no jump.

export type Leg = {
  // How long the arrow is, in the drawing's units; none when no arrow joins the two.
  length: number | undefined;
};

export type Plan = {
  steps: { words: string }[];
  legs: Leg[];
  mode: 'icon' | 'pulse';
  reduced: boolean;
  speed: number;
};

export type Frame = {
  // The step the eye is on: the box last arrived at.
  step: number;
  // How lit each step's box is, 0 to 1.
  lit: number[];
  // How much of each arrow is lit.
  trail: number[];
  // The lit way grows along the arrow (else it comes whole, as `trail` says how seen).
  draws: boolean;
  // The traveller: which arrow it is on and how far along it (0 its start, 1 its end), how large,
  // and how seen. It is always on an arrow: it rests at the end it came in by and, before it leaves,
  // closes there and opens where it goes out.
  icon?: { leg: number; p: number; size: number; seen: number } | undefined;
  // The ring that opens around a box in the quiet way, 0 to 1.
  pulse?: { step: number; p: number } | undefined;
  // The words of the step, and how seen.
  words: string;
  wordsSeen: number;
};

const INTRO = 0.55;
const OUTRO = 0.7;
const REST = 0.45;
const ARRIVE = 0.28;
const DOOR = 0.2;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (p: number) => p * p * (3 - 2 * p);

export const dwellOf = (words: string): number =>
  words ? Math.min(3.6, 1.15 + words.length * 0.045) : 0.85;

export const travelOf = (length: number | undefined): number =>
  length === undefined ? 0.6 : Math.max(0.75, Math.min(2.1, length / 340));

export type Timing = {
  // When each box is arrived at, and when the way to the next one starts.
  arrive: number[];
  leave: number[];
  end: number;
  total: number;
};

export function timingOf(plan: Plan): Timing {
  const arrive: number[] = [];
  const leave: number[] = [];
  let t = INTRO;
  for (const [i, step] of plan.steps.entries()) {
    arrive.push(t);
    t += dwellOf(step.words);
    leave.push(t);
    const leg = plan.legs[i];
    if (i < plan.steps.length - 1 && leg)
      t += plan.reduced ? 0.25 : plan.mode === 'pulse' ? 0.55 : travelOf(leg.length);
  }
  const end = t + 0.35;
  const total = end + OUTRO + REST;
  // Speed stretches or squeezes all of it alike.
  const by = (v: number) => v / plan.speed;
  return { arrive: arrive.map(by), leave: leave.map(by), end: by(end), total: by(total) };
}

export function frameAt(plan: Plan, time: number, timing = timingOf(plan)): Frame {
  const n = plan.steps.length;
  const s = plan.speed;
  const t = Math.max(0, Math.min(time, timing.total));
  // Everything fades back together at the end.
  const fade = 1 - smooth(clamp(((t - timing.end) * s) / OUTRO));
  const lit = plan.steps.map((_, i) => {
    const since = (t - (timing.arrive[i] as number)) * s;
    return since < 0 ? 0 : smooth(clamp(since / ARRIVE)) * fade;
  });
  let step = 0;
  for (let i = 0; i < n; i++) if (t >= (timing.arrive[i] as number)) step = i;
  const moving = !plan.reduced && plan.mode === 'icon';
  let travel: { leg: number; p: number } | undefined;
  const trail = plan.legs.map((leg, i) => {
    const from = timing.leave[i] as number;
    const to = timing.arrive[i + 1] as number;
    if (t < from) return 0;
    if (t >= to) return fade;
    const p = clamp((t - from) / (to - from));
    if (moving && leg.length !== undefined) {
      travel = { leg: i, p: smooth(p) };
      return travel.p;
    }
    // No travel: the arrow comes to light whole.
    return smooth(p);
  });
  let icon: Frame['icon'];
  if (plan.mode === 'icon' && plan.legs.length) {
    const appear = smooth(clamp((t * s) / INTRO));
    const seen = appear * fade;
    if (travel) icon = { ...travel, size: 1, seen };
    else {
      // Resting on the box of `step`: at the end it came in by, then, just before it leaves, at the
      // start of the way out.
      const toLeave = ((timing.leave[step] as number) - t) * s;
      const last = step >= n - 1;
      const came = step > 0 ? { leg: step - 1, p: 1 } : { leg: 0, p: 0 };
      const door = step > 0 && !last && toLeave < DOOR * 2;
      if (!door) {
        // It opens again after the way in of the next step, which in the reduced way has none.
        const since = (t - (timing.arrive[step] as number)) * s;
        const size = !moving && step > 0 ? smooth(clamp(since / DOOR)) : 1;
        // Gone to the next box with no travel: it closes before the arrow lights.
        const leaving = !moving && !last && toLeave < 0;
        icon = { ...came, size: leaving ? 0 : size, seen };
      } else if (toLeave > DOOR)
        icon = { ...came, size: smooth(clamp((toLeave - DOOR) / DOOR)), seen };
      else icon = { leg: step, p: 0, size: smooth(clamp(1 - toLeave / DOOR)), seen };
    }
  }
  let pulse: Frame['pulse'];
  if (plan.mode === 'pulse' && !plan.reduced && n && t >= (timing.arrive[step] as number)) {
    const p = ((t - (timing.arrive[step] as number)) * s) / 0.9;
    if (p < 1 && t < timing.end) pulse = { step, p: clamp(p) };
  }
  const words = plan.steps[step]?.words ?? '';
  const inWords = smooth(clamp(((t - (timing.arrive[step] as number)) * s) / ARRIVE));
  const outWords =
    step < n - 1 ? 1 - smooth(clamp(((t - (timing.leave[step] as number)) * s) / 0.3)) : fade;
  return {
    step,
    lit,
    trail,
    draws: moving,
    icon,
    pulse,
    words,
    wordsSeen: words ? inWords * outWords : 0,
  };
}

// Where stepping back and forth lands: a box, lit and with its words.
export const restingAt = (plan: Plan, step: number, timing = timingOf(plan)): number =>
  Math.min(timing.total, (timing.arrive[step] ?? 0) + (ARRIVE + 0.02) / plan.speed);
