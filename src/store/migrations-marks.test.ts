import { describe, expect, it } from 'vitest';
import { openDatabase } from './database.ts';
import { MIGRATIONS, migrate } from './migrations.ts';

// The migration that keeps the person's marks with a file only adds a column: over a database the
// version before made, with files attached everywhere, every row reads the same afterwards and
// none is marked. Found by what it adds, never by its number.
const TABLES = ['evidence', 'conversation_attachments', 'bandeja_attachments'] as const;
const AT = '2026-12-01T10:00:00.000Z';

describe('the migration that adds marks', () => {
  it('adds an empty column and rewrites no row', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('ADD COLUMN marks'));
    expect(before).toBeGreaterThan(0);
    const db = openDatabase(':memory:');
    migrate(db, before);
    db.exec(`
      INSERT INTO collections (name, prefix, next_seq, preset, preset_version)
        VALUES ('tasks', 'TAS', 2, 'tasks', 1);
      INSERT INTO items (id, collection, seq, title, state, created_at, updated_at, created_by_kind,
          created_by_name, type)
        VALUES ('TAS-1', 'tasks', 1, 'Old', 'open', '${AT}', '${AT}', 'human', 'p', 'task');
      INSERT INTO evidence (id, item_id, role, kind, filename, content_type, size, sha256, caption,
          created_at, actor_kind, actor_name, channel, module)
        VALUES (1, 'TAS-1', 'single', 'image', 'a.png', 'image/png', 10, 'aa', 'as it was', '${AT}',
          'human', 'p', 'ui', NULL);
      INSERT INTO conversation_messages (id, author, author_name, text, at, root)
        VALUES (1, 'person', 'p', 'Look', '${AT}', 1);
      INSERT INTO conversation_attachments (id, message_id, filename, content_type, kind, size, sha256)
        VALUES (1, 1, 'b.png', 'image/png', 'image', 11, 'bb');
      INSERT INTO bandeja_entries (id, author_name, text, at) VALUES (1, 'p', 'Later', '${AT}');
      INSERT INTO bandeja_attachments (id, entry_id, filename, content_type, kind, size, sha256)
        VALUES (1, 1, 'c.png', 'image/png', 'image', 12, 'cc');
    `);
    const rows = () => TABLES.map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const old = rows();

    migrate(db);

    expect(rows()).toEqual(old.map((list) => list.map((row) => ({ ...row, marks: null }))));
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });
});
