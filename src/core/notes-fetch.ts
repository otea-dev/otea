// The words of a newer version, from its GitHub Release (`whats-new.json`, put there by desktop.yml)
// before the app updates, and which versions have a release. What comes from the network is data:
// read with a time and a size limit, then by the one reading of the fixed shape (whats-new.ts);
// never HTML, never passed on unchecked.
import { LIMITS, type Read, readNotes, VERSION } from './whats-new.ts';

const TIMEOUT_MS = 8_000;

export const notesUrl = (version: string): string =>
  `https://github.com/otea-dev/otea/releases/download/v${version}/whats-new.json`;

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

// Reads no further than the limit allows: a text that goes on is no text of ours.
async function readWithin(
  response: Response,
  limit: number,
): Promise<{ text: string } | { reason: string }> {
  if (!response.ok) return { reason: `answered ${response.status}` };
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > limit) return { reason: 'too big' };
  const reader = response.body?.getReader();
  if (!reader) return { reason: 'no body' };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return { reason: 'too big' };
    }
    chunks.push(value);
  }
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) };
}

export async function fetchNotes(fetchIt: Fetch, version: string): Promise<Read> {
  if (!VERSION.test(version)) return { ok: false, reason: 'not a version' };
  try {
    const response = await fetchIt(notesUrl(version), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const read = await readWithin(response, LIMITS.bytes);
    return 'text' in read ? readNotes(read.text, version) : { ok: false, reason: read.reason };
  } catch {
    return { ok: false, reason: 'not reached' };
  }
}

// The releases' feed, the one electron-updater reads too: the last ten, drafts never among them.
export const RELEASES_FEED = 'https://github.com/otea-dev/otea/releases.atom';
// It carries the text of each release.
const FEED_BYTES = 2_000_000;

// The versions that have a release, as the feed lists them; undefined when it cannot be known.
export async function fetchVersions(fetchIt: Fetch): Promise<string[] | undefined> {
  try {
    const response = await fetchIt(RELEASES_FEED, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const read = await readWithin(response, FEED_BYTES);
    if (!('text' in read)) return undefined;
    const tags = read.text.matchAll(/\/releases\/tag\/v(\d+\.\d+\.\d+)"/g);
    const versions = [...new Set([...tags].map((tag) => tag[1] as string))];
    return versions.length > 0 ? versions : undefined;
  } catch {
    return undefined;
  }
}
