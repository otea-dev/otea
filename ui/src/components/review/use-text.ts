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

export type Texts =
  | { status: 'loading' }
  | { status: 'failed'; retry: () => void }
  | { status: 'ready'; after: string; before: string | undefined };

export function useTexts(after: Evidence, before: Evidence | undefined): Texts {
  const fileUrl = useFileUrl();
  const [state, setState] = useState<Texts>({ status: 'loading' });
  const [tries, setTries] = useState(0);
  const a = fileUrl(after);
  const b = before ? fileUrl(before) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` only asks again
  useEffect(() => {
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
  }, [a, b, tries]);
  return state;
}

// The bytes of a file, for the viewers that read them (a PDF).
export async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.arrayBuffer();
}
