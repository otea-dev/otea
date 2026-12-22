import { useEffect, useState } from 'react';
import { useFileUrl } from '../../evidence-files.ts';
import type { Evidence } from '../../types.ts';

// The text of one file of a hand-in and of the file it replaced, asked for together and kept: a
// file never changes under its address, so it is fetched once for the page.
const kept = new Map<string, Promise<string>>();

function fetchText(url: string): Promise<string> {
  let hit = kept.get(url);
  if (!hit) {
    hit = fetch(url).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    });
    hit.catch(() => kept.delete(url));
    kept.set(url, hit);
  }
  return hit;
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
