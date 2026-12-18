import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from './i18n/i18n.ts';
import { monthMarks } from './topics.ts';

const marks = (from: string, to: string) => monthMarks(from, to);
const labels = (from: string, to: string) => marks(from, to).map(({ label }) => label);

// The months over the list of topics: told far enough apart to be read, however long the talk.
describe('the months over the topics', () => {
  beforeEach(() => setLanguage('es'));

  it('names every month while they fit', () => {
    expect(labels('2026-09-20T12:00:00Z', '2026-12-17T12:00:00Z')).toEqual(['oct', 'nov', 'dic']);
  });

  it('skips months, evenly, once they would lie over each other', () => {
    expect(labels('2026-03-02T12:00:00Z', '2026-12-17T12:00:00Z')).toEqual([
      'may',
      'jul',
      'sept',
      'nov',
    ]);
  });

  it('says the year where one begins, and only years over a long time', () => {
    expect(labels('2026-06-10T12:00:00Z', '2027-06-20T12:00:00Z')).toContain('2027');
    expect(labels('2024-02-10T12:00:00Z', '2029-06-20T12:00:00Z')).toEqual([
      '2025',
      '2026',
      '2027',
      '2028',
      '2029',
    ]);
  });

  it('never puts two closer than a label is wide, for any length', () => {
    for (let months = 1; months <= 200; months++) {
      const to = new Date(Date.UTC(2026, months, 17)).toISOString();
      const at = marks('2026-01-05T12:00:00Z', to).map((mark) => mark.at);
      for (let i = 1; i < at.length; i++)
        expect((at[i] ?? 0) - (at[i - 1] ?? 0), `${months} months`).toBeGreaterThan(0.17);
    }
  });
});
