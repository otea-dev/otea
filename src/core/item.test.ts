import { describe, expect, it } from 'vitest';
import { parseItemId, prefixFor } from './item.ts';

describe('prefixFor', () => {
  it.each([
    ['tasks', 'TASKS'],
    ['bug-reports', 'BUGREPORTS'],
    ['Q3 reviews!', 'Q3REVIEWS'],
  ])('derives %s -> %s', (name, prefix) => {
    expect(prefixFor(name)).toBe(prefix);
  });

  it('fails with invalid_name when nothing alphanumeric remains', () => {
    expect(() => prefixFor('--')).toThrow(expect.objectContaining({ code: 'invalid_name' }));
  });
});

describe('item ids', () => {
  it('parses an id back', () => {
    expect(parseItemId('TASKS-7')).toEqual({ prefix: 'TASKS', seq: 7 });
  });

  it.each(['TASKS', 'tasks-1', 'TASKS-', 'TASKS-0', 'TASKS-01', 'TA-SKS-1'])(
    'rejects %s with invalid_id',
    (id) => {
      expect(() => parseItemId(id)).toThrow(expect.objectContaining({ code: 'invalid_id' }));
    },
  );
});

describe('the name otea', () => {
  it('names no agent: no agent can sign as Otea', async () => {
    const { isAgentName, assertAgentName, agentActor } = await import('./item.ts');
    expect(isAgentName('otea')).toBe(false);
    expect(() => assertAgentName('otea')).toThrow(
      expect.objectContaining({ code: 'invalid_agent_name' }),
    );
    expect(() => agentActor('otea', 'give --as <name>')).toThrow(
      expect.objectContaining({ code: 'invalid_agent_name' }),
    );
    // A name that only starts with it is a name like any other.
    expect(isAgentName('otea-b')).toBe(true);
  });
});
