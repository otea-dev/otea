// Width Lens, the owner's responsive-layout tool (@width-lens/cli): what Otea knows of it. Otea does not
// include it, install it or run it: an agent runs it with npx, where the person accepted the check, and
// hands in the report it wrote. Otea only reads that report, by its `format` (never by `tool` or
// `version`): format 1 is read, any other is said to be unknown and never guessed at, a field it does
// not know is ignored, and the words in it (`label`, `text`, `selector`, `message`) come from the page
// that was measured, so they are kept as plain text and drawn as text and nothing else.

// The shape of a check the person accepts (src/app/checks.ts), kept here so the core imports nothing of the app.
export type CheckEntry = { name: string; run: string; when?: 'always' | 'manual' };

export const WIDTH_LENS_VERSION = '0.1.1';
export const WIDTH_LENS_PAGE = 'https://widthlens.lartweib.com/cli/';
export const RESPONSIVE_CHECK_NAME = 'Responsive';

// Where the agent writes the report and the captures, inside the folder Otea lets an agent attach
// from (`.otea/tmp/`): one folder for each item.
export const SHOTS_FOLDER = '.otea/tmp/width-lens/<id>';

export const KINDS = ['overflow', 'cut', 'edge', 'spill', 'overlap', 'squeezed'] as const;
export type Kind = (typeof KINDS)[number];

// The faults that make the check fail. A line that is squeezed is worth saying and never a failure.
export const SERIOUS_KINDS: readonly Kind[] = ['overflow', 'edge', 'cut', 'spill', 'overlap'];

export type ResponsiveMode = 'fail' | 'inform';

// The check as the person accepts it. It is `manual`: it needs a page that is being served, which
// Otea cannot start, so Otea never runs it; the agent fills in `<url>` (its dev server for the item)
// and `<id>` and runs it, and hands in the folder with `otea handoff --responsive`.
export function responsiveCheck(mode: ResponsiveMode = 'fail'): CheckEntry {
  const failOn = mode === 'inform' ? 'none' : SERIOUS_KINDS.join(',');
  return {
    name: RESPONSIVE_CHECK_NAME,
    run: `npx -y @width-lens/cli@${WIDTH_LENS_VERSION} check <url> --json --shots ${SHOTS_FOLDER} --fail-on ${failOn}`,
    when: 'manual',
  };
}

// The command exactly as it is offered (its own pinned version and its own page, if the person wrote one,
// and the kinds it fails on): nothing before it, nothing after it, nothing chained to it. A command that
// has anything else is a command like any other, which Otea runs when it is not manual.
const KIND_LIST = `(?:${KINDS.join('|')})(?:,(?:${KINDS.join('|')}))*`;
const COMMAND = new RegExp(
  `^npx -y @width-lens/cli@\\d+\\.\\d+\\.\\d+ check (?:<url>|https?://[\\w.:@%+~=?#,/-]+) --json --shots \\.otea/tmp/width-lens/<id> --fail-on[ =](none|${KIND_LIST})$`,
);

// It is the Responsive check only when it is manual (Otea never runs it) and written as above: a lookalike
// with `when: always` is a check Otea runs, and is shown as that.
export const isResponsiveCheck = (check: Pick<CheckEntry, 'run' | 'when'>): boolean =>
  check.when === 'manual' && COMMAND.test(check.run);

// The kinds the accepted command fails on (`--fail-on a,b` or `--fail-on=a,b`; none is no kind), or none
// at all when it is not the Responsive check.
export function responsiveKinds(check: Pick<CheckEntry, 'run' | 'when'>): Kind[] | undefined {
  if (!isResponsiveCheck(check)) return undefined;
  const list = /--fail-on[ =](\S+)$/.exec(check.run)?.[1];
  if (list === undefined || list === 'none') return [];
  return list.split(',').filter((kind): kind is Kind => KINDS.includes(kind as Kind));
}

// `--fail-on none` (or `--fail-on=none`) is «only report»: the faults are shown and nothing is refused.
export function responsiveMode(
  check: Pick<CheckEntry, 'run' | 'when'>,
): ResponsiveMode | undefined {
  if (!isResponsiveCheck(check)) return undefined;
  return /--fail-on[ =]none$/.test(check.run) ? 'inform' : 'fail';
}

// ---- The report ---------------------------------------------------------------------------------

export type Box = { x: number; y: number; w: number; h: number };
export type Sighting = { width: number; over: number; boxes: Box[] };
export type Fault = {
  kind: Kind;
  label: string;
  selector: string;
  text: string;
  unit: string;
  over: number;
  widths: number[];
  sightings: Sighting[];
};
export type MeasuredWidth = {
  width: number;
  height: number;
  // The capture's file name inside the folder, or none (a page too tall for one image, no --shots).
  shot: string | null;
  shotNote?: string;
  truncated: boolean;
  overflow: number;
  // How many problems of each kind (but the page's sideways overflow, which is `overflow`) the report
  // counts at this width: the true numbers, which the faults list names only some of.
  counts: Record<'edge' | 'cut' | 'spill' | 'overlap' | 'squeezed', number>;
};

