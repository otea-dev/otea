// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ResponsiveView } from '../../../../src/app/responsive.ts';
import { readReport } from '../../../../src/core/width-lens.ts';
import {
  exitTwo,
  hostile,
  laterFormat,
  report,
  truncated,
  widthEntry,
  withFaults,
} from '../../../../src/core/width-lens-testing.ts';
import type { EvidenceRecord } from '../../../../src/store/queries.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { ResponsiveCard } from './ResponsiveCard.tsx';

// The Responsive card on an item's page: what a Width Lens report says, as it says it, said in plain
// words, with a way to read the capture of a width with the boxes drawn on it. It is a view of the
// report: what the page measured is text, never markup, and a report that could not measure is never
// said as a pass or as a failure of the change.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

let seq = 100;
const file = (filename: string, kind: Evidence['kind'] = 'image'): EvidenceRecord => ({
  id: ++seq,
  itemId: 'TAR-1',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType: kind === 'image' ? 'image/png' : 'application/json',
  size: 10,
  sha256: '',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'quill' },
  channel: 'cli',
});

const viewOf = (json: unknown, extra: Partial<ResponsiveView> = {}): ResponsiveView => {
  const read = readReport(JSON.stringify(json));
  const reading: ResponsiveView['reading'] =
    read.kind === 'ok' || read.kind === 'unknown-format'
      ? read
      : { kind: 'unknown-format', format: '?' };
  const shots =
    reading.kind === 'ok'
      ? reading.summary.widths.flatMap(({ width, shot }) =>
          shot === null ? [] : [{ width, evidence: file(`width-lens-${width}.png`) }],
        )
      : [];
  return {
    reading,
    at: '2026-01-01T00:01:00Z',
    by: 'quill',
    mode: 'fail',
    current: true,
    olderThanRound: false,
    report: file('width-lens-report.json', 'file'),
    shots,
    page: 'https://widthlens.lartweib.com/cli/',
    ...extra,
  };
};

const show = async (view: ResponsiveView, phone = false) => {
  page = mount(<ResponsiveCard item="TAR-1" responsive={view} phone={phone} />);
  await settle();
  return page.root.textContent ?? '';
};
const button = (label: string | RegExp) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  );

