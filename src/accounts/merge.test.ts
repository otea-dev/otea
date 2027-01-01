import { describe, expect, it } from 'vitest';
import { merge, type Side } from './merge.ts';

const run = (base: unknown, first: unknown, clone: unknown, wins: Side = 'first') => {
  const conflicts: string[] = [];
  return { value: merge(base, first, clone, wins, conflicts), conflicts };
};

describe('the three-way merge', () => {
  it('takes a change made on one side, additions and deletions on both, at any depth', () => {
    const base = { model: 'a', env: { A: '1', B: '2' }, gone: true };
    const first = { model: 'b', env: { A: '1', B: '2', C: '3' }, gone: true };
    const clone = { model: 'a', env: { A: '1' }, added: 1 };
    expect(run(base, first, clone)).toEqual({
      value: { model: 'b', env: { A: '1', C: '3' }, added: 1 },
      conflicts: [],
    });
  });

  it('gives the same key changed twice to the side that wrote last, and names it', () => {
    const base = { env: { A: '1' } };
    for (const [wins, value] of [
      ['first', 'f'],
      ['clone', 'c'],
    ] as const)
      expect(run(base, { env: { A: 'f' } }, { env: { A: 'c' } }, wins)).toEqual({
        value: { env: { A: value } },
        conflicts: ['env.A'],
      });
  });

  it('keeps every permission rule either side added, and drops the ones either removed', () => {
    const base = { permissions: { allow: ['Read', 'Bash(ls)'], deny: ['Bash(rm)'] } };
    const first = { permissions: { allow: ['Read', 'Bash(git)'], deny: ['Bash(rm)', 'Web'] } };
    const clone = { permissions: { allow: ['Bash(ls)', 'Read', 'Edit'], deny: ['Bash(rm)'] } };
    expect(run(base, first, clone).value).toEqual({
      permissions: { allow: ['Read', 'Bash(git)', 'Edit'], deny: ['Bash(rm)', 'Web'] },
    });
  });

  it('matches hook groups by their matcher and keeps the hooks both sides added', () => {
    const hook = (command: string) => ({ type: 'command', command });
    const group = (matcher: string, ...commands: string[]) => ({
      matcher,
      hooks: commands.map(hook),
    });
    const base = { hooks: { PreToolUse: [group('Bash', 'a')] } };
    const first = { hooks: { PreToolUse: [group('Bash', 'a', 'b'), group('Edit', 'e')] } };
    const clone = { hooks: { PreToolUse: [group('Bash', 'a', 'c')], Stop: [group('', 's')] } };
    expect(run(base, first, clone)).toEqual({
      value: {
        hooks: {
          PreToolUse: [group('Bash', 'a', 'b', 'c'), group('Edit', 'e')],
          Stop: [group('', 's')],
        },
      },
      conflicts: [],
    });
  });

  it('keeps both of two edits of one element it cannot name', () => {
    const list = (command: string) => ({ hooks: [{ type: 'command', command }] });
    expect(run(list('a'), list('b'), list('c')).value).toEqual({
      hooks: [
        { type: 'command', command: 'b' },
        { type: 'command', command: 'c' },
      ],
    });
  });

  it('matches keybinding blocks by their context', () => {
    const block = (bindings: Record<string, string>) => [{ context: 'Chat', bindings }];
    expect(run(block({ a: '1' }), block({ a: '1', b: '2' }), block({ a: '3' })).value).toEqual(
      block({ a: '3', b: '2' }),
    );
  });

  it('keeps what one side added inside a whole key the other removed', () => {
    const base = { permissions: { deny: ['a'] }, x: 1 };
    const removed = { x: 1 };
    const added = { permissions: { deny: ['a', 'b'] }, x: 1 };
    for (const [first, clone] of [
      [removed, added],
      [added, removed],
    ])
      expect(run(base, first, clone).value).toEqual({ permissions: { deny: ['b'] }, x: 1 });
    expect(run(base, removed, base).value).toEqual(removed);
  });

  it('keeps a key named __proto__ as a key', () => {
    const parsed = (value: string) => JSON.parse(value) as unknown;
    const { value } = run({}, parsed('{"__proto__":{"a":1}}'), parsed('{"b":2}'));
    expect(JSON.stringify(value)).toBe('{"__proto__":{"a":1},"b":2}');
  });
});