export type ReportSummary = {
  format: 1;
  version: string;
  url: string;
  measuredAt: string;
  // The report's own: 0 no fault of the kinds that count, 1 faults, 2 could not measure.
  exitCode: 0 | 1 | 2;
  error?: { code: string; message: string };
  // The kinds the run failed on (`options.failOn`): what its exit code could say.
  failOn: Kind[];
  widths: MeasuredWidth[];
  // The first faults, in the order the tool gave (the most serious first).
  faults: Fault[];
  // How many more the report lists than these.
  omitted: number;
  // Every width a listed fault was seen at.
  faultWidths: number[];
  // The page has more elements than the detector reads: it may have faults that were not seen.
  truncated: boolean;
  // The report lists fewer faults of a kind than it counts (it names only a few of each).
  partial: boolean;
};

export type Reading =
  | { kind: 'ok'; summary: ReportSummary }
  // A format this Otea does not read: said so, never guessed.
  | { kind: 'unknown-format'; format: string }
  // Not a report of the tool, or not whole.
  | { kind: 'unreadable'; why: string };

export const MAX_FAULTS = 20;
// The tool measures a handful of widths (6 by default, 8 with --widths): a report of more is not one.
export const MAX_WIDTHS = 8;
const MAX_SIGHTINGS = 8;
const MAX_LABEL = 300;
const MAX_SELECTOR = 200;
const MAX_TEXT = 160;
const MAX_MESSAGE = 400;

// Controls but the plain space, DEL, the C1 controls and what changes how text is drawn or hides it
// (bidirectional controls and isolates, zero-width characters, separators, the byte order mark, the soft
// hyphen and the tag characters U+E0000 to U+E007F, which carry text no one sees).
const ODD =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it looks for
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;

// A page's words as plain text: whatever draws nothing, moves what is around it or ends a line is
// gone, and it is cut short on a whole character. The markup stays the characters it is.
export function plainWords(value: unknown, most: number): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(ODD, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length <= most ? clean : `${chars.slice(0, most - 1).join('')}…`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const whole = (value: unknown): number => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? n : 0;
};
const count = (value: unknown): number => Math.max(0, whole(value));

const boxOf = (value: unknown): Box => {
  const each = isObject(value) ? value : {};
  return { x: whole(each.x), y: whole(each.y), w: count(each.w), h: count(each.h) };
};

const unreadable = (why: string): Reading => ({ kind: 'unreadable', why });

// The first sign of what a fault of the report is, so the whole report is refused rather than half read.
function faultOf(value: unknown): Fault | undefined {
  if (!isObject(value) || !KINDS.includes(value.kind as Kind)) return undefined;
  const sightings = (Array.isArray(value.sightings) ? value.sightings : []).filter(isObject).map(
    (each): Sighting => ({
      width: count(each.width),
      over: count(each.over),
      boxes: (Array.isArray(each.boxes) ? each.boxes : []).slice(0, 2).map(boxOf),
    }),
  );
  const widths = (Array.isArray(value.widths) ? value.widths : []).slice(0, MAX_WIDTHS).map(count);
  return {
    kind: value.kind as Kind,
    label: plainWords(value.label, MAX_LABEL),
    selector: plainWords(value.selector, MAX_SELECTOR),
    text: plainWords(value.text, MAX_TEXT),
    unit: plainWords(value.unit, 12),
    over: count(value.over),
    widths,
    sightings: sightings.slice(0, MAX_SIGHTINGS),
  };
}

const COUNTED = ['edge', 'cut', 'spill', 'overlap', 'squeezed'] as const;

