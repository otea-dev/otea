// An invitation code: 26 random symbols (130 bits) and 2 check symbols, in groups of 4.
// The symbols are Crockford's base 32, which has no I, L, O or U. The check is the 26 symbols,
// read as one number, modulo the prime 1021: it catches any one wrong symbol and any two
// neighbours swapped, so a typing error is told apart from a code that is not accepted.

const SYMBOLS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SECRET_LENGTH = 26;
const LENGTH = SECRET_LENGTH + 2;

function checkOf(secret: string): string {
  let rest = 0;
  for (const symbol of secret) rest = (rest * 32 + SYMBOLS.indexOf(symbol)) % 1021;
  return `${SYMBOLS[rest >> 5]}${SYMBOLS[rest & 31]}`;
}

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SECRET_LENGTH));
  // 256 is a multiple of 32: the five low bits of a random byte are as random.
  const secret = Array.from(bytes, (byte) => SYMBOLS[byte & 31]).join('');
  return `${secret}${checkOf(secret)}`.replace(/(.{4})(?=.)/g, '$1-');
}

// The code as it was made, from what a person typed; undefined when it cannot be one.
export function readCode(typed: string): string | undefined {
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1');
  if (code.length !== LENGTH || [...code].some((symbol) => !SYMBOLS.includes(symbol))) return;
  const secret = code.slice(0, SECRET_LENGTH);
  return checkOf(secret) === code.slice(SECRET_LENGTH) ? code : undefined;
}

export async function sha256(of: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = typeof of === 'string' ? new TextEncoder().encode(of) : of;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
