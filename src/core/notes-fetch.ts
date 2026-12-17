// The words of a newer version, from its GitHub Release (`whats-new.json`, put there by desktop.yml)
// before the app updates. What comes from the network is data: read with a time and a size limit,
// then by the one reading of the fixed shape (whats-new.ts); never HTML, never passed on unchecked.
import { LIMITS, type Read, readNotes, VERSION } from './whats-new.ts';

const TIMEOUT_MS = 8_000;

export const notesUrl = (version: string): string =>
  `https://github.com/otea-dev/otea/releases/download/v${version}/whats-new.json`;

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export async function fetchNotes(fetchIt: Fetch, version: string): Promise<Read> {
  if (!VERSION.test(version)) return { ok: false, reason: 'not a version' };
  try {
    const response = await fetchIt(notesUrl(version), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return { ok: false, reason: `answered ${response.status}` };
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > LIMITS.bytes) return { ok: false, reason: 'too big' };
    // Read no further than the limit allows: a text that goes on is no text of ours.
    const reader = response.body?.getReader();
    if (!reader) return { ok: false, reason: 'no body' };
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMITS.bytes) {
        await reader.cancel();
        return { ok: false, reason: 'too big' };
      }
      chunks.push(value);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return readNotes(text, version);
  } catch {
    return { ok: false, reason: 'not reached' };
  }
}
