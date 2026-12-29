// A passkey in software, for the tests: an ES256 key that answers a registration and a sign-in
// with the bytes a browser would send, so the service's verification runs with nothing replaced.

import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

// Only the shapes of CBOR that WebAuthn needs.
function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
}

type Cbor = number | string | Buffer | Map<Cbor, Cbor>;

function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') {
    return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  }
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flat().map(cbor)]);
}

export interface Wishes {
  rpID?: string;
  origin?: string;
  // Whether it checked who holds it (a PIN, a fingerprint).
  userVerified?: boolean;
}

export function authenticator(defaults: { rpID: string; origin: string }) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = randomBytes(32);
  const id = credentialId.toString('base64url');
  let counter = 0;

  const authData = (flags: number, wishes: Wishes, attested: Buffer = Buffer.alloc(0)) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    // User present, and verified unless told otherwise.
    const all = flags | 0x01 | (wishes.userVerified === false ? 0 : 0x04);
    const rp = sha256(wishes.rpID ?? defaults.rpID);
    return Buffer.concat([rp, Buffer.from([all]), count, attested]);
  };
  const clientData = (type: string, challenge: string, wishes: Wishes) =>
    Buffer.from(
      JSON.stringify({
        type,
        challenge,
        origin: wishes.origin ?? defaults.origin,
        crossOrigin: false,
      }),
    );
  const answerOf = (response: Record<string, unknown>) => ({
    id,
    rawId: id,
    type: 'public-key',
    response,
    clientExtensionResults: {},
  });

  return {
    id,
    register({ challenge }: { challenge: string }, wishes: Wishes = {}) {
      const jwk = publicKey.export({ format: 'jwk' });
      const cose = cbor(
        new Map<Cbor, Cbor>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x as string, 'base64url')],
          [-3, Buffer.from(jwk.y as string, 'base64url')],
        ]),
      );
      const length = Buffer.from([0, credentialId.length]);
      const attested = Buffer.concat([Buffer.alloc(16), length, credentialId, cose]);
      const attestation = cbor(
        new Map<Cbor, Cbor>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData(0x40, wishes, attested)],
        ]),
      );
      return answerOf({
        clientDataJSON: clientData('webauthn.create', challenge, wishes).toString('base64url'),
        attestationObject: attestation.toString('base64url'),
        transports: ['internal'],
      });
    },
    // The signature counter goes up each time, unless one is given.
    assert({ challenge }: { challenge: string }, wishes: Wishes & { count?: number } = {}) {
      counter = wishes.count ?? counter + 1;
      const data = authData(0, wishes);
      const client = clientData('webauthn.get', challenge, wishes);
      const signature = sign('sha256', Buffer.concat([data, sha256(client)]), privateKey);
      return answerOf({
        clientDataJSON: client.toString('base64url'),
        authenticatorData: data.toString('base64url'),
        signature: signature.toString('base64url'),
      });
    },
  };
}

export type Authenticator = ReturnType<typeof authenticator>;
