import { shareWord } from '../viewer/diff.ts';
import { rv } from './words.ts';

// What the difference of two captures found, in words that are true of it: two files whose bytes
// differ are never «the same», what went counts as what came, and a capture compared smaller than
// it is says so.
export function diffWords(
  found: {
    changed: number;
    total: number;
    zones: number;
    // Rows that came and went, in the capture's own pixels.
    inserted: number;
    removed: number;
    // How much of its size it was compared at (1: all of it).
    scale: number;
    sameBytes: boolean;
  },
  decimal: string,
): string {
  const nothing = found.changed === 0 && found.inserted === 0 && found.removed === 0;
  const parts = nothing
    ? [rv(found.sameBytes ? 'diff.none' : 'diff.nothingSeen')]
    : [
        found.changed > 0
          ? rv('diff.share', { share: shareWord(found.changed, found.total, decimal) })
          : '',
        rv('diff.zones', { count: found.zones }),
        found.inserted > 0 ? rv('diff.inserted', { px: Math.round(found.inserted) }) : '',
        found.removed > 0 ? rv('diff.removed', { px: Math.round(found.removed) }) : '',
      ];
  if (found.scale < 1)
    parts.push(rv('diff.shrunk', { n: Math.max(1, Math.floor(found.scale * 100)) }));
  return parts.filter(Boolean).join(' · ');
}
