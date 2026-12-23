import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { OteaError } from '../core/errors.ts';

// How a device reaches Otea: through tailscale serve (HTTPS), or on the local network.
export type DeviceVia = 'tailscale' | 'lan';

// A paired phone or tablet. `hint` is the end of its token's hash, enough to tell two devices apart
// without showing anything that opens the UI. `via`: how it last reached Otea (null when it has not
// been seen since Otea began keeping it).
export type Device = {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  hint: string;
  via: DeviceVia | null;
};

type DeviceRow = {
  id: string;
  name: string;
  token_hash: string;
  paired_at: string;
  last_seen_at: string | null;
  via: string | null;
};

export const MAX_DEVICE_NAME = 60;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function toDevice(row: DeviceRow): Device {
  return {
    id: row.id,
    name: row.name,
    pairedAt: row.paired_at,
    lastSeenAt: row.last_seen_at,
    hint: row.token_hash.slice(-4),
    via: row.via === 'tailscale' || row.via === 'lan' ? row.via : null,
  };
}

export function deviceName(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim();
  if (trimmed === '' || trimmed.length > MAX_DEVICE_NAME) {
    throw new OteaError('invalid_name', `A device name has 1 to ${MAX_DEVICE_NAME} characters`);
  }
  return trimmed;
}

// Pairs a device and hands back its token, the only time it exists outside the device.
export function pairDevice(
  db: DatabaseSync,
  name: string,
  now = new Date(),
  via: DeviceVia | null = null,
): { device: Device; token: string } {
  const token = randomBytes(32).toString('base64url');
  const id = randomBytes(4).toString('hex');
  db.prepare(
    'INSERT INTO devices (id, name, token_hash, paired_at, last_seen_at, via) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, deviceName(name), hashToken(token), now.toISOString(), now.toISOString(), via);
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow;
  return { device: toDevice(row), token };
}

// Pairs a device that is paired already once more: it keeps its id (and so its notifications),
// takes the new name and a new token, and the old token opens nothing from now on.
export function repairDevice(
  db: DatabaseSync,
  id: string,
  name: string,
  now = new Date(),
  via: DeviceVia | null = null,
): { device: Device; token: string } {
  const token = randomBytes(32).toString('base64url');
  db.prepare(
    'UPDATE devices SET name = ?, token_hash = ?, paired_at = ?, last_seen_at = ?, via = coalesce(?, via) WHERE id = ?',
  ).run(deviceName(name), hashToken(token), now.toISOString(), now.toISOString(), via, id);
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
  if (!row) throw new OteaError('not_found', `No paired device ${id}`);
  return { device: toDevice(row), token };
}

// In the order they were paired: two paired in the same millisecond keep the order of their rows,
// not that of their random ids.
export function listDevices(db: DatabaseSync): Device[] {
  const rows = db.prepare('SELECT * FROM devices ORDER BY paired_at, rowid').all() as DeviceRow[];
  return rows.map(toDevice);
}

// The device a token belongs to; a revoked device's token matches nothing.
export function deviceByToken(db: DatabaseSync, token: string): Device | undefined {
  if (token === '') return undefined;
  const row = db.prepare('SELECT * FROM devices WHERE token_hash = ?').get(hashToken(token)) as
    | DeviceRow
    | undefined;
  return row ? toDevice(row) : undefined;
}

// Whether the pairing a device came in with still stands: not revoked, nor paired anew since (which
// ends its old token).
export function stillPaired(db: DatabaseSync, { id, pairedAt }: Device): boolean {
  const row = db.prepare('SELECT 1 FROM devices WHERE id = ? AND paired_at = ?').get(id, pairedAt);
  return row !== undefined;
}

export function touchDevice(
  db: DatabaseSync,
  id: string,
  now = new Date(),
  via: DeviceVia | null = null,
): void {
  db.prepare('UPDATE devices SET last_seen_at = ?, via = coalesce(?, via) WHERE id = ?').run(
    now.toISOString(),
    via,
    id,
  );
}

export function revokeDevice(db: DatabaseSync, id: string): Device {
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as DeviceRow | undefined;
  if (!row) throw new OteaError('not_found', `No paired device ${id}`);
  db.prepare('DELETE FROM devices WHERE id = ?').run(id);
  return toDevice(row);
}