// The report's text as what Otea keeps of it. Never throws.
export function readReport(text: string): Reading {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return unreadable('it is not JSON');
  }
  if (!isObject(raw) || raw.tool !== 'width-lens')
    return unreadable('it is not a Width Lens report (its "tool" is not "width-lens")');
  const format = raw.format;
  if (typeof format !== 'number' && typeof format !== 'string')
    return unreadable('it has no "format"');
  if (format !== 1) return { kind: 'unknown-format', format: String(format).slice(0, 20) };
  if (!Array.isArray(raw.widths) || !Array.isArray(raw.faults))
    return unreadable('its "widths" or "faults" is not a list');
  if (raw.exitCode !== 0 && raw.exitCode !== 1 && raw.exitCode !== 2)
    return unreadable('its "exitCode" is not 0, 1 or 2');
  if (raw.widths.length > MAX_WIDTHS)
    return unreadable(
      `it measured ${raw.widths.length} widths, more than the ${MAX_WIDTHS} the tool allows`,
    );
  // A run that measured a page measured at least one width; only one that could not measure may have none.
  if (raw.widths.length === 0 && raw.exitCode !== 2) return unreadable('it measured no width');

  const faults: Fault[] = [];
  for (const each of raw.faults) {
    const one = faultOf(each);
    if (!one) return unreadable('it lists a fault of a kind Otea does not know');
    faults.push(one);
  }
  const widths: MeasuredWidth[] = [];
  let partial = false;
  for (const each of raw.widths) {
    if (!isObject(each)) return unreadable('a width of it is not an object');
    const width = count(each.width);
    // The tool names the capture of a width by the width: any other name is not its report.
    if (typeof each.shot === 'string' && each.shot !== `${width}.png`)
      return unreadable(
        `the capture of ${width} px is named ${plainWords(each.shot, 40)}, not ${width}.png`,
      );
    const shot = typeof each.shot === 'string' ? each.shot : null;
    const counts = isObject(each.counts) ? each.counts : {};
    // It names only a few faults of each kind: fewer than it counted at this width is said.
    for (const kind of COUNTED) {
      const listed = faults.filter(
        (fault) => fault.kind === kind && fault.sightings.some((s) => s.width === width),
      ).length;
      if (listed < count(counts[kind])) partial = true;
    }
    widths.push({
      width,
      height: count(each.height),
      shot,
      ...(typeof each.shotNote === 'string'
        ? { shotNote: plainWords(each.shotNote, MAX_MESSAGE) }
        : {}),
      truncated: each.truncated === true,
      overflow: count(each.overflow),
      counts: {
        edge: count(counts.edge),
        cut: count(counts.cut),
        spill: count(counts.spill),
        overlap: count(counts.overlap),
        squeezed: count(counts.squeezed),
      },
    });
  }
  const exitCode = raw.exitCode;
  const error = isObject(raw.error)
    ? {
        code: plainWords(raw.error.code, 40) || 'unknown',
        message: plainWords(raw.error.message, MAX_MESSAGE),
      }
    : undefined;
  const kept = faults.slice(0, MAX_FAULTS);
  const failOn =
    isObject(raw.options) && Array.isArray(raw.options.failOn) ? raw.options.failOn : [];
  const summary: ReportSummary = {
    format: 1,
    version: plainWords(raw.version, 40),
    url: plainWords(raw.url, 300),
    measuredAt: plainWords(raw.measuredAt, 40),
    exitCode,
    // Could not measure always says why, even when the tool left the reason out.
    ...(exitCode === 2 ? { error: error ?? { code: 'unknown', message: '' } } : {}),
    failOn: KINDS.filter((kind) => failOn.includes(kind)),
    widths,
    faults: kept,
    omitted: faults.length - kept.length,
    faultWidths: [...new Set(faults.flatMap((fault) => fault.widths))]
      .sort((a, b) => a - b)
      .slice(0, MAX_WIDTHS),
    truncated: widths.some(({ truncated }) => truncated),
    partial,
  };
  return { kind: 'ok', summary };
}

// «3 problems at 390 and 768»: how many faults the report lists and the widths they were seen at.
export function headlineOf(summary: ReportSummary): { problems: number; widths: number[] } {
  return { problems: summary.faults.length + summary.omitted, widths: summary.faultWidths };
}

// Why a hand-in with this report is refused where the person's accepted check fails on problems, or
// nothing. It is what the report says, not only its exit code (an agent may have run the command with
// other flags, or the report may say exit 0 beside problems it lists or counts):
//  - exit 1;
//  - exit 0 and a fault of a kind the check fails on (overflow, edge, cut, spill, overlap) listed or
//    counted at any width;
//  - a run that did not fail on every one of those kinds (`--fail-on` left some out);
//  - a format Otea does not read, of which it cannot tell whether the page has problems.
// Exit 2 (could not measure) is never refused here: it says it measured nothing, and is shown so.
// `kinds` are the ones the person's accepted command fails on (`responsiveKinds`): the person may have
// accepted it for some only, and an agent that runs the accepted command exactly is judged by those.
export function refusalFor(
  reading: Reading,
  kinds: readonly Kind[] = SERIOUS_KINDS,
): string | undefined {
  if (reading.kind === 'unreadable') return reading.why;
  if (reading.kind === 'unknown-format')
    return `its report is of format ${reading.format}, which this Otea does not read, so it cannot tell whether the page has problems`;
  const { summary } = reading;
  if (summary.exitCode === 2) return undefined;
  // Problems of the accepted kinds the report lists or counts, whatever its exit code says.
  const listed = summary.faults.filter(({ kind }) => kinds.includes(kind)).length;
  const counted = summary.widths.reduce(
    (sum, { overflow, counts }) =>
      sum +
      (kinds.includes('overflow') && overflow > 0 ? 1 : 0) +
      COUNTED.reduce((each, kind) => each + (kinds.includes(kind) ? counts[kind] : 0), 0),
    0,
  );
  const found = listed + summary.omitted + counted;
  if (summary.exitCode === 1 && found > 0) {
    const { problems, widths } = headlineOf(summary);
    return `Width Lens found ${problems} problem${problems === 1 ? '' : 's'} at ${widths.join(', ')} px (exit 1)`;
  }
  if (summary.exitCode === 0 && found > 0)
    return `its report says exit 0 but lists or counts problems of a kind the check fails on (${kinds.join(', ')})`;
  const left = kinds.filter((kind) => !summary.failOn.includes(kind));
  if (left.length > 0)
    return `it was run with --fail-on ${summary.failOn.join(',') || 'none'}, which leaves out ${left.join(', ')}: its exit code cannot say the page has none`;
  return undefined;
}
