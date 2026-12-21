import { describe, expect, it } from 'vitest';
import { normalized } from '../app/checks.ts';
import {
  headlineOf,
  isResponsiveCheck,
  readReport,
  responsiveCheck,
  responsiveMode,
  SERIOUS_KINDS,
  WIDTH_LENS_VERSION,
} from './width-lens.ts';
import {
  exitTwo,
  fault,
  HOSTILE,
  hostile,
  laterFormat,
  report,
  truncated,
  widthEntry,
  withFaults,
} from './width-lens-testing.ts';

const read = (value: unknown) => readReport(JSON.stringify(value));

function summaryOf(value: unknown) {
  const reading = read(value);
  if (reading.kind !== 'ok') throw new Error(`not read: ${JSON.stringify(reading)}`);
  return reading.summary;
}

describe('the Responsive check the person can accept', () => {
  it('is a check Otea never runs: it needs a page served, so it is manual, and names the pinned CLI', () => {
    const check = responsiveCheck();
    expect(check.when).toBe('manual');
    expect(check.run).toContain(`npx -y @width-lens/cli@${WIDTH_LENS_VERSION} check <url>`);
    expect(check.run).toContain('--json --shots .otea/tmp/width-lens/<id>');
    // The kinds that count are the serious ones: a squeezed line informs and fails nothing.
    for (const kind of SERIOUS_KINDS) expect(check.run).toContain(kind);
    expect(check.run).not.toContain('squeezed');
    // It stands as the person's checks accept it: a name and a command they can read.
    expect(() => normalized({ checks: [check] })).not.toThrow();
  });

  it('is told apart from any other check by its command, and says whether it only informs', () => {
    expect(isResponsiveCheck(responsiveCheck())).toBe(true);
    expect(isResponsiveCheck({ run: 'npm test' })).toBe(false);
    expect(responsiveMode(responsiveCheck('fail'))).toBe('fail');
    expect(responsiveMode(responsiveCheck('inform'))).toBe('inform');
    expect(responsiveMode({ run: 'npm test' })).toBeUndefined();
  });
});

describe('reading a report by its format', () => {
  it('reads format 1 with faults: the headline, the widths and the faults as the tool ordered them', () => {
    const summary = summaryOf(withFaults());
    expect(summary.exitCode).toBe(1);
    expect(summary.faults.map(({ kind }) => kind)).toEqual(['overflow', 'spill', 'cut', 'overlap']);
    expect(headlineOf(summary)).toEqual({ problems: 4, widths: [390, 768] });
    expect(summary.faults[3]?.sightings[0]?.boxes).toHaveLength(2);
    expect(summary.widths.map(({ width, shot }) => [width, shot])).toEqual([
      [390, '390.png'],
      [768, '768.png'],
    ]);
  });

  it('reads a clean report: no faults, exit 0, and nothing that says there may be more', () => {
    const summary = summaryOf(report());
    expect(summary.exitCode).toBe(0);
    expect(summary.faults).toEqual([]);
    expect(headlineOf(summary)).toEqual({ problems: 0, widths: [] });
    expect(summary.truncated).toBe(false);
    expect(summary.partial).toBe(false);
  });

  it('reads exit 2 as could not measure, with the error code, never as a pass or as faults', () => {
    const summary = summaryOf(exitTwo('no-browser'));
    expect(summary.exitCode).toBe(2);
    expect(summary.error?.code).toBe('no-browser');
    // An error code the tool adds later is still a failure to measure.
    expect(summaryOf(exitTwo('something-new')).exitCode).toBe(2);
    // An exit 2 that came with no error is still one that could not measure.
    const bare = summaryOf(report({ exitCode: 2, widths: [] }));
    expect(bare.exitCode).toBe(2);
    expect(bare.error?.code).toBe('unknown');
  });

  it('says a page the detector did not read whole is truncated, though it exits 0', () => {
    const summary = summaryOf(truncated());
    expect(summary.exitCode).toBe(0);
    expect(summary.truncated).toBe(true);
  });

  it('says the faults listed are fewer than there are, from the real counts', () => {
    // 5 spills counted at 390, one listed.
    const summary = summaryOf(
      report({
        exitCode: 1,
        widths: [widthEntry(390, { spill: 5 })],
        faults: [fault('spill', 'div.a', [390])],
      }),
    );
    expect(summary.partial).toBe(true);
    expect(headlineOf(summary).problems).toBe(1);
  });

  it('does not guess at a format it does not know, and ignores fields it does not know', () => {
    expect(read(laterFormat())).toEqual({ kind: 'unknown-format', format: '2' });
    const summary = summaryOf({ ...withFaults(), somethingNew: { a: 1 } });
    expect(summary.faults).toHaveLength(4);
    const extra = withFaults() as { faults: Record<string, unknown>[] };
    for (const each of extra.faults) each.newField = [1, 2, 3];
    expect(summaryOf(extra).faults).toHaveLength(4);
  });

  it('refuses what is not a Width Lens report, in words an agent can act on', () => {
    for (const text of ['', 'not json', '[]', '{}', '{"tool":"other","format":1}', 'null']) {
      const reading = readReport(text);
      expect(reading.kind).toBe('unreadable');
    }
    // Format 1 with a fault of a kind that exists in no format 1: not read, never half read.
    const odd = report({ faults: [fault('shiny', 'a', [390])] });
    expect(read(odd).kind).toBe('unreadable');
    const noWidths = { ...report(), widths: 'many' };
    expect(read(noWidths).kind).toBe('unreadable');
  });

  it('keeps the words of the page as plain text: no control or bidirectional character survives, and nothing is cut in two', () => {
    const summary = summaryOf(hostile());
    const [only] = summary.faults;
    for (const text of [only?.label, only?.text, only?.selector]) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it looks for
      expect(text).not.toMatch(
        /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u,
      );
    }
    // The markup stays as the characters it is: it is drawn as text, never read as HTML.
    expect(only?.text).toContain('<img src=x onerror=alert(1)>');
    expect(only?.text).toContain('javascript:alert(1)');
    expect(HOSTILE).toContain('\u202e');
  });

  it('keeps a bounded summary of a report of any size', () => {
    const many = Array.from({ length: 300 }, (_, i) =>
      fault('cut', `p.item-${i} «${'x'.repeat(2000)}»`, [390], { text: 'y'.repeat(5000) }),
    );
    const summary = summaryOf(
      report({ exitCode: 1, widths: [widthEntry(390, { cut: 300 })], faults: many }),
    );
    expect(summary.faults.length).toBeLessThanOrEqual(20);
    expect(summary.omitted).toBe(300 - summary.faults.length);
    expect(summary.faults[0]?.label.length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(summary).length).toBeLessThan(40_000);
  });

  it('draws boxes only as whole numbers, never a value that is not one', () => {
    const odd = report({
      exitCode: 1,
      widths: [widthEntry(390, { cut: 1 })],
      faults: [
        fault('cut', 'a', [390], {
          boxes: [{ x: 1.5, y: Number.NaN, w: -4, h: 'big' as unknown as number }],
        }),
      ],
    });
    // JSON has no NaN: it arrives as null.
    const box = summaryOf(JSON.parse(JSON.stringify(odd))).faults[0]?.sightings[0]?.boxes[0];
    expect(box).toEqual({ x: 2, y: 0, w: 0, h: 0 });
  });
});
