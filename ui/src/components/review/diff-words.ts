import { shareWord } from '../viewer/diff.ts';
import type { Alike } from './alike.ts';
import { rv } from './words.ts';

// Why nothing is marked between two captures, said instead of what was found.
export const alikeWords = (alike: Alike): string =>
  alike.why === 'width'
    ? rv('diff.unlikeWidth', { before: alike.before, after: alike.after })
    : rv('diff.unlikeMost');

type Found = {
  changed: number;
  total: number;
  zones: number;
  // Rows that came and went, in the capture's own pixels.
  inserted: number;
  removed: number;
  // How much of its size it was compared at (1: all of it).
  scale: number;
  sameBytes: boolean;
  // Something changed that no outline could bound, or nothing did but its place.
  unbounded?: boolean;
  moved?: boolean;
  // Some pixels differ that were judged too small to mark.
  faint?: boolean;
};

// What the difference of two captures found, in words that are true of it: two files whose bytes
// differ are never «the same», what went counts as what came, and a capture compared smaller than
// it is says so.
export function diffWords(found: Found): string {
  const none = () => {
    if (found.unbounded) return rv('diff.unbounded');
    if (found.sameBytes) return rv('diff.none');
    if (found.moved) return rv('diff.moved');
    // The last guard: rows that came or went are a change, whatever was outlined.
    if (found.inserted > 0 || found.removed > 0) return rv('diff.bands');
    return rv(found.faint ? 'diff.faint' : 'diff.nothingSeen');
  };
  const parts = [found.zones === 0 ? none() : rv('diff.zones', { count: found.zones })];
  if (found.zones > 0 && found.unbounded) parts.push(rv('diff.more'));
  else if (found.faint && !found.unbounded && (found.zones > 0 || found.moved))
    parts.push(rv('diff.faintMore'));
  if (found.scale < 1)
    parts.push(rv('diff.shrunk', { n: Math.max(1, Math.floor(found.scale * 100)) }));
  return parts.join(' · ');
}

// The figures behind those words, for who wants them: how much of it, and the bands that came and
// went, in pixels.
export function diffDetail(found: Found, decimal: string): string {
  return [
    found.changed > 0
      ? rv('diff.share', { share: shareWord(found.changed, found.total, decimal) })
      : '',
    found.inserted > 0 ? rv('diff.inserted', { px: Math.round(found.inserted) }) : '',
    found.removed > 0 ? rv('diff.removed', { px: Math.round(found.removed) }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
