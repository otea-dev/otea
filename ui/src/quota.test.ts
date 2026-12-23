import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantLink, PlanWindow } from '../../src/core/assistant-link.ts';
import { setLanguage } from './i18n/i18n.ts';
import {
  mostUsed,
  quotaLeft,
  quotaScale,
  quotaWindows,
  renewalWords,
  windowName,
} from './quota.ts';

// A Wednesday at noon, local time: the words name hours and weekdays of this computer's clock.
const NOW = new Date(2026, 11, 23, 12, 0).getTime();
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

const week: PlanWindow = { minutes: 10_080, percent: 62, resetsAt: at(25, 12) };
const five: PlanWindow = { minutes: 300, percent: 18, resetsAt: at(23, 14, 30) };

const linked = (windows: PlanWindow[], mode: AssistantLink['mode'] = 'direct'): AssistantLink => ({
  mode,
  chosen: true,
  plan: { windows },
});

afterEach(() => setLanguage('en'));

describe('the plan’s quota', () => {
  it('has nothing to say when no window is known', () => {
    expect(quotaWindows(undefined, NOW)).toEqual([]);
    expect(quotaWindows({ mode: 'direct', chosen: true }, NOW)).toEqual([]);
    expect(quotaWindows(linked([]), NOW)).toEqual([]);
    expect(quotaWindows(linked([week], 'manual'), NOW)).toEqual([]);
    expect(mostUsed([])).toBeNull();
  });

  it('leaves out a window that already renewed: it is not used any more', () => {
    const spent = { ...week, percent: 97, resetsAt: at(23, 11) };
    expect(quotaWindows(linked([spent, five]), NOW).map((w) => w.used)).toEqual([18]);
    expect(quotaWindows(linked([spent]), NOW)).toEqual([]);
  });

  it('shows the most used window, listing the longest first', () => {
    const windows = quotaWindows(linked([{ ...five, percent: 80 }, week]), NOW);
    expect(windows.map((w) => w.minutes)).toEqual([10_080, 300]);
    expect(mostUsed(windows)?.minutes).toBe(300);
  });

  it('puts the even pace where the window’s time is', () => {
    // Five days of seven gone; half of five hours gone.
    const [w, f] = quotaWindows(linked([week, five]), NOW);
    expect(w?.pace).toBe(71);
    expect(f?.pace).toBe(50);
  });

  it('is low with a tenth left, not before', () => {
    const low = (percent: number) => mostUsed(quotaWindows(linked([{ ...week, percent }]), NOW));
    expect(low(89)?.low).toBe(false);
    expect(low(90)?.low).toBe(true);
    expect(low(104)).toMatchObject({ used: 100, left: 0 });
  });

  it('says how it goes and when it renews, in the person’s language', () => {
    setLanguage('es');
    const words = (w: PlanWindow) => {
      const [shaped] = quotaWindows(linked([w]), NOW);
      return shaped && renewalWords(shaped, NOW);
    };
    expect(words({ ...week, percent: 80 })).toBe('Vas rápido · se renueva el viernes');
    expect(words(week)).toBe('Vas tranquilo · se renueva el viernes');
    expect(words(five)).toBe('Vas tranquilo · se renueva a las 14:30');
    expect(words({ ...week, percent: 92 })).toBe('Casi sin cuota hasta el viernes');
    expect(words({ ...five, percent: 92 })).toBe('Casi sin cuota hasta las 14:30');
    expect(words({ ...five, percent: 100 })).toBe('Sin cuota hasta las 14:30');
    expect(words({ ...week, resetsAt: at(31, 12) })).toContain('el 31 dic');
    expect(words({ ...week, resetsAt: null })).toBe('');
  });

  const scale = (w: PlanWindow) => {
    const [shaped] = quotaWindows(linked([w]), NOW);
    return shaped ? quotaScale(shaped, NOW) : null;
  };

  it('draws the days of a week from midnight to midnight, wherever the week began', () => {
    setLanguage('es');
    // From Friday the 18th at noon to Friday the 25th at noon: half a Friday at each end.
    const read = scale(week);
    expect(read?.marks.map((m) => m.text).join('')).toBe('vsdlmmjv');
    expect(read?.marks.filter((m) => m.now).map((m) => m.text)).toEqual(['m']);
    expect(read?.marks[5]?.now).toBe(true);
    expect(read?.ticks).toHaveLength(7);
    expect(read?.ticks[0]).toBeCloseTo(100 / 14);
    expect(
      scale({ ...week, resetsAt: at(25, 0) })
        ?.marks.map((m) => m.text)
        .join(''),
    ).toBe('vsdlmmj');
  });

  it('gives a window of hours its start, now and its end, and the end always', () => {
    setLanguage('es');
    const said = (w: PlanWindow) => scale(w)?.marks.map((m) => m.text);
    expect(said(five)).toEqual(['09:30', 'ahora', '14:30']);
    expect(scale(five)?.ticks).toEqual([20, 40, 60, 80]);
    // Just begun, and about to end: the words would lie over each other.
    expect(said({ ...five, resetsAt: at(23, 16, 50) })).toEqual(['ahora', '16:50']);
    expect(said({ ...five, resetsAt: at(23, 12, 10) })).toEqual(['07:10', '12:10']);
  });

  it('has no days for a window that does not say when it renews', () => {
    expect(scale({ ...week, resetsAt: null })).toBeNull();
  });

  it('names a window by its length', () => {
    setLanguage('es');
    expect([10_080, 300, 1440, 90].map(windowName)).toEqual([
      'Semana',
      '5 horas',
      '1 día',
      '90 minutos',
    ]);
    const [w] = quotaWindows(linked([{ ...week, percent: 92 }]), NOW);
    expect(w && quotaLeft(w)).toBe('queda 8 % de la semana');
  });
});
