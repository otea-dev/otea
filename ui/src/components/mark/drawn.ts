import type { PictureMarks } from '../../../../src/core/marks.ts';
import { burned, markingOf } from './marks.ts';

// A picture marked after it was stored has no numbers on it: they are drawn here over a copy, so
// the person sees it as one marked before it was sent. Where it cannot be drawn, the picture shows
// as stored, its notes listed under it.

// By the picture and its marks; null: being drawn, or not to be drawn here.
const copies = new Map<string, string | null>();
const watchers = new Set<() => void>();
let version = 0;

export const watchDrawn = (on: () => void): (() => void) => {
  watchers.add(on);
  return () => {
    watchers.delete(on);
  };
};
export const drawnVersion = (): number => version;

async function draw(key: string, url: string, name: string, marks: PictureMarks): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) return;
    const file = new File([await response.blob()], name);
    const marked = { name, marking: markingOf(marks), before: 0 };
    copies.set(key, URL.createObjectURL(await burned(file, name, marked, true)));
    version += 1;
    for (const on of watchers) on();
  } catch {
    // Left as stored.
  }
}

export function drawnUrl(
  url: string,
  { filename, marks }: { filename: string; marks?: PictureMarks },
): string {
  if (!marks?.over) return url;
  const key = `${url}\n${JSON.stringify(marks.marks)}`;
  const copy = copies.get(key);
  if (copy === undefined) {
    copies.set(key, null);
    void draw(key, url, filename, marks);
  }
  return copy ?? url;
}
