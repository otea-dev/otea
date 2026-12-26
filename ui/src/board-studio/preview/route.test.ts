import { describe, expect, it } from 'vitest';
import { roundsOf } from '../../../../src/core/board/engine.ts';
import { creatures } from '../../../../src/core/board/testing.ts';
import { definitionRoute } from './route.ts';

const words = { done: 'Hecho', dip: (n: number) => `ronda ${n} · devuelto` };

describe('definitionRoute', () => {
  it('lays each step on its doer’s lane, a review by the other side as a visit, Hecho on the trunk', () => {
    const route = definitionRoute(creatures(), { step: 'sconcept', phase: 'doing' }, [], words);
    expect(route.steps).toEqual([
      { name: 'sconcept', lane: 'ag' },
      { name: 'sconcept:review', lane: 'you' },
      { name: 'sanimate', lane: 'ag' },
      { name: 'spolish', lane: 'you' },
      { name: 'done', lane: 'none' },
    ]);
    expect(route.words).toEqual(['Concepto', '', 'Animar', 'Pulir', 'Hecho']);
    expect(route.ci).toBe(0);
    expect(route.lane).toBe('ag');
  });

  it('puts the node on the visit while you review, and at Hecho once closed', () => {
    const review = definitionRoute(creatures(), { step: 'sconcept', phase: 'review' }, [], words);
    expect([review.ci, review.lane]).toEqual([1, 'you']);
    const done = definitionRoute(creatures(), 'done', [], words);
    expect([done.ci, done.lane]).toEqual([4, 'none']);
  });

  it('keeps an agent review on the agents’ lane at its step', () => {
    const review = definitionRoute(creatures(), { step: 'sanimate', phase: 'review' }, [], words);
    expect([review.ci, review.lane]).toEqual([2, 'ag']);
  });

  it('draws each send-back as a dip at the review it came from', () => {
    const def = creatures();
    const rounds = roundsOf(def, 'sconcept', 't0', [
      { from: 'sconcept', to: 'sconcept__review', at: 't1' },
      { from: 'sconcept__review', to: 'sconcept', at: 't2' },
      { from: 'sconcept', to: 'sconcept__review', at: 't3' },
      { from: 'sconcept__review', to: 'sanimate', at: 't4' },
      { from: 'sanimate', to: 'sanimate__review', at: 't5' },
      { from: 'sanimate__review', to: 'sconcept', at: 't6' },
    ]);
    const route = definitionRoute(def, { step: 'sconcept', phase: 'doing' }, rounds.dips, words);
    expect(route.dips).toEqual([
      { at: 1, label: 'ronda 1 · devuelto' },
      { at: 2, label: 'ronda 1 · devuelto' },
    ]);
  });

  it('says a send-back of a Done item was redone, not that it stands sent back', () => {
    const def = creatures();
    const rounds = roundsOf(def, 'sconcept', 't0', [
      { from: 'sconcept', to: 'sconcept__review', at: 't1' },
      { from: 'sconcept__review', to: 'sconcept', at: 't2' },
    ]);
    const redone = { ...words, redone: (n: number) => `ronda ${n} · devuelta y rehecha` };
    const done = definitionRoute(def, 'done', rounds.dips, redone);
    expect(done.dips).toEqual([{ at: 1, label: 'ronda 1 · devuelta y rehecha' }]);
    const open = definitionRoute(def, { step: 'sconcept', phase: 'doing' }, rounds.dips, redone);
    expect(open.dips).toEqual([{ at: 1, label: 'ronda 1 · devuelto' }]);
  });

  it('counts only send-backs as send-backs, not a return after an approval', () => {
    const def = creatures();
    const dips = [
      { from: 'sconcept', at: 't1', bounced: true as const },
      { from: 'sconcept', at: 't2' },
    ];
    const route = definitionRoute(def, { step: 'sconcept', phase: 'doing' }, dips, {
      ...words,
      bounce: (n) => `vuelta ${n}`,
    });
    expect(route.dips.map((d) => d.label)).toEqual(['vuelta 1', 'ronda 1 · devuelto']);
  });
});
