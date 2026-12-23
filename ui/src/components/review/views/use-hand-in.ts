import { useEffect, useState } from 'react';
import type { HandInItem } from '../../../../../src/core/hand-in.ts';
import { apiUrl } from '../../../base.ts';

// What Otea read of a hand-in's files (GET /api/items/:id/hand-in): the facts of each (a recording's
// frame rate, a GIF's frames) and what the person judged of it, by evidence id, over the rounds asked
// for. While a file's facts are still being made it is read again, a few times.

export type FilesOfHandIn = ReadonlyMap<number, HandInItem>;

const RETRY_MS = 2000;
const TRIES = 6;

export function useHandInFiles(
  itemId: string,
  rounds: readonly (number | undefined)[],
): FilesOfHandIn | null {
  const [files, setFiles] = useState<FilesOfHandIn | null>(null);
  const asked = rounds.filter((r): r is number => !!r && r > 0).join(',');
  useEffect(() => {
    let live = true;
    let timer = 0;
    const read = async (left: number) => {
      const lists = await Promise.all(
        asked.split(',').map(async (round) => {
          const response = await fetch(
            apiUrl(`/api/items/${encodeURIComponent(itemId)}/hand-in?round=${round}`),
            { headers: { accept: 'application/json' } },
          );
          if (!response.ok) return [];
          return ((await response.json()) as { items?: HandInItem[] }).items ?? [];
        }),
      );
      if (!live) return;
      const all = lists.flat();
      setFiles(new Map(all.map((file) => [file.evidence, file])));
      if (left > 0 && all.some((file) => file.facts?.state === 'pending')) {
        timer = window.setTimeout(() => void read(left - 1).catch(() => undefined), RETRY_MS);
      }
    };
    if (itemId && asked) void read(TRIES).catch(() => undefined);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [itemId, asked]);
  return files;
}
