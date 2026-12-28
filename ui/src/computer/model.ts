import type { ComputerTurn, ComputerView } from '../../../src/app/computer-view.ts';
import type { MeterReading } from '../../../src/app/meter.ts';
import type { Share } from '../../../src/app/meter-split.ts';
import type { Mode } from '../../../src/app/turns-judge.ts';
import { language, t } from '../i18n/i18n.ts';

// What the computer's line and page draw, worked out from one view (src/app/computer-view.ts). Pure:
// percentages, dots, curves and words come from the same reading, and what was not read is said so,
// never drawn as zero.

export type ComputerOn = Extract<ComputerView, { state: 'on' }>;
export type WaitingTurn = ComputerOn['waiting'][number];
export type Resource = 'cpu' | 'ram' | 'gpu';

export const RESOURCES: readonly Resource[] = ['cpu', 'ram', 'gpu'];

export const DOTS = 16;
export type Dot = 'agents' | 'rest' | 'kept' | 'free';

const dots = (percent: number) => Math.min(DOTS, Math.round((percent * DOTS) / 100));

// The agents', then the rest, then what is still kept for the person (what the rest uses counts
// inside it), then what is free. With no reading none is lit.
export function dotsOf(share: Share | null, kept: number): Dot[] {
  if (!share) return Array<Dot>(DOTS).fill('free');
  const total = dots(share.total);
  const agents = share.agents === null ? 0 : Math.min(total, dots(share.agents));
  const rest = total - agents;
  const held = Math.max(0, Math.min(DOTS - total, dots(kept) - rest));
  return [
    ...Array<Dot>(agents).fill('agents'),
    ...Array<Dot>(rest).fill('rest'),
    ...Array<Dot>(held).fill('kept'),
    ...Array<Dot>(DOTS - total - held).fill('free'),
  ];
}

export const percentText = (n: number): string => t('computer.percent', { n });

export const totalText = (share: Share | null): string =>
  share ? percentText(share.total) : t('computer.noReading');

export function splitText(share: Share): string {
  return share.agents === null || share.you === null
    ? t('computer.unsplit')
    : t('computer.split', { agents: percentText(share.agents), rest: percentText(share.you) });
}

// One resource as a screen reader says it.
export function sentenceOf(name: string, share: Share | null, kept: number): string {
  if (!share) return t('computer.sentenceNone', { name });
  const total = percentText(share.total);
  const said =
    share.agents === null || share.you === null
      ? t('computer.sentenceUnsplit', { name, total })
      : t('computer.sentence', {
          name,
          total,
          agents: percentText(share.agents),
          rest: percentText(share.you),
        });
  return kept > 0 ? `${said} ${t('computer.sentenceKept', { kept: percentText(kept) })}` : said;
}

export type CurvePoint = { x: number; total: number; agents: number | null };
export type CurvePart = { points: CurvePoint[] };

// The width the curves are drawn on; the height is in percent.
export const WIDTH = 1000;
// A reading with none beside it is drawn this wide: one of the sampler's looks.
const ALONE_MS = 5000;

// One resource over the stretch, broken wherever nothing was measured, and where whose it is stops
// or starts being told.
export function curveOf(
  series: readonly MeterReading[],
  resource: Resource,
  from: number,
  to: number,
): CurvePart[] {
  const span = to - from;
  if (span <= 0) return [];
  const across = (at: number) => Math.round(Math.max(0, Math.min(1, (at - from) / span)) * WIDTH);
  const parts: CurvePart[] = [];
  let part: CurvePart | undefined;
  let split = false;
  for (const reading of series) {
    const share = reading[resource];
    if (!share) {
      part = undefined;
      continue;
    }
    if (!part || split !== (share.agents !== null)) {
      part = { points: [] };
      parts.push(part);
      split = share.agents !== null;
    }
    part.points.push({ x: across(reading.at), total: share.total, agents: share.agents });
  }
  const half = Math.max(2, Math.round((ALONE_MS / span) * WIDTH) / 2);
  for (const each of parts) {
    const [only, second] = each.points;
    if (only && !second) {
      each.points = [
        { ...only, x: Math.max(0, only.x - half) },
        { ...only, x: Math.min(WIDTH, only.x + half) },
      ];
    }
  }
  return parts;
}

const amount = (n: number) => new Intl.NumberFormat(language()).format(n);
export const coresText = (n: number): string => t('computer.coreCount', { count: n });
export const gbText = (n: number): string => t('computer.gb', { n: amount(n) });

// What a task asked for: cores, memory and the card.
export function askedText(turn: ComputerTurn): string {
  return [
    coresText(turn.cpu),
    gbText(turn.ram),
    ...(turn.gpu ? [t('computer.askedCard')] : []),
  ].join(', ');
}

// Why one waits, in plain words. `holder`: the project whose turn has the card, when known.
export function whyText(turn: WaitingTurn, mode: Mode, holder: string | null): string {
  const needs = turn.needs ?? 0;
  // What is left is the judge's number, the same for every one that waits: nothing is worked out here.
  const has = turn.has ?? 0;
  const inCores = { needs: coresText(needs), has: amount(has), count: has };
  const inGb = { needs: gbText(needs), has: gbText(has), count: has };
  const present = mode === 'present';
  switch (turn.why) {
    case null:
      return t('computer.why.none');
    case 'card':
      return holder === null
        ? t('computer.why.cardTaken')
        : t('computer.why.card', { who: holder });
    case 'cpu':
      return t(present ? 'computer.why.cpu' : 'computer.why.cpuAll', inCores);
    case 'ram':
      return t(present ? 'computer.why.cpu' : 'computer.why.cpuAll', inGb);
    case 'cpu_others':
      return t('computer.why.cpuOthers', {
        needs: coresText(needs),
        has: coresText(has),
        count: has,
      });
    case 'ram_others':
      return t('computer.why.ramOthers', inGb);
    case 'behind':
      return t('computer.why.behind');
    case 'mode': {
      const said = turn.unit === 'ram' ? inGb : { needs: coresText(needs), has: coresText(has) };
      return t(present ? 'computer.why.mode' : 'computer.why.modeAll', {
        needs: said.needs,
        has: said.has,
      });
    }
    case 'kept':
      return t('computer.why.kept');
  }
}

// The project whose running turn has the card; null where none has it or it ran outside a project.
export function cardHolder(view: ComputerOn): { held: boolean; project: string | null } {
  const turn = view.working.find((each) => each.gpu);
  return { held: turn !== undefined, project: turn?.project ?? null };
}

// What the size at the right of a resource says, from the same reading as its percentage.
export function sizeText(view: ComputerOn, resource: Resource): string {
  if (resource === 'cpu') return coresText(view.cores);
  if (resource === 'ram') {
    const total = Math.round(view.ramGb);
    const share = view.now?.ram;
    return share
      ? t('computer.gbOf', { used: amount(Math.round((share.total / 100) * view.ramGb)), total })
      : gbText(total);
  }
  const card = cardHolder(view);
  return card.held
    ? t('computer.cardHeld', { who: card.project ?? t('computer.anotherTask') })
    : '';
}

// How old a reading may be before the page says it is not being updated.
export const STALE_MS = 15_000;

// What the menu's line and the phone's row say beside the title: that it is out of date, else how
// many wait, else nothing.
export function besideTitle(view: ComputerView, late: number): string {
  if (view.state === 'unreadable') return t('computer.unreadableShort');
  if (view.state === 'off') return '';
  if (late > STALE_MS) return t('computer.staleShort');
  const count = view.waiting.length;
  return count > 0 ? t('computer.waitingCount', { count }) : '';
}
