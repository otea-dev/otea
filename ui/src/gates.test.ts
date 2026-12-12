import { describe, expect, it } from 'vitest';
import { externalUrl, externalUrls, gateRows } from './gates.ts';
import type { TypeView } from './types.ts';

const repoTask = {
  name: 'repo_task',
  label: 'Repo task',
  initial: 'proposed',
  states: [],
  fields: [],
  layout: { header: [], evidence: [], body: [], side: [], row: [], phone: [], intake: [] },
  gates: { push: ['implementing', 'revising'], merge: ['approved'] },
} as TypeView;

describe('gateRows', () => {
  it('reads each gated action from the state, with the states that allow it', () => {
    expect(gateRows(repoTask, 'implementing')).toEqual([
      { action: 'push', allowed: true, states: ['implementing', 'revising'] },
      { action: 'merge', allowed: false, states: ['approved'] },
    ]);
    expect(gateRows(repoTask, 'approved').map(({ allowed }) => allowed)).toEqual([false, true]);
  });

  it('takes the verdicts the server sent over its own reading', () => {
    expect(gateRows(repoTask, 'proposed', { push: true, merge: false })[0]?.allowed).toBe(true);
  });

  it('has no rows for a type without gates', () => {
    expect(gateRows({ ...repoTask, gates: undefined } as unknown as TypeView, 'x')).toEqual([]);
    expect(gateRows(undefined, 'x')).toEqual([]);
  });
});

describe('externalUrls', () => {
  it('reads each address of a value written one per line, or split by spaces or commas', () => {
    expect(externalUrls('https://a.dev/x\nhttps://b.dev/y, https://c.dev')).toEqual([
      'https://a.dev/x',
      'https://b.dev/y',
      'https://c.dev/',
    ]);
    expect(externalUrls('https://a.dev/x')).toEqual(['https://a.dev/x']);
  });

  it('takes nothing when any part of the value is not a web address', () => {
    expect(externalUrls('https://a.dev/x\nsee the docs')).toBeUndefined();
    expect(externalUrls('https://a.dev/x javascript:alert(1)')).toBeUndefined();
    expect(externalUrls('')).toBeUndefined();
    expect(externalUrls('#482')).toBeUndefined();
  });
});

describe('externalUrl', () => {
  it('links a web address and leaves anything else as text', () => {
    expect(externalUrl('https://github.com/acme/api/pull/482')).toBe(
      'https://github.com/acme/api/pull/482',
    );
    expect(externalUrl('#482')).toBeUndefined();
    expect(externalUrl('javascript:alert(1)')).toBeUndefined();
  });
});
