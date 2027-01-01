import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from './database.ts';
import { insertAccount, MACHINE_MIGRATIONS, migrateMachine } from './machine.ts';
import { applyMigrations } from './migrations.ts';

describe('the machine database', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => db.close());

  // The accounts table is added without a version of its own: a higher one would make an older
  // `otea` on the PATH refuse the whole file (its devices, its phone, its guide).
  it('keeps the accounts without raising the schema version, one per name whatever its case', () => {
    migrateMachine(db);
    migrateMachine(db);
    const row = { id: 'a1', harness: 'claude', name: 'Work', added_at: 't' };

    expect(insertAccount(db, row)).toBe(true);
    expect(insertAccount(db, { ...row, id: 'a2', name: 'work' })).toBe(false);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({
      user_version: MACHINE_MIGRATIONS.length,
    });
  });

  // The assistant was "the secretary" while 0.8 was built: a device keeps the choice it made for
  // the two notice switches under the new names.
  it('keeps a device’s assistant notice switches when they were stored under the old word', () => {
    applyMigrations(db, MACHINE_MIGRATIONS.slice(0, -3));
    db.exec(`
      INSERT INTO notify_targets (id, lang, prefs, created_at) VALUES
        ('desktop', 'es', '{"turn":true,"secretary_reply":false,"secretary_offline":true}', 't'),
        ('other', 'en', '{"turn":true,"assistant_reply":false}', 't');
    `);

    applyMigrations(db, MACHINE_MIGRATIONS);

    expect(db.prepare('SELECT id, prefs FROM notify_targets ORDER BY id').all()).toEqual([
      { id: 'desktop', prefs: '{"turn":true,"assistant_reply":false,"assistant_offline":true}' },
      { id: 'other', prefs: '{"turn":true,"assistant_reply":false}' },
    ]);
  });
});
