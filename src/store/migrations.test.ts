import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { selectLink } from './assistant-link.ts';
import { selectDefaultTurn, selectLatestUnanswered, selectOwed } from './conversation.ts';
import { openDatabase } from './database.ts';
import { applyMigrations, MIGRATIONS, migrate } from './migrations.ts';

const userVersion = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()?.user_version;

const tables = (db: DatabaseSync) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => row.name);

describe('migrate', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => db.close());

  it('creates the schema and records its version', () => {
    migrate(db);

    expect(tables(db)).toEqual(
      expect.arrayContaining([
        'collections',
        'items',
        'events',
        'evidence',
        'relations',
        'project',
        'agents',
        'devices',
        'boards',
        'board_versions',
        'board_drafts',
        'repos',
        'offers',
        'phone',
        'notify_targets',
        'item_priority',
        'evidence_opened',
        'name_offers',
        'mcp_loads',
        'process_beats',
        'assistant_signals',
        'unheard_stretches',
        'conversation_messages',
        'conversation_attachments',
        'conversation_links',
        'bandeja_entries',
        'bandeja_attachments',
        'bandeja_questions',
        'assistant_agents',
        'assistant_sessions',
      ]),
    );
    expect(userVersion(db)).toBe(MIGRATIONS.length);
  });

  // Side topics were taken out: a store that still holds them opens and loses the topic tables and
  // the topic column, and keeps every message: the consultations (the ones that came from a topic
  // too, with their turns, attachments and links) are plain conversation from then on.
  it('drops the topic tables of an older store and keeps every message', () => {
    migrate(db, 66);
    db.exec(`
      INSERT INTO topics_switch (id, enabled) VALUES (1, 1);
      INSERT INTO topics (id, seq, title, state, created_at, updated_at, created_by_kind, created_by_name)
        VALUES ('TEM-1', 1, 'Why?', 'answered', '2026-11-01T10:00:00.000Z', '2026-11-01T10:05:00.000Z', 'human', 'fede');
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, topic, read_at, kind, kind_by)
        VALUES (1, 'person', 'fede', 'Plain talk', '2026-11-01T09:00:00.000Z', 1, NULL, '2026-11-01T09:00:00.000Z', NULL, NULL),
               (2, 'person', 'fede', 'Why?', '2026-11-01T10:00:00.000Z', 2, 'TEM-1', '2026-11-01T10:00:00.000Z', 'consultation', 'topic'),
               (3, 'agent', 'quill', 'Because.', '2026-11-01T10:05:00.000Z', 2, 'TEM-1', '2026-11-01T10:05:00.000Z', NULL, NULL),
               (4, 'assistant', 'otto', 'About that', '2026-11-01T10:10:00.000Z', 2, NULL, NULL, NULL, NULL),
               (5, 'person', 'fede', 'And so?', '2026-11-01T10:11:00.000Z', 2, NULL, NULL, NULL, NULL),
               (6, 'person', 'fede', 'What is a Pedido?', '2026-11-01T11:00:00.000Z', 6, NULL, '2026-11-01T11:00:00.000Z', 'consultation', 'assistant'),
               (7, 'assistant', 'otto', 'A request.', '2026-11-01T11:01:00.000Z', 6, NULL, NULL, NULL, NULL),
               (8, 'person', 'fede', 'Is it ready?', '2026-11-01T12:00:00.000Z', 8, NULL, '2026-11-01T12:00:00.000Z', NULL, NULL),
               (9, 'person', 'fede', 'Which port?', '2026-11-01T12:30:00.000Z', 9, 'TEM-2', '2026-11-01T12:30:00.000Z', 'consultation', 'topic');
      INSERT INTO topics (id, seq, title, state, created_at, updated_at, created_by_kind, created_by_name)
        VALUES ('TEM-2', 2, 'Which port?', 'open', '2026-11-01T12:30:00.000Z', '2026-11-01T12:30:00.000Z', 'human', 'fede');
      UPDATE conversation_messages SET reply_to = 2 WHERE id = 3;
      UPDATE conversation_messages SET reply_to = 3 WHERE id = 4;
      UPDATE conversation_messages SET reply_to = 4 WHERE id = 5;
      UPDATE conversation_messages SET reply_to = 6 WHERE id = 7;
      INSERT INTO conversation_attachments (message_id, filename, content_type, kind, size, sha256)
        VALUES (2, 'a.png', 'image/png', 'image', 1, 'aa'), (3, 'b.log', 'text/plain', 'log', 1, 'bb'),
               (6, 'c.png', 'image/png', 'image', 1, 'cc');
      INSERT INTO conversation_links (message_id, item_id, at)
        VALUES (2, 'TAR-1', '2026-11-01T10:06:00.000Z'), (6, 'TAR-2', '2026-11-01T11:02:00.000Z');
    `);
    const before = db
      .prepare(
        'SELECT id, author, text, root, reply_to, kind FROM conversation_messages ORDER BY id',
      )
      .all();

    migrate(db);

    for (const gone of ['topics', 'topic_turns', 'topic_links', 'topics_switch'])
      expect(tables(db)).not.toContain(gone);
    expect(
      db
        .prepare("SELECT name FROM pragma_table_info('conversation_messages')")
        .all()
        .map((c) => c.name),
    ).not.toContain('topic');
    // Every message is there with its words, its turn and its kind; the one a reply of a reply
    // answers (5, to 4, to 3, to 2) stays in the turn of the topic it came out of.
    expect(
      db
        .prepare(
          'SELECT id, author, text, root, reply_to, kind FROM conversation_messages ORDER BY id',
        )
        .all(),
    ).toEqual(before);
    // The consultation that came from a topic, and one that never did, keep their kind (set by the
    // assistant now: the topic is no kind-setter), with the files and links of their turns.
    expect(
      db
        .prepare(
          'SELECT id, kind, kind_by FROM conversation_messages WHERE kind IS NOT NULL ORDER BY id',
        )
        .all(),
    ).toEqual([
      { id: 2, kind: 'consultation', kind_by: 'assistant' },
      { id: 6, kind: 'consultation', kind_by: 'assistant' },
      { id: 9, kind: 'consultation', kind_by: 'assistant' },
    ]);
    // A question a topic recorded and nobody answered (9) is a record, never a message owed to the
    // assistant: it was left out of what is owed while it had its topic, and still is. Plain
    // messages the assistant never answered (1, 8) are owed, as they were.
    expect(selectOwed(db, '2026-11-02T00:00:00.000Z').map(({ id }) => id)).toEqual([1, 8]);
    expect(selectLatestUnanswered(db, '2026-11-01T23:00:00.000Z')?.id).toBe(8);
    expect(selectDefaultTurn(db)).toMatchObject({ latest: 8 });
    expect(db.prepare('SELECT message_id FROM conversation_attachments ORDER BY id').all()).toEqual(
      [{ message_id: 2 }, { message_id: 3 }, { message_id: 6 }],
    );
    expect(
      db.prepare('SELECT message_id, item_id FROM conversation_links ORDER BY message_id').all(),
    ).toEqual([
      { message_id: 2, item_id: 'TAR-1' },
      { message_id: 6, item_id: 'TAR-2' },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  // 0.8.0 shipped 66 migrations (user_version 66, its migrations test), so a database of the 0.8.0
  // release runs this one; and a migration that fails in the middle leaves nothing of itself.
  it('rolls back whole when a statement of it fails, and the database stays at 66', () => {
    migrate(db, 66);
    db.exec(`
      INSERT INTO topics (id, seq, title, state, created_at, updated_at, created_by_kind, created_by_name)
        VALUES ('TEM-1', 1, 'Why?', 'answered', '2026-11-01T10:00:00.000Z', '2026-11-01T10:05:00.000Z', 'human', 'fede');
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, topic, read_at)
        VALUES (1, 'person', 'fede', 'Why?', '2026-11-01T10:00:00.000Z', 1, 'TEM-1', '2026-11-01T10:00:00.000Z');
    `);
    const failing = [
      ...MIGRATIONS.slice(0, 66),
      // The real migration, then a statement that cannot run: everything before it must go.
      `${MIGRATIONS[66]}\n  INSERT INTO no_such_table VALUES (1);`,
    ];

    expect(() => applyMigrations(db, failing)).toThrow(/no_such_table/);

    expect(userVersion(db)).toBe(66);
    expect(tables(db)).toEqual(expect.arrayContaining(['topics', 'topic_turns', 'topic_links']));
    expect(
      db
        .prepare("SELECT name FROM pragma_table_info('conversation_messages')")
        .all()
        .map((c) => c.name),
    ).toContain('topic');
    expect(db.prepare('SELECT id, topic, about FROM conversation_messages').all()).toEqual([
      { id: 1, topic: 'TEM-1', about: null },
    ]);
    // And the next start, with the real list, finishes it.
    migrate(db);
    expect(userVersion(db)).toBe(MIGRATIONS.length);
  });

  // Cold review G2: what answers a message, and the notes and turns of an item by its id, were
  // found by scanning (a NOCASE comparison cannot use a BINARY index).
  it('looks up replies, an item’s notes and an item’s turns by index', () => {
    migrate(db);
    const plan = (sql: string) =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(1)
        .map((row) => String(row.detail))
        .join(' ');

    expect(plan('SELECT id FROM conversation_messages WHERE reply_to = ?')).toContain(
      'conversation_reply_to',
    );
    expect(plan('SELECT id FROM bandeja_entries WHERE item_id = ?')).toContain('bandeja_item');
    expect(plan('SELECT message_id FROM conversation_links WHERE item_id = ?')).toMatch(
      /conversation_links_item|PRIMARY KEY|autoindex/,
    );
  });

  it('is idempotent', () => {
    migrate(db);
    migrate(db);

    expect(userVersion(db)).toBe(MIGRATIONS.length);
  });

  // The desk and the agents' commands open a project the moment an upgrade lands: one that read the
  // version before another finished must not run what the other already did (a duplicate column).
  it('runs nothing twice when another process migrated since it read the version', () => {
    const path = join(String(process.env.OTEA_HOME), 'concurrent-open.db');
    const first = openDatabase(path);
    const second = openDatabase(path);
    try {
      migrate(first, 30);
      const stale = Number(userVersion(second));
      migrate(first);
      let lagging = true;
      // `second` read the version before `first` migrated the rest: its first read is the old one.
      const slow = new Proxy(second, {
        get(target, key) {
          if (key === 'prepare') {
            return (sql: string) => {
              if (!lagging || sql !== 'PRAGMA user_version') return target.prepare(sql);
              lagging = false;
              return { get: () => ({ user_version: stale }) };
            };
          }
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });

      expect(() => migrate(slow)).not.toThrow();
      expect(userVersion(second)).toBe(MIGRATIONS.length);
    } finally {
      first.close();
      second.close();
    }
  });

  describe('from version 40, which kept a language on the project', () => {
    // The old column was dropped and the project's language settled again when it is opened (from
    // its Pedidos board), so what it held, a default nobody chose, is not carried over.
    it('leaves the project with no language settled, and keeps the project', () => {
      migrate(db, 40);
      db.exec("INSERT INTO project (id, name, lang) VALUES ('p-1', 'p', 'en')");

      migrate(db);

      expect(db.prepare('SELECT id, lang FROM project').all()).toEqual([{ id: 'p-1', lang: null }]);
    });
  });

  describe('from version 1', () => {
    beforeEach(() => {
      migrate(db, 1);
      db.exec(`
        INSERT INTO collections (name, prefix, workflow, next_seq) VALUES ('tasks', 'TASKS', '{}', 3);
        INSERT INTO items (id, collection, seq, title, body, state, created_at, updated_at,
          created_by_kind, created_by_name)
        VALUES
          ('TASKS-1', 'tasks', 1, 'A', '', 'todo', 't', 't', 'human', 'ana'),
          ('TASKS-2', 'tasks', 2, 'B', 'Details', 'review', 't', 't', 'agent', 'bot');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-1', 'created', 'human', 'ana', 't', '{"state":"todo"}');
      `);
      migrate(db);
    });

    it('moves collections to the tasks preset version 1', () => {
      expect(db.prepare('SELECT * FROM collections').all()).toEqual([
        {
          name: 'tasks',
          prefix: 'TASKS',
          next_seq: 3,
          preset: 'tasks',
          preset_version: 1,
          icon: null,
        },
      ]);
    });

    it('gives items preset fields, keeping a body as the description', () => {
      const rows = db.prepare('SELECT id, fields, preset_version FROM items ORDER BY id').all();

      expect(rows).toEqual([
        { id: 'TASKS-1', fields: '{}', preset_version: 1 },
        { id: 'TASKS-2', fields: '{"description":"Details"}', preset_version: 1 },
      ]);
    });

    it('drops the replaced columns and keeps events', () => {
      const columns = (table: string) =>
        db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((column) => column.name);

      expect(columns('collections')).not.toContain('workflow');
      expect(columns('items')).not.toContain('body');
      expect(db.prepare('SELECT count(*) AS n FROM events').get()?.n).toBe(1);
    });
  });

  describe('from version 2', () => {
    beforeEach(() => {
      migrate(db, 2);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      `);
      migrate(db);
    });

    it('adds an empty lease to existing items', () => {
      expect(db.prepare('SELECT id, lease_holder, lease_expires_at FROM items').all()).toEqual([
        { id: 'TASKS-1', lease_holder: null, lease_expires_at: null },
      ]);
    });
  });

  describe('from version 3', () => {
    const ITEM = `INSERT INTO items (id, collection, seq, title, fields, preset_version, state,
      created_at, updated_at, created_by_kind, created_by_name)
      VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana')`;
    const evidenceOf = (item: string) => `INSERT INTO evidence (item_id, role, kind, filename,
      content_type, size, sha256, caption, created_at, actor_kind, actor_name, channel)
      VALUES ('${item}', 'single', 'log', 'a.log', 'text/plain', 1, 'abc', NULL, 't', 'agent',
        'bot', 'cli')`;

    beforeEach(() => {
      migrate(db, 3);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        ${ITEM};
      `);
      migrate(db);
    });

    it('adds an empty evidence table and keeps the items', () => {
      expect(db.prepare('SELECT count(*) AS n FROM evidence').get()?.n).toBe(0);
      expect(db.prepare('SELECT id FROM items').all()).toEqual([{ id: 'TASKS-1' }]);
    });

    it('keeps evidence append-only, on existing items', () => {
      db.exec(evidenceOf('TASKS-1'));

      expect(() => db.exec("UPDATE evidence SET caption = 'x'")).toThrow(/append-only/);
      expect(() => db.exec('DELETE FROM evidence')).toThrow(/append-only/);
      expect(() => db.exec(evidenceOf('TASKS-9'))).toThrow(/FOREIGN KEY/);
    });
  });

  describe('from version 4', () => {
    beforeEach(() => {
      migrate(db, 4);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      `);
      migrate(db);
    });

    it('gives existing items the type of a preset without types', () => {
      expect(db.prepare('SELECT id, type FROM items').all()).toEqual([
        { id: 'TASKS-1', type: 'item' },
      ]);
    });
  });

  describe('from version 5', () => {
    beforeEach(() => {
      migrate(db, 5);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO evidence (item_id, role, kind, filename, content_type, size, sha256, caption,
          created_at, actor_kind, actor_name, channel)
        VALUES ('TASKS-1', 'single', 'log', 'a.log', 'text/plain', 1, 'abc', NULL, 't', 'agent',
          'bot', 'cli');
      `);
      migrate(db);
    });

    it('records no module for existing evidence: readers fall back to the first that accepts it', () => {
      expect(db.prepare('SELECT id, module FROM evidence').all()).toEqual([
        { id: 1, module: null },
      ]);
    });
  });

  describe('from version 8', () => {
    beforeEach(() => {
      migrate(db, 8);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't1', 't1', 'human', 'ana');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-1', 'created', 'human', 'ana', 't1', '{}'),
          ('TASKS-1', 'claimed', 'agent', 'claude', 't2', '{}'),
          ('TASKS-1', 'moved', 'agent', 'claude', 't3', '{}'),
          ('TASKS-1', 'moved', 'agent', 'codex', 't2', '{}');
      `);
      migrate(db);
    });

    it('starts the presence of agents that already wrote from their last event, never the human', () => {
      const sql = 'SELECT name, harness, harness_version, last_seen FROM agents ORDER BY name';
      expect(db.prepare(sql).all()).toEqual([
        { name: 'claude', harness: null, harness_version: null, last_seen: 't3' },
        { name: 'codex', harness: null, harness_version: null, last_seen: 't2' },
      ]);
    });
  });

  describe('from the version before steps named no agent', () => {
    beforeEach(() => {
      migrate(db, 15);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('Criaturas', 'CRI', 'bcria', 1, 3);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('CRI-1', 'Criaturas', 1, 'A', '{}', 1, 'sanimate__yours', 't1', 't1', 'human', 'ana'),
          ('CRI-2', 'Criaturas', 2, 'B', '{}', 1, 'syours', 't1', 't1', 'human', 'ana');
      `);
      migrate(db);
    });

    it("reads the person's review of a step an agent reviewed as the step's review", () => {
      expect(db.prepare('SELECT id, state FROM items ORDER BY id').all()).toEqual([
        { id: 'CRI-1', state: 'sanimate__review' },
        { id: 'CRI-2', state: 'syours' },
      ]);
    });
  });

  describe('relations', () => {
    const insert = (kind: string, from: string, to: string) =>
      db
        .prepare(
          `INSERT INTO relations (kind, from_id, to_id, created_at, actor_kind, actor_name, channel)
          VALUES (?, ?, ?, 't', 'agent', 'bot', 'cli')`,
        )
        .run(kind, from, to);

    beforeEach(() => {
      migrate(db);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 4);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana'),
          ('TASKS-2', 'tasks', 2, 'B', '{}', 1, 'todo', 't', 't', 'human', 'ana'),
          ('TASKS-3', 'tasks', 3, 'C', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      `);
    });

    it('stores one link per kind and pair', () => {
      insert('blocks', 'TASKS-1', 'TASKS-2');

      expect(() => insert('blocks', 'TASKS-1', 'TASKS-2')).toThrow(/UNIQUE/);
      expect(() => insert('relates', 'TASKS-1', 'TASKS-2')).not.toThrow();
    });

    it('gives an item at most one parent', () => {
      insert('parent', 'TASKS-2', 'TASKS-1');

      expect(() => insert('parent', 'TASKS-2', 'TASKS-3')).toThrow(/UNIQUE/);
      expect(() => insert('parent', 'TASKS-3', 'TASKS-1')).not.toThrow();
    });

    it('references existing items', () => {
      expect(() => insert('blocks', 'TASKS-1', 'TASKS-9')).toThrow(/FOREIGN KEY/);
    });
  });

  describe('events', () => {
    beforeEach(() => {
      migrate(db);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-1', 'created', 'human', 'ana', 't', '{}');
      `);
    });

    it.each(["UPDATE events SET type = 'edited'", 'DELETE FROM events'])('rejects %s', (sql) => {
      expect(() => db.exec(sql)).toThrow(/append-only/);
    });

    it('references existing items', () => {
      const orphan = `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-9', 'created', 'human', 'ana', 't', '{}')`;

      expect(() => db.exec(orphan)).toThrow(/FOREIGN KEY/);
    });
  });

  // A board's rows stay append-only while it stands; only an archived board, on its way out, lets
  // its items' events and evidence and its versions go (app/board-archive.ts deleteBoard).
  describe('an archived board', () => {
    beforeEach(() => {
      migrate(db);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('Criaturas', 'CRI', 'b1', 1, 2);
        INSERT INTO boards (id, collection, live_version, created_at) VALUES ('b1', 'Criaturas', 1, 't');
        INSERT INTO board_versions (board_id, version, definition, published_at, published_by)
        VALUES ('b1', 1, '{}', 't', 'fede');
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('CRI-1', 'Criaturas', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('CRI-1', 'created', 'human', 'ana', 't', '{}');
        INSERT INTO evidence (item_id, role, kind, filename, content_type, size, sha256, created_at,
          actor_kind, actor_name, channel)
        VALUES ('CRI-1', 'result', 'image', 'a.png', 'image/png', 1, 'abc', 't', 'agent', 'kiln', 'cli');
      `);
    });

    const remove = () =>
      db.exec(`
        DELETE FROM events WHERE item_id = 'CRI-1';
        DELETE FROM evidence WHERE item_id = 'CRI-1';
        DELETE FROM board_versions WHERE board_id = 'b1';
      `);

    it('keeps the rows of a board that stands append-only', () => {
      expect(() => db.exec("DELETE FROM events WHERE item_id = 'CRI-1'")).toThrow(/append-only/);
      expect(() => db.exec("DELETE FROM evidence WHERE item_id = 'CRI-1'")).toThrow(/append-only/);
      expect(() => db.exec("DELETE FROM board_versions WHERE board_id = 'b1'")).toThrow(
        /append-only/,
      );
    });

    it('lets them go once the board is archived', () => {
      db.exec("UPDATE boards SET archived_at = 't' WHERE id = 'b1'");

      expect(remove).not.toThrow();
      expect(db.prepare('SELECT count(*) AS n FROM events').get()?.n).toBe(0);
    });

    it('still never lets an event change', () => {
      db.exec("UPDATE boards SET archived_at = 't' WHERE id = 'b1'");

      expect(() => db.exec("UPDATE events SET type = 'edited'")).toThrow(/append-only/);
    });
  });

  // D-274c07: the links a turn already had read as the new rule does: made when the item was
  // created after the turn began, only mentioned otherwise.
  describe('from version 55, with links between turns and items', () => {
    it('marks as made the items created after their turn began, and no other', () => {
      migrate(db, 55);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 3);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'old', '{}', 1, 'todo', '2026-11-26T09:00:00Z', 't', 'human', 'ana'),
               ('TASKS-2', 'tasks', 2, 'new', '{}', 1, 'todo', '2026-11-26T11:00:00Z', 't', 'human', 'ana');
        INSERT INTO conversation_messages (id, author, author_name, text, at, root)
        VALUES (1, 'person', 'ana', 'add it', '2026-11-26T10:00:00Z', 1);
        INSERT INTO conversation_links (message_id, item_id, at)
        VALUES (1, 'TASKS-1', 't'), (1, 'TASKS-2', 't');
      `);

      migrate(db);

      expect(
        db.prepare('SELECT item_id, made FROM conversation_links ORDER BY item_id').all(),
      ).toEqual([
        { item_id: 'TASKS-1', made: 0 },
        { item_id: 'TASKS-2', made: 1 },
      ]);
    });
  });

  // The assistant was "the secretary" while 0.8 was built: what was stored under that word is
  // rewritten, and the event log stays append-only.
  describe('from version 56, which stored the assistant as "secretary"', () => {
    beforeEach(() => {
      migrate(db, 56);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-1', 'note_left', 'agent', 'sec', 't', '{"relayed":true,"role":"secretary"}'),
               ('TASKS-1', 'note_left', 'agent', 'bot', 't', '{"relayed":true,"role":"refiner"}');
        INSERT INTO agents (name, last_seen, role) VALUES ('sec', 't', 'secretary'),
          ('bot', 't', 'refiner');
        INSERT INTO conversation_messages (id, author, author_name, text, at, root, kind_by)
        VALUES (1, 'person', 'ana', 'hi', 't', 1, 'secretary'),
               (2, 'secretary', 'sec', 'hello', 't', 1, NULL);
        INSERT INTO secretary_signals (kind, ref, text, at) VALUES ('person_message', '1', 'hi', 't');
      `);
      migrate(db);
    });

    it('rewrites the role, the author, who set a kind and the signals table', () => {
      expect(db.prepare('SELECT name, role FROM agents ORDER BY name').all()).toEqual([
        { name: 'bot', role: 'refiner' },
        { name: 'sec', role: 'assistant' },
      ]);
      expect(
        db.prepare('SELECT id, author, kind_by FROM conversation_messages ORDER BY id').all(),
      ).toEqual([
        { id: 1, author: 'person', kind_by: 'assistant' },
        { id: 2, author: 'assistant', kind_by: null },
      ]);
      expect(tables(db)).toContain('assistant_signals');
      expect(tables(db)).not.toContain('secretary_signals');
      expect(db.prepare('SELECT kind, ref FROM assistant_signals').all()).toEqual([
        { kind: 'person_message', ref: '1' },
      ]);
    });

    it('rewrites the role a relayed note recorded, and keeps events append-only', () => {
      const roles = db.prepare(
        "SELECT json_extract(data, '$.role') AS role FROM events ORDER BY id",
      );

      expect(roles.all()).toEqual([{ role: 'assistant' }, { role: 'refiner' }]);
      expect(() => db.exec("UPDATE events SET type = 'edited'")).toThrow(/append-only/);
      expect(() => db.exec('DELETE FROM events')).toThrow(/append-only/);
    });
  });

  describe('from version 62, whose escalations kept no verdict on who said them', () => {
    beforeEach(() => {
      migrate(db, 62);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'agent', 'worked');
        INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
        VALUES ('TASKS-1', 'created', 'agent', 'worked', 't', '{}');
        INSERT INTO agents (name, last_seen, profile) VALUES ('declared', 't', '{}');
        INSERT INTO agents (name, last_seen, role) VALUES ('refiner-1', 't', 'refiner');
        INSERT INTO assistant_signals (kind, ref, text, at) VALUES
          ('escalation', 'TASKS-1', 'worked says: «a»', 't'),
          ('escalation', 'TASKS-1', 'declared says: «b»', 't'),
          ('escalation', 'TASKS-1', 'refiner-1 says: «c»', 't'),
          ('escalation', 'TASKS-1', 'intruso-a says: «d»', 't'),
          ('person_message', '1', 'hi', 't');
      `);
      migrate(db);
    });

    it('keeps the verdict the name earns today, once: only an unknown name is unverified', () => {
      expect(
        db.prepare('SELECT text, unverified FROM assistant_signals ORDER BY id').all(),
      ).toEqual([
        { text: 'worked says: «a»', unverified: 0 },
        { text: 'declared says: «b»', unverified: 0 },
        { text: 'refiner-1 says: «c»', unverified: 0 },
        { text: 'intruso-a says: «d»', unverified: 1 },
        { text: 'hi', unverified: 0 },
      ]);
    });
  });
  // 68: whether the person saved or merged into a board draft. A draft that exists when it runs may
  // hold their work and nothing says whose it is, so it counts as theirs (no agent redraws it);
  // one made afterwards starts untouched.
  it('takes the board drafts that exist as touched, and starts new ones untouched', () => {
    migrate(db, 67);
    db.exec("INSERT INTO boards (id, created_at) VALUES ('b1', 't0'), ('b2', 't0')");
    db.exec(
      "INSERT INTO board_drafts (board_id, definition, updated_at) VALUES ('b1', '{}', 't0')",
    );

    migrate(db);
    db.exec(
      "INSERT INTO board_drafts (board_id, definition, updated_at) VALUES ('b2', '{}', 't1')",
    );

    expect(userVersion(db)).toBe(MIGRATIONS.length);
    expect(
      db.prepare('SELECT board_id, person_edited FROM board_drafts ORDER BY board_id').all(),
    ).toEqual([
      { board_id: 'b1', person_edited: 1 },
      { board_id: 'b2', person_edited: 0 },
    ]);
  });

  // 69: the assistant's flow (what it read, why a wake was held back, who an approval woke, what a
  // wait is for, the board a worker's last next was for, the unanswered message a say told). A
  // database of the 68th schema, with its rows, opens and loses none; the new columns start empty.
  it('opens a populated 68 database and keeps every row', () => {
    migrate(db, 68);
    db.exec(`
      INSERT INTO agents (name, last_seen, role) VALUES ('sol', 't0', 'assistant'), ('quill', 't0', NULL);
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, read_at)
        VALUES (1, 'person', 'fede', 'hola', 't0', 1, 't0');
      INSERT INTO assistant_signals (kind, ref, text, at) VALUES ('ready_for_review', 'TASKS-1', 'First', 't0');
    `);

    migrate(db);

    expect(userVersion(db)).toBe(MIGRATIONS.length);
    expect(
      db.prepare('SELECT name, role, scope, waiting_turn FROM agents ORDER BY name').all(),
    ).toEqual([
      { name: 'quill', role: null, scope: null, waiting_turn: null },
      { name: 'sol', role: 'assistant', scope: null, waiting_turn: null },
    ]);
    expect(
      db.prepare('SELECT id, text, unanswered_told_at FROM conversation_messages').all(),
    ).toEqual([{ id: 1, text: 'hola', unanswered_told_at: null }]);
    expect(db.prepare('SELECT kind, ref FROM assistant_signals').all()).toEqual([
      { kind: 'ready_for_review', ref: 'TASKS-1' },
    ]);
    for (const table of ['wake_holds', 'assistant_reads', 'pickups']) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(selectLatestUnanswered(db, '2026-01-01T00:00:00.000Z')).toMatchObject({
      id: 1,
      told: false,
    });
  });

  // 71: conversation topics. A database of the 70th schema, with the conversation an older Otea kept
  // (the leftovers of the removed side topics among it), opens and loses nothing; the turns about
  // exactly one item that another turn is also about are grouped under that item's title, the rest
  // stand in no topic, and no name of the removed side topics is back.
  it('opens a populated 70 database, groups the turns of a shared item and leaves the rest', () => {
    migrate(db, 70);
    db.exec(`
      INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 3);
      INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
        updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'Cloud save', '{}', 1, 'todo', 't', 't', 'human', 'ana'),
               ('TASKS-2', 'tasks', 2, 'Boss fight', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, read_at, about)
        VALUES (1, 'person', 'ana', 'one', '2026-01-01T10:00:00Z', 1, 't', NULL),
               (2, 'assistant', 'sol', 'news', '2026-01-02T10:00:00Z', 2, 't', NULL),
               (3, 'person', 'ana', 'two items', '2026-01-03T10:00:00Z', 3, 't', NULL),
               (4, 'person', 'ana', 'boss', '2026-01-04T10:00:00Z', 4, 't', NULL),
               (5, 'person', 'ana', 'chat', '2026-01-05T10:00:00Z', 5, 't', NULL),
               (6, 'person', 'ana', 'old side topic', '2026-01-06T10:00:00Z', 6, 't', 'TEM-1');
      INSERT INTO conversation_links (message_id, item_id, at) VALUES
        (1, 'TASKS-1', '2026-01-01T10:01:00Z'), (2, 'TASKS-1', '2026-01-02T10:01:00Z'),
        (3, 'TASKS-1', '2026-01-03T10:01:00Z'), (3, 'TASKS-2', '2026-01-03T10:01:00Z'),
        (4, 'TASKS-2', '2026-01-04T10:01:00Z');
    `);

    migrate(db);

    expect(userVersion(db)).toBe(MIGRATIONS.length);
    expect(
      db
        .prepare(
          `SELECT t.name, t.name_by, u.root, u.how FROM talk_topic_turns u
           JOIN talk_topics t ON t.id = u.topic ORDER BY u.root`,
        )
        .all(),
    ).toEqual([
      { name: 'Cloud save', name_by: 'otea', root: 1, how: 'upgrade' },
      { name: 'Cloud save', name_by: 'otea', root: 2, how: 'upgrade' },
      { name: 'Boss fight', name_by: 'otea', root: 4, how: 'upgrade' },
    ]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM conversation_messages').get()).toEqual({ n: 6 });
    expect(db.prepare('SELECT about FROM conversation_messages WHERE id = 6').get()).toEqual({
      about: 'TEM-1',
    });
    // The side topics' own names are not reused.
    expect(
      tables(db).filter((name) =>
        ['topics', 'topic_turns', 'topic_links', 'topics_switch'].includes(String(name)),
      ),
    ).toEqual([]);
  });

  // 72: the conversation that existed before topics is sorted once, by the assistant. The turns that
  // stand in no topic when it runs are recorded as older; a database of 71 (main, before any release)
  // gets them too, and nothing said after it is ever one.
  describe('72: the older turns the upgrade leaves in no topic', () => {
    const conversation = `
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, read_at)
        VALUES (1, 'person', 'ana', 'grouped', '2026-01-01T10:00:00Z', 1, 't'),
               (2, 'assistant', 'sol', 'news', '2026-01-02T10:00:00Z', 2, 't'),
               (3, 'person', 'ana', 'loose', '2026-01-03T10:00:00Z', 3, 't'),
               (4, 'assistant', 'sol', 'reply to loose', '2026-01-03T10:01:00Z', 3, 't');
    `;
    const older = () =>
      db
        .prepare('SELECT root, offers, left_out, offered_at, done_at FROM talk_older ORDER BY root')
        .all();

    it('records the turns an upgrade from 0.11 leaves in no topic, and only turns', () => {
      migrate(db, 66);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
          VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
          VALUES ('TASKS-1', 'tasks', 1, 'Cloud save', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      `);
      db.exec(conversation);
      db.exec(`INSERT INTO conversation_links (message_id, item_id, at) VALUES
        (1, 'TASKS-1', 't'), (2, 'TASKS-1', 't')`);

      migrate(db);

      expect(userVersion(db)).toBe(MIGRATIONS.length);
      // 1 and 2 were grouped by the shared item; 4 is a reply, not a turn of its own.
      expect(older()).toEqual([
        { root: 3, offers: 0, left_out: 0, offered_at: null, done_at: null },
      ]);
    });

    it('gives a database already at 71 its older turns, and keeps every other row', () => {
      migrate(db, 71);
      db.exec(conversation);

      migrate(db);

      expect(userVersion(db)).toBe(MIGRATIONS.length);
      expect(older().map(({ root }) => root)).toEqual([1, 2, 3]);
      expect(db.prepare('SELECT COUNT(*) AS n FROM conversation_messages').get()).toEqual({ n: 4 });
    });

    it('records nothing in a new project, and nothing said after the upgrade', () => {
      migrate(db);
      db.exec(conversation);

      expect(userVersion(db)).toBe(MIGRATIONS.length);
      expect(older()).toEqual([]);
    });

    it('does not record a turn the person placed in a topic of their own', () => {
      migrate(db, 71);
      db.exec(conversation);
      db.exec(`
        INSERT INTO talk_topics (name, name_by, name_at, created_at, created_by)
          VALUES ('Theirs', 'person', 't', 't', 'person');
        INSERT INTO talk_topic_turns (root, topic, how, at) VALUES (3, 1, 'person', 't');
      `);

      migrate(db);

      expect(older().map(({ root }) => root)).toEqual([1, 2]);
    });
  });

  // 73: the names the upgrade gave from an item's title are cut at a word, with an ellipsis (a title
  // cut inside a word is no name), and the older turns remember who took a batch.
  describe('73: names cut at a word, who took a batch, and the tidy step', () => {
    const title = (text: string) => `
      INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
      INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
        updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, '${text}', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      INSERT INTO conversation_messages (id, author, author_name, text, at, root, read_at)
        VALUES (1, 'person', 'ana', 'a', '2026-01-01T10:00:00Z', 1, 't'),
               (2, 'person', 'ana', 'b', '2026-01-02T10:00:00Z', 2, 't');
      INSERT INTO conversation_links (message_id, item_id, at) VALUES
        (1, 'TASKS-1', 't'), (2, 'TASKS-1', 't');`;
    const names = () => db.prepare('SELECT name FROM talk_topics ORDER BY id').all();

    it('cuts a long title at a word, in a database of 70 and in one already at 71', () => {
      const long =
        'Rework the planning boards so that every step shows who owns it and a reviewer decides';
      migrate(db, 70);
      db.exec(title(long));
      migrate(db);
      const [first] = names();
      expect(String(first?.name).length).toBeLessThanOrEqual(60);
      expect(first?.name).toBe('Rework the planning boards so that every step shows who…');
      expect(long.startsWith(String(first?.name).slice(0, -1))).toBe(true);
    });

    it('leaves a short title, and a name the assistant gave, as they are', () => {
      migrate(db, 70);
      db.exec(title('Short title'));
      migrate(db, 71);
      db.exec("UPDATE talk_topics SET name_by = 'assistant', name = 'Mine'");
      migrate(db);
      expect(names()).toEqual([{ name: 'Mine' }]);
    });

    it('marks the topics the upgrade made as from the older conversation, and no other', () => {
      migrate(db, 70);
      db.exec(title('Short title'));
      migrate(db, 71);
      db.exec(`INSERT INTO talk_topics (name, name_by, name_at, created_at, created_by)
        VALUES ('Said later', 'assistant', 't', 't', 'assistant')`);
      migrate(db);
      expect(db.prepare('SELECT name, older FROM talk_topics ORDER BY id').all()).toEqual([
        { name: 'Short title', older: 1 },
        { name: 'Said later', older: 0 },
      ]);
    });

    it('adds the tidy record and the taker of a batch', () => {
      migrate(db);
      expect(db.prepare('SELECT COUNT(*) AS n FROM talk_tidy').get()).toEqual({ n: 0 });
      expect(() => db.exec('UPDATE talk_older SET taken_by = 1')).not.toThrow();
    });
  });

  // 75: what Otea has seen of an answer waiting to be read (src/app/answer-unread.ts). An upgrade
  // makes no row: an answer given before it is watched from the first look, as an old one.
  describe('75: the watch of answers waiting to be read', () => {
    it('adds an empty table to a database of 74, and keeps what it had', () => {
      migrate(db, 74);
      db.exec(`INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2)`);
      migrate(db);
      expect(db.prepare('SELECT COUNT(*) AS n FROM answer_watch').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM collections').get()).toEqual({ n: 1 });
    });
  });

  // 76: how an agent started (`next` prints the one command only to one that started the new way).
  // Every agent that was there starts as the old way did: it is told what it always was.
  describe('76: how an agent started', () => {
    it('gives every agent of a database of 75 the old start', () => {
      migrate(db, 75);
      db.exec(`INSERT INTO agents (name, last_seen) VALUES ('ana', '2026-12-01T10:00:00Z')`);
      migrate(db);
      expect(db.prepare('SELECT started_one FROM agents WHERE name = ?').get('ana')).toEqual({
        started_one: 0,
      });
    });
  });

  // Otea does the paperwork: its migrations are found by what they make, never by their number, so
  // a branch that takes the same numbers only moves them.
  describe('the paperwork setting', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE paperwork'));
    it('is `agent` for a project that had work, and absent for one that had none', () => {
      migrate(db, before);
      db.exec(`INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2)`);
      migrate(db);
      expect(db.prepare('SELECT mode FROM paperwork').all()).toEqual([{ mode: 'agent' }]);

      const fresh = openDatabase(':memory:');
      migrate(fresh);
      expect(fresh.prepare('SELECT COUNT(*) AS n FROM paperwork').get()).toEqual({ n: 0 });
      fresh.close();
    });

    it('renames an agent that was called otea, wherever the name stood, and nothing else', () => {
      migrate(db, before);
      db.exec(`INSERT INTO agents (name, last_seen) VALUES ('otea', '2026-01-01T00:00:00.000Z'),
        ('ana', '2026-01-01T00:00:00.000Z')`);
      migrate(db);
      expect(db.prepare('SELECT name FROM agents ORDER BY name').all()).toEqual([
        { name: 'ana' },
        { name: 'otea-agent' },
      ]);
    });

    // The rename must open every database there is: an agent that declared a profile (the normal case)
    // has a row in an append-only table, and the upgrade rolled back on it. That table is left as it is;
    // its history is carried by new rows under the new name, never rewritten.
    it('opens a database whose agent called otea has a profile, a lease, a pickup, a role and an offer', () => {
      migrate(db, before);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
          VALUES ('tasks', 'TASKS', 'tasks', 1, 3);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name, lease_holder)
          VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana', 'otea'),
                 ('TASKS-2', 'tasks', 2, 'B', '{}', 1, 'todo', 't', 't', 'human', 'ana', 'ana');
        INSERT INTO agents (name, last_seen, role) VALUES ('otea', '2026-01-01T00:00:00.000Z', 'assistant');
        INSERT INTO agent_profiles (agent, profile, at, channel)
          VALUES ('otea', '{"model":"m1"}', '2026-01-01T00:00:00.000Z', 'cli'),
                 ('otea', '{"model":"m2"}', '2026-01-02T00:00:00.000Z', 'cli');
        INSERT INTO pickups (item, agent, state, at) VALUES ('TASKS-1', 'otea', 'open', 't');
        INSERT INTO offers (agent, item, state, at) VALUES ('otea', 'TASKS-2', 'todo', 't');
      `);
      expect(() => migrate(db)).not.toThrow();
      const name = (
        db.prepare("SELECT name FROM agents WHERE role = 'assistant'").get() as {
          name: string;
        }
      ).name;
      expect(name).toBe('otea-agent');
      expect(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE name = 'otea'").get()).toEqual({
        n: 0,
      });
      expect(db.prepare('SELECT lease_holder FROM items ORDER BY seq').all()).toEqual([
        { lease_holder: 'otea-agent' },
        { lease_holder: 'ana' },
      ]);
      expect(db.prepare('SELECT agent FROM pickups').all()).toEqual([{ agent: 'otea-agent' }]);
      expect(db.prepare('SELECT agent FROM offers').all()).toEqual([{ agent: 'otea-agent' }]);
      // The profiles it declared are still its own under its new name, and what was written stays.
      expect(
        db
          .prepare("SELECT profile FROM agent_profiles WHERE agent = 'otea-agent' ORDER BY id")
          .all(),
      ).toEqual([{ profile: '{"model":"m1"}' }, { profile: '{"model":"m2"}' }]);
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM agent_profiles WHERE agent = 'otea'").get(),
      ).toEqual({ n: 2 });
      // Nothing left holds the name Otea signs with.
      expect(userVersion(db)).toBe(MIGRATIONS.length);
    });

    it('takes a free name when otea-agent is taken, and moves nothing of the agent that has it', () => {
      migrate(db, before);
      db.exec(`
        INSERT INTO agents (name, last_seen) VALUES ('otea', 't'), ('otea-agent', 't');
        INSERT INTO agent_profiles (agent, profile, at, channel)
          VALUES ('otea', '{"model":"old"}', 't', 'cli'), ('otea-agent', '{"model":"mine"}', 't', 'cli');
      `);
      migrate(db);
      expect(db.prepare('SELECT name FROM agents ORDER BY name').all()).toEqual([
        { name: 'otea-agent' },
        { name: 'otea-agent-2' },
      ]);
      expect(
        db.prepare("SELECT profile FROM agent_profiles WHERE agent = 'otea-agent'").all(),
      ).toEqual([{ profile: '{"model":"mine"}' }]);
      expect(
        db.prepare("SELECT profile FROM agent_profiles WHERE agent = 'otea-agent-2'").all(),
      ).toEqual([{ profile: '{"model":"old"}' }]);
    });

    it('opens a database of every earlier migration that has agents and their profiles', () => {
      const first = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE agent_profiles')) + 1;
      expect(first).toBeGreaterThan(0);
      for (let version = first; version <= before; version++) {
        const old = openDatabase(':memory:');
        migrate(old, version);
        old.exec(`INSERT INTO agents (name, last_seen) VALUES ('otea', 't');
          INSERT INTO agent_profiles (agent, profile, at, channel) VALUES ('otea', '{}', 't', 'cli')`);
        expect(() => migrate(old), `from ${version}`).not.toThrow();
        expect(old.prepare('SELECT name FROM agents').all()).toEqual([{ name: 'otea-agent' }]);
        old.close();
      }
      // Every earlier version is migrated twice over: it grows with each migration, and passed the
      // default 5 s on a macOS Intel runner.
    }, 30_000);
  });

  // Why a landing stopped is a key with its facts, each surface saying it in its language: a row an
  // earlier build wrote as a sentence is kept as the words it held, and the count of waits for the
  // remote starts at none.
  describe('the landing’s reason', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('RENAME COLUMN why TO reason'));
    it('keeps the plain words of a row written before, and gives it no waits', () => {
      expect(before).toBeGreaterThan(0);
      migrate(db, before);
      db.exec(`INSERT INTO landing (item_id, tip, state, why) VALUES
        ('CAM-1', 'abc', 'failed', 'main moved and the copy is gone.'),
        ('CAM-2', 'def', 'pending', NULL)`);
      migrate(db);
      expect(
        db
          .prepare('SELECT item_id, reason, tries, waiting_since FROM landing ORDER BY item_id')
          .all(),
      ).toEqual([
        {
          item_id: 'CAM-1',
          reason: '{"key":"plain","facts":{"text":"main moved and the copy is gone."}}',
          tries: 0,
          waiting_since: null,
        },
        { item_id: 'CAM-2', reason: null, tries: 0, waiting_since: null },
      ]);
    });
  });

  describe('81: what the person judged of the files of a hand-in', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE review_marks'));
    it('adds the table to a database that kept every row, and takes the marks with their item', () => {
      expect(before).toBe(80);
      migrate(db, before);
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE name = 'review_marks'").all(),
      ).toEqual([]);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
      `);
      migrate(db);
      expect(userVersion(db)).toBe(MIGRATIONS.length);
      expect(db.prepare('SELECT id FROM items').all()).toEqual([{ id: 'TASKS-1' }]);
      db.exec(`INSERT INTO review_marks (item_id, evidence_key, round, seen_at, verdict)
        VALUES ('TASKS-1', 'abc', 2, 't', 'fix')`);
      expect(() =>
        db.exec(`INSERT INTO review_marks (item_id, evidence_key, round, verdict)
          VALUES ('TASKS-1', 'abd', 2, 'maybe')`),
      ).toThrow();
      db.exec("DELETE FROM items WHERE id = 'TASKS-1'");
      expect(db.prepare('SELECT * FROM review_marks').all()).toEqual([]);
    });
  });

  describe('the looks of diagrams, and what a message asks', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE diagram_look'));
    // Two installs: an Otea opened before this ran goes on writing with the columns it knows.
    it('only adds, so a build that was running before it still writes its messages', () => {
      expect(before).toBeGreaterThan(0);
      migrate(db, before);
      const older = db.prepare(
        "INSERT INTO conversation_messages (author, author_name, text, at) VALUES ('assistant', 'sol', ?, 't')",
      );
      older.run('before');

      migrate(db);

      older.run('after');
      expect(db.prepare('SELECT text, asks FROM conversation_messages').all()).toEqual([
        { text: 'before', asks: null },
        { text: 'after', asks: null },
      ]);
      expect(tables(db)).toContain('diagram_look');
    });
  });

  describe('the shapes of arrows', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE diagram_path'));
    it('only adds a table, keeps the places kept before, and takes the shapes with their item', () => {
      expect(before).toBeGreaterThan(0);
      migrate(db, before);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO diagram_layout (item_id, file, node_id, x, y, at)
        VALUES ('TASKS-1', 'a.mmd', 'api', 1, 2, 't');
      `);

      migrate(db);

      expect(db.prepare('SELECT node_id, x, y FROM diagram_layout').all()).toEqual([
        { node_id: 'api', x: 1, y: 2 },
      ]);
      db.exec(`INSERT INTO diagram_path (item_id, file, edge_id, from_node, to_node, words, among,
          from_x, from_y, to_x, to_y, hand, at)
        VALUES ('TASKS-1', 'a.mmd', 'api->db', 'api', 'db', 'reads', 1, 1, 2, 3, 4, '{}', 't')`);
      db.exec("DELETE FROM items WHERE id = 'TASKS-1'");
      expect(db.prepare('SELECT * FROM diagram_path').all()).toEqual([]);
    });
  });

  describe('82: what a file says of itself', () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE evidence_facts'));
    it('adds the table to a database that kept every row, keyed by the bytes and the kind they are read as', () => {
      expect(before).toBe(81);
      migrate(db, before);
      db.exec(`
        INSERT INTO collections (name, prefix, preset, preset_version, next_seq)
        VALUES ('tasks', 'TASKS', 'tasks', 1, 2);
        INSERT INTO items (id, collection, seq, title, fields, preset_version, state, created_at,
          updated_at, created_by_kind, created_by_name)
        VALUES ('TASKS-1', 'tasks', 1, 'A', '{}', 1, 'todo', 't', 't', 'human', 'ana');
        INSERT INTO evidence (item_id, role, kind, filename, content_type, size, sha256, created_at,
          actor_kind, actor_name, channel)
        VALUES ('TASKS-1', 'single', 'image', 'a.png', 'image/png', 3, 'aaa', 't', 'agent', 'q', 'cli');
      `);
      migrate(db);
      expect(userVersion(db)).toBe(MIGRATIONS.length);
      expect(db.prepare('SELECT sha256 FROM evidence').all()).toEqual([{ sha256: 'aaa' }]);
      // The rows of files stored before are made when the desk's server starts (it knows the kind a name
      // makes): the table starts empty.
      expect(db.prepare('SELECT * FROM evidence_facts').all()).toEqual([]);
      db.exec(
        "INSERT INTO evidence_facts (sha256, kind, state) VALUES ('aaa', 'image', 'pending')",
      );
      db.exec("INSERT INTO evidence_facts (sha256, kind, state) VALUES ('aaa', 'gif', 'pending')");
      expect(db.prepare('SELECT tries FROM evidence_facts').all()).toEqual([
        { tries: 0 },
        { tries: 0 },
      ]);
      expect(() =>
        db.exec(
          "INSERT INTO evidence_facts (sha256, kind, state) VALUES ('aaa', 'image', 'pending')",
        ),
      ).toThrow();
      expect(() =>
        db.exec("INSERT INTO evidence_facts (sha256, kind, state) VALUES ('ccc', 'image', 'done')"),
      ).toThrow();
    });
  });

  describe("the assistant's connection", () => {
    const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE assistant_link'));
    // A project that has an assistant stays by hand: only the person's choice makes the row.
    it('keeps every message and choice, connects nothing, and lets an older build go on writing', () => {
      expect(before).toBeGreaterThan(0);
      migrate(db, before);
      const older = db.prepare(
        "INSERT INTO conversation_messages (author, author_name, text, at) VALUES ('human', 'ana', ?, 't')",
      );
      older.run('before');
      db.exec("INSERT INTO assistant_agents (id, mode) VALUES (1, 'yes')");

      migrate(db);

      older.run('after');
      expect(
        db.prepare('SELECT text, answered_with, stopped FROM conversation_messages').all(),
      ).toEqual([
        { text: 'before', answered_with: null, stopped: 0 },
        { text: 'after', answered_with: null, stopped: 0 },
      ]);
      expect(db.prepare('SELECT mode, max FROM assistant_agents').all()).toEqual([
        { mode: 'yes', max: null },
      ]);
      expect(selectLink(db)).toBeUndefined();
      expect(() => db.exec('UPDATE assistant_agents SET max = 0')).toThrow();
    });
  });
});
