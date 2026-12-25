import { describe, expect, it } from 'vitest';
import type { LiveTurn } from '../../src/core/assistant-link.ts';
import { type Live, liveAfter } from './live.ts';

const turn: LiveTurn = { id: 't1', answers: [4], since: '2026-12-23T10:00:00.000Z', text: '' };
const heardOf = (...events: Parameters<typeof liveAfter>[1][]): Live =>
  events.reduce(liveAfter, { turn: null } as Live);

describe('what the assistant is writing now', () => {
  it('joins the words, says what it does and stops saying it', () => {
    const live = heardOf(
      { type: 'begun', turn },
      { type: 'doing', turn: 't1', doing: 'npm test' },
      { type: 'text', turn: 't1', text: 'Todo ' },
      { type: 'text', turn: 't1', text: 'pasa.' },
    );
    expect(live.turn).toMatchObject({ text: 'Todo pasa.', doing: 'npm test' });
    expect(liveAfter(live, { type: 'doing', turn: 't1', doing: null }).turn).not.toHaveProperty(
      'doing',
    );
  });

  it('keeps the words of an ended turn until the page settles it, with the message they are', () => {
    const live = heardOf(
      { type: 'begun', turn },
      { type: 'text', turn: 't1', text: 'Hecho.' },
      { type: 'doing', turn: 't1', doing: 'git push' },
      { type: 'done', turn: 't1', message: 9, stopped: true },
    );
    expect(live).toEqual({
      turn: { ...turn, text: 'Hecho.' },
      over: { message: 9, stopped: true },
    });
  });

  it('takes the line said before a command out of the words, until words take its place or give it back', () => {
    const live = heardOf(
      { type: 'begun', turn },
      { type: 'text', turn: 't1', text: 'Voy a mirar.' },
      { type: 'aside', turn: 't1', text: '', line: 'Voy a mirar.' },
    );
    expect(live.turn).toEqual({ ...turn, line: 'Voy a mirar.' });
    expect(liveAfter(live, { type: 'text', turn: 't1', text: 'Hay dos.' }).turn).toEqual({
      ...turn,
      text: 'Hay dos.',
    });
    expect(liveAfter(live, { type: 'aside', turn: 't1', text: 'Voy a mirar.' }).turn).toEqual({
      ...turn,
      text: 'Voy a mirar.',
    });
  });

  it('takes nothing of another turn, and a page that arrives in the middle gets what was written', () => {
    const half = { ...turn, text: 'La mitad' };
    const live = heardOf({ type: 'now', turn: half });
    expect(liveAfter(live, { type: 'text', turn: 't0', text: 'viejo' })).toBe(live);
    expect(live).toEqual({ turn: half });
    expect(liveAfter(live, { type: 'now', turn: null })).toEqual({ turn: null });
  });
});
