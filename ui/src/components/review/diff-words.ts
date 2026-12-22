import { shareWord } from '../viewer/diff.ts';
import { rv } from './words.ts';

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
};

// What the difference of two captures found, in words that are true of it: two files whose bytes
// differ are never «the same», what went counts as what came, and a capture compared smaller than
// it is says so.
export function diffWords(found: Found): string {
  const parts = [
    found.zones === 0
      ? rv(found.sameBytes ? 'diff.none' : 'diff.nothingSeen')
      : rv('diff.zones', { count: found.zones }),
  ];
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
