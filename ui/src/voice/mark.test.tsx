// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStrip, type StripKind } from './strip.ts';

// Red is said of one thing only, «the microphone is on»: the strip's dot, on the real strip, matched
// against the stylesheet's own rules.

const rules = [
  ...readFileSync(join(import.meta.dirname, '../styles/voice.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/([^{}]+)\{([^{}]*)\}/g),
].map(([, selector = '', body = '']) => ({ selector: selector.trim(), body }));
const reds = rules.filter(({ body }) => /var\(--(rec|warn)\)/.test(body));
const beats = rules.filter(({ body }) => /animation:[^;]*vc-beat/.test(body));

afterEach(() => {
  document.body.innerHTML = '';
});

function markWhile(kind: StripKind): Element {
  document.body.innerHTML = '<div><textarea></textarea></div>';
  const box = document.querySelector('textarea');
  openStrip({ surface: () => box, stop: () => undefined }).say(kind, null);
  const mark = document.querySelector('.vc-strip:not([data-leaving]) .vc-mark');
  if (!mark) throw new Error('no dot');
  return mark;
}

describe('the recording dot', () => {
  it.each(['loading', 'listening'] as const)('is red and beats while %s', (kind) => {
    const mark = markWhile(kind);

    expect(reds.some(({ selector }) => mark.matches(selector))).toBe(true);
    expect(beats.some(({ selector }) => mark.matches(selector))).toBe(true);
  });

  it.each(['preparing', 'finishing', 'say'] as const)(
    'is neither red nor beating while %s: the microphone is off',
    (kind) => {
      const mark = markWhile(kind);

      expect(reds.filter(({ selector }) => mark.matches(selector))).toEqual([]);
      expect(beats.filter(({ selector }) => mark.matches(selector))).toEqual([]);
    },
  );
});