describe('the Responsive card', () => {
  it('says how many problems and at which widths, the top faults in plain words, and what measured it', async () => {
    const text = await show(viewOf(withFaults()));
    expect(text).toContain('Responsive · 4 problems at 390 and 768');
    expect(text).toContain('overflows sideways');
    expect(text).toContain('spills out of its box');
    expect(text).toContain('is cut off');
    expect(text).toContain('overlaps');
    // The page's own words for each, and where it was seen.
    expect(text).toContain('div.card «Pro plan»');
    expect(text).toContain('at 390 and 768');
    const link = page?.root.querySelector('a[href="https://widthlens.lartweib.com/cli/"]');
    expect(link?.textContent).toBe('About Width Lens');
    // Otea cannot tell who measured: it says whose report this is, and never «measured with».
    expect(text).toContain('Report handed in by quill');
    expect(text).not.toMatch(/Measured (with|by)/i);
  });

  it('says a clean report in one line, with the widths it measured, and nothing of a pass it did not earn', async () => {
    const text = await show(viewOf(report()));
    expect(text).toContain('Responsive · no problems at 390 and 768');
    expect(text).not.toMatch(/passed|all good|perfect/i);
  });

  it('says a run that could not measure as that, with its code and why, never as problems or a pass', async () => {
    const text = await show(viewOf(exitTwo('no-browser')));
    expect(text).toContain('Could not measure: there is no browser on the agent’s computer');
    expect(text).toContain('no-browser');
    expect(text).not.toMatch(/problem|no problems|passed/i);
    // A code it does not know is still a run that could not measure.
    page?.unmount();
    const other = await show(viewOf(exitTwo('something-new')));
    expect(other).toContain('Could not measure');
    expect(other).toContain('something-new');
  });

  it('says there may be more where the page is bigger than the detector reads, even with no problem found', async () => {
    const text = await show(viewOf(truncated()));
    expect(text).toContain('There may be more: the page is very big.');
    expect(text).toContain('no problems');
  });

  it('says a format it does not know and offers the file, never a summary of it', async () => {
    const text = await show(viewOf(laterFormat()));
    expect(text).toContain('format 2');
    expect(text).toContain('does not read');
    expect(text).not.toMatch(/problem/i);
  });

  it('says a report of a round before is of a round before', async () => {
    expect(await show(viewOf(withFaults(), { current: false }))).toContain('From an earlier round');
  });

  it('says a check that only informs is only informing', async () => {
    expect(await show(viewOf(withFaults(), { mode: 'inform' }))).toContain('Only reporting');
  });

  it('says whose report it is, the address it names and when it says it measured', async () => {
    const text = await show(viewOf(withFaults()));
    expect(text).toContain('Report handed in by quill');
    expect(text).toContain('http://localhost:5173/pricing');
    expect(text).toContain('2026');
  });

  it('flags a report that says it was measured before the round began', async () => {
    expect(await show(viewOf(withFaults(), { olderThanRound: true }))).toContain(
      'measured before this round began',
    );
    page?.unmount();
    expect(await show(viewOf(withFaults()))).not.toContain('measured before this round began');
  });

  it('quotes what the report says went wrong as the report’s words, never as Otea’s', async () => {
    const text = await show(viewOf(exitTwo('no-browser')));
    expect(text).toMatch(/The report says: «No Chrome, Chromium or Edge found/);
  });

  it('is told apart from a card that says a round before: no new report has been handed in', async () => {
    expect(await show(viewOf(withFaults(), { current: false }))).toContain(
      'no new report has been handed in since',
    );
  });

  it('sizes the boxes by the picture as it loaded, not by what the report says', async () => {
    await show(viewOf(withFaults()));
    await press(button('390'));
    const img = document.body.querySelector<HTMLImageElement>('.wl-frame img');
    expect(img).not.toBeNull();
    Object.defineProperty(img, 'naturalWidth', { value: 400, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 1900, configurable: true });
    await act(async () => {
      img?.dispatchEvent(new Event('load'));
    });
    expect(document.body.querySelector('.wl-marks')?.getAttribute('viewBox')).toBe('0 0 400 1900');
  });

  it('draws what the page wrote as text and never as markup', async () => {
    const text = await show(viewOf(hostile()));
    expect(text).toContain('<img src=x onerror=alert(1)>');
    expect(page?.root.querySelector('img')).toBeNull();
    expect(page?.root.querySelector('script')).toBeNull();
    expect(page?.root.querySelector('[onerror]')).toBeNull();
    expect(page?.root.querySelector('a[href^="javascript:"]')).toBeNull();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it looks for
    expect(text).not.toMatch(/[\u001b\u202e]/);
  });

  it('opens the capture of a width with the boxes of that width drawn on it, clipped to the picture', async () => {
    const view = viewOf(withFaults());
    await show(view);
    await press(button('390'));
    const marks = document.body.querySelector('.wl-marks');
    expect(marks).not.toBeNull();
    // The picture's own size, so a box that leaves it is cut by the picture and never drawn outside.
    expect(marks?.getAttribute('viewBox')).toBe('0 0 390 1800');
    // Four faults at 390: overflow, spill, cut, and an overlap with two boxes.
    expect(marks?.querySelectorAll('rect')).toHaveLength(5);
    expect(marks?.closest('.wl-frame')).not.toBeNull();
    // Another width draws its own boxes: 768 has the spill alone.
    await press(document.body.querySelector<HTMLButtonElement>('.wl-chips .wl-w:nth-child(2)'));
    expect(document.body.querySelector('.wl-marks')?.getAttribute('viewBox')).toBe('0 0 768 1800');
    expect(document.body.querySelector('.wl-marks')?.querySelectorAll('rect')).toHaveLength(1);
  });

  it('lists a width with no capture (a page too tall) without a way to open one', async () => {
    const tall = report({
      exitCode: 1,
      widths: [widthEntry(390, { cut: 1 }, { shot: null, shotNote: 'the page is too tall' })],
      faults: (withFaults() as { faults: unknown[] }).faults.slice(2, 3),
    });
    await show(viewOf(tall));
    expect(button('390')).toBeUndefined();
  });

  it('is said in Spanish, neutral, with the words of the owner', async () => {
    setLanguage('es');
    const text = await show(viewOf(withFaults()));
    expect(text).toContain('Responsive · 4 problemas en 390 y 768');
    expect(text).toContain('se desborda');
    expect(text).toContain('queda cortado');
    expect(text).toContain('se sale de su caja');
    expect(text).toContain('se pisa');
    expect(text).toContain('Informe entregado por quill');
    expect(text).not.toMatch(/Medido (con|por)/i);
  });

  it('says in Spanish what it could not measure and that there may be more', async () => {
    setLanguage('es');
    expect(await show(viewOf(exitTwo('no-browser')))).toContain(
      'No se pudo medir: no hay navegador en el equipo del agente',
    );
    page?.unmount();
    expect(await show(viewOf(truncated()))).toContain('Puede haber más: la página es muy grande.');
  });

  it('reads the same on the phone, and opens the same capture', async () => {
    const text = await show(viewOf(withFaults()), true);
    expect(text).toContain('Responsive · 4 problems at 390 and 768');
    await press(button('768'));
    expect(document.body.querySelector('.wl-marks')).not.toBeNull();
  });
});
