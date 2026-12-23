import { useEffect, useState } from 'react';
import { decodeText } from '../../../../src/core/diff.ts';
import { useFileUrl } from '../../evidence-files.ts';
import type { Evidence } from '../../types.ts';

// The text of one file of a hand-in and of the file it replaced, asked for together. A file never
// changes under its address, so the last ones read are kept, up to a size: a hand-in of large files
// never holds them all at once.
const KEPT = 32 * 1024 * 1024;
const kept = new Map<string, { text: Promise<string>; size: number }>();

function trim() {
  let total = 0;
  for (const one of kept.values()) total += one.size;
  for (const [url, one] of kept) {
    if (total <= KEPT || kept.size <= 1) return;
    kept.delete(url);
    total -= one.size;
  }
}

function fetchText(url: string): Promise<string> {
  const hit = kept.get(url);
  if (hit) {
    kept.delete(url);
    kept.set(url, hit);
    return hit.text;
  }
  const entry = { size: 0, text: Promise.resolve('') };
  entry.text = fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(String(r.status));
    // By its bytes: a file PowerShell wrote is UTF-16 and reads as such.
    const text = decodeText(new Uint8Array(await r.arrayBuffer()));
    entry.size = text.length;
    trim();
    return text;
  });
  entry.text.catch(() => kept.delete(url));
  kept.set(url, entry);
  return entry.text;
}

// The most of a text file the review draws. Past it the page stops for seconds at a time (20 MB of
// Markdown held a desk for two and a half minutes, and four such files closed a phone's tab), so it
// is not asked for: the view says so and offers the whole file. JSON, prose and a diagram are worked
// out whole before anything shows, and bear less than a table or a source file.
const WHOLE = /\.(json|md|markdown|mmd|mermaid)$/i;
export const drawLimit = (filename: string): number =>
  WHOLE.test(filename) ? 512 * 1024 : 2 * 1024 * 1024;

export type Texts =
  // One of the two is past the limit.
  | { status: 'large' }
  | { status: 'loading' }
  | { status: 'failed'; retry: () => void }
  | { status: 'ready'; after: string; before: string | undefined };

const LARGE: Texts = { status: 'large' };

export function useTexts(after: Evidence, before: Evidence | undefined): Texts {
  const fileUrl = useFileUrl();
  const [state, setState] = useState<Texts>({ status: 'loading' });
  const [tries, setTries] = useState(0);
  const limit = drawLimit(after.filename);
  const large = after.size > limit || (before?.size ?? 0) > limit;
  const a = fileUrl(after);
  const b = before ? fileUrl(before) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` only asks again
  useEffect(() => {
    if (large) return;
    let live = true;
    setState({ status: 'loading' });
    Promise.all([fetchText(a), b ? fetchText(b) : Promise.resolve(undefined)]).then(
      ([now, was]) => live && setState({ status: 'ready', after: now, before: was }),
      () =>
        live &&
        setState({
          status: 'failed',
          retry: () => setTries((n) => n + 1),
        }),
    );
    return () => {
      live = false;
    };
  }, [a, b, tries, large]);
  return large ? LARGE : state;
}

// The bytes of a file, for the viewers that read them (a PDF).
export async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.arrayBuffer();
}
