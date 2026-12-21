// Reports of the Width Lens CLI (format 1, @width-lens/cli 0.1.1) for the tests: what `check --json
// --shots <folder>` writes as report.json. Plain data, written as the tool writes it.

type Box = { x: number; y: number; w: number; h: number };

export function fault(
  kind: string,
  label: string,
  widths: number[],
  extra: { text?: string; selector?: string; over?: number; unit?: string; boxes?: Box[] } = {},
): Record<string, unknown> {
  const boxes = extra.boxes ?? [{ x: 10, y: 20, w: 300, h: 40 }];
  return {
    kind,
    label,
    selector: extra.selector ?? 'main > div.card',
    text: extra.text ?? '',
    unit: extra.unit ?? (kind === 'overlap' ? 'percent' : kind === 'squeezed' ? 'lines' : 'px'),
    over: extra.over ?? 12,
    widths,
    sightings: widths.map((width) => ({ width, over: extra.over ?? 12, boxes })),
  };
}

const NO_COUNTS = { edge: 0, cut: 0, spill: 0, overlap: 0, squeezed: 0, covered: 0, small: 0 };

export function widthEntry(
  width: number,
  counts: Partial<typeof NO_COUNTS> = {},
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    width,
    height: 1800,
    shot: `${width}.png`,
    truncated: false,
    overflow: 0,
    counts: { ...NO_COUNTS, ...counts },
    ...extra,
  };
}

export function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tool: 'width-lens',
    version: '0.1.1',
    format: 1,
    url: 'http://localhost:5173/pricing',
    measuredAt: '2026-12-21T10:00:00.000Z',
    options: {
      widths: [360, 390, 768, 1024],
      failOn: ['overflow', 'edge', 'cut', 'spill', 'overlap'],
      wait: 'networkidle',
      timeout: 30,
    },
    exitCode: 0,
    widths: [widthEntry(390), widthEntry(768)],
    faults: [],
    ...overrides,
  };
}

// Three faults at 390 and 768: a card that spills, a title that is cut and two that overlap.
export function withFaults(): Record<string, unknown> {
  return report({
    exitCode: 1,
    widths: [
      widthEntry(390, { spill: 1, cut: 1, overlap: 1 }, { overflow: 24 }),
      widthEntry(768, { spill: 1 }),
    ],
    faults: [
      fault('overflow', 'html', [390], { over: 24, selector: 'html' }),
      fault('spill', 'div.card «Pro plan»', [390, 768], {
        text: 'Pro plan',
        over: 31,
        boxes: [{ x: 300, y: 400, w: 200, h: 80 }],
      }),
      fault('cut', 'h1.title «Simple, honest pricing»', [390], {
        text: 'Simple, honest pricing',
        over: 9,
      }),
      fault('overlap', 'button.buy × p.price', [390], {
        over: 40,
        boxes: [
          { x: 20, y: 700, w: 120, h: 44 },
          { x: 60, y: 720, w: 100, h: 20 },
        ],
      }),
    ],
  });
}

export function exitTwo(code = 'no-browser'): Record<string, unknown> {
  return report({
    exitCode: 2,
    error: {
      code,
      message:
        code === 'no-browser'
          ? 'No Chrome, Chromium or Edge found. Run: npx playwright install chromium'
          : 'it did not finish',
    },
    widths: [],
    faults: [],
  });
}

// A page with more elements than the detector reads: it can have faults it did not see, though it
// exits 0.
export function truncated(): Record<string, unknown> {
  return report({ widths: [widthEntry(390, {}, { truncated: true }), widthEntry(768)] });
}

// A format Otea does not know: a later one, with a field that means something else.
export function laterFormat(): Record<string, unknown> {
  return { tool: 'width-lens', version: '1.0.0', format: 2, exitCode: 1, issues: [] };
}

// The words of the page, as hostile as a page can write them.
export const HOSTILE =
  '<img src=x onerror=alert(1)> \u202eevil\u202c \u001b[31mred javascript:alert(1)';

export function hostile(): Record<string, unknown> {
  return report({
    exitCode: 1,
    widths: [widthEntry(390, { cut: 1 })],
    faults: [fault('cut', `a ${HOSTILE}`, [390], { text: HOSTILE, selector: `div > ${HOSTILE}` })],
  });
}
