import { expect, it } from 'vitest';
import { GUIDE_KINDS } from '../../../src/core/diagram-guide.ts';
import { KINDS } from './kinds.ts';

it('the guide offers agents every kind the canvas draws, and no other', () => {
  expect([...GUIDE_KINDS].sort()).toEqual(Object.keys(KINDS).sort());
});
