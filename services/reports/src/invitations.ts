// What makes an invitation, the same for the panel and for admin.ts.

import { newCode, readCode, sha256 } from './invitation.ts';

// The name goes into a label of an issue: no quotes, no commas, no @.
export const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

// The code is shown once; only the hash is kept.
export async function mint(): Promise<{ code: string; hash: string }> {
  const code = newCode();
  return { code, hash: await sha256(readCode(code) as string) };
}
