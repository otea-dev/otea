// The setup code: what lets one device register its passkey. The owner makes it with
// `node admin.ts access-code`; only its hash is kept, for half an hour, and one registration uses
// it up.

import { sha256 } from './invitation.ts';

export const ACCESS_CODE_MS = 30 * 60_000;
// 32 symbols, so a random byte picks one without bias. No I, L, O or U.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// 130 bits.
const LENGTH = 26;

export async function mintAccessCode() {
  const plain = Array.from(
    crypto.getRandomValues(new Uint8Array(LENGTH)),
    (byte) => ALPHABET[byte % 32],
  ).join('');
  return { code: plain.match(/.{1,4}/g)?.join('-') as string, hash: await sha256(plain) };
}

// The hash of a code as it was typed or pasted, or nothing when it cannot be one.
export async function accessCodeHash(typed: unknown): Promise<string | undefined> {
  if (typeof typed !== 'string' || typed.length > 100) return undefined;
  const plain = typed
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1');
  return new RegExp(`^[${ALPHABET}]{${LENGTH}}$`).test(plain) ? sha256(plain) : undefined;
}
