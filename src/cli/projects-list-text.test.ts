import { describe, expect, it } from 'vitest';
import type { Kept } from '../app/trash.ts';
import { listedText } from './projects-delete.ts';

// What `otea projects list` says of a deleted project, for every state of the engine: the sentences
// are checked as text, not only the JSON. «Kept (… restore brings one back)» holds only what a restore
// brings back; a project deleted for good, with its folder still to go, is told apart; and no days
// are said where none run.
const base: Kept = {
  id: 'a-1',
  name: 'Alpha',
  deletedAt: '2026-12-01T00:00:00.000Z',
  daysLeft: 12,
  paths: [],
  facts: {} as never,
  folderHeld: false,
  kept: true,
};
const two = { home: 'C:/h/data/a-1', trash: 'C:/h/trash/a-1/data' };

const section = (text: string, title: RegExp) => {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => title.test(line));
  if (at < 0) return '';
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => /^\S.*:$/.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
};

describe('otea projects list, kept and deleted', () => {
  it('a kept project: its days, under Kept', () => {
    const text = listedText([base]);
    expect(section(text, /^Kept/)).toContain('Alpha  at least 12 days left');
  });

  it('the last day says less than a day', () => {
    expect(listedText([{ ...base, daysLeft: 0 }])).toContain('less than a day left');
  });

  it('a kept project whose folder is held says it moves, and still counts its days', () => {
    const text = listedText([{ ...base, folderHeld: true }]);
    expect(section(text, /^Kept/)).toContain('at least 12 days left');
    expect(text).toContain('its folder moves when the program that holds it lets go');
  });

  it('a project deleted for good with its folder still to go is outside Kept, and says so', () => {
    const text = listedText([{ ...base, kept: false, finishing: true, folderHeld: true }]);
    expect(section(text, /^Kept/)).toBe('');
    expect(section(text, /^Deleted for good/)).toContain('Alpha');
    expect(text).toContain('its folder is still to go');
    expect(text).not.toContain('restore');
    expect(text).not.toContain('days left');
  });

  it.each([
    ['two folders', { conflict: two }, 'two folders hold its data'],
    [
      'a live project with its id',
      { alsoLive: true, conflict: two },
      'a project with this id is registered',
    ],
    ['no data folder', { dataMissing: true }, 'its data folder is gone'],
  ])('%s: no days run, and the reason is its own', (_name, extra, reason) => {
    const text = listedText([{ ...base, ...extra }]);
    expect(text).toContain(reason);
    expect(text).not.toContain('days left');
    expect(text).not.toContain('less than a day');
  });

  it('an unreadable folder and a link say different things, and neither says two folders', () => {
    const unreadable = listedText([{ ...base, unreadable: true, conflict: two, kept: false }]);
    const linked = listedText([
      { ...base, unreadable: true, linked: true, conflict: two, kept: false },
    ]);
    expect(unreadable).toContain('no manifest Otea can read');
    expect(linked).toContain('is a link');
    for (const text of [unreadable, linked]) {
      expect(text).not.toContain('two folders');
      expect(text).not.toContain('days left');
    }
    expect(unreadable).not.toContain('is a link');
  });
});
