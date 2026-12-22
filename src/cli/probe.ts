import { randomBytes } from 'node:crypto';
import { sameToken, serverProof } from '../server/token.ts';

// 'ours': the server there holds this home's key; 'other': it holds another one (another home's);
// 'unproven': something answers that shows no proof (another program, or an older Otea); 'slow':
// something holds the port but did not answer in time (or answered with a server error), so it may
// still be a busy Otea server; 'down': nothing answers there.
export type Probe = 'ours' | 'other' | 'unproven' | 'down' | 'slow';

// How long a probe waits for an answer. OTEA_PROBE_TIMEOUT_MS may shorten it (a test that probes a
// server that never answers need not wait the whole of it each time), never lengthen it. A shorter
// wait only reads more servers as 'slow', which keeps their record and ends nothing.
export const PROBE_TIMEOUT_MS = 2000;
const MIN_PROBE_TIMEOUT_MS = 200;
export function probeTimeoutOf(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const given = env.OTEA_PROBE_TIMEOUT_MS ? Number(env.OTEA_PROBE_TIMEOUT_MS) : Number.NaN;
  return Number.isFinite(given)
    ? Math.min(PROBE_TIMEOUT_MS, Math.max(MIN_PROBE_TIMEOUT_MS, given))
    : PROBE_TIMEOUT_MS;
}

// Whether the server on `port` is this Otea home's. The key is never sent: the server is asked to
// show it holds it, over a nonce of this call's own.
export async function probeServer(port: number, token: string): Promise<Probe> {
  const nonce = randomBytes(32).toString('base64url');
  try {
    const response = await fetch(`http://127.0.0.1:${port}/auth/proof?nonce=${nonce}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(probeTimeoutOf()),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return response.status >= 500 ? 'slow' : 'unproven';
    }
    const said = await response.text();
    let proof: unknown;
    try {
      proof = (JSON.parse(said) as { proof?: unknown } | null)?.proof;
    } catch {
      return 'unproven';
    }
    if (typeof proof !== 'string') return 'unproven';
    return sameToken(proof, serverProof(token, port, nonce)) ? 'ours' : 'other';
  } catch (error) {
    // A refused connection is a definite no; a timeout or a reset is not.
    const code = (error as { cause?: { code?: string } }).cause?.code;
    return code === 'ECONNREFUSED' ? 'down' : 'slow';
  }
}
