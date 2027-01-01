// The world of step 3: an empty repo, one board of its own, and the whole corpus written into a real
// Otea database with the rows the product's search and readers look at (as engine-a.ts of this bench
// does), then kept as a snapshot. No model runs and nothing of the corpus is written outside Otea.
//   ARM=now SLOT=1 node seed.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withDb } from './drive.mjs';
import {
  checkPackage,
  DATA,
  DIR,
  lowPriority,
  makeRepo,
  openKeyWindow,
  otea,
  SLOT,
  SLOT_DIR,
  serve,
  snapshot,
} from './lib.mjs';

lowPriority();
checkPackage();
const path = join(DATA, 'blind', 'corpus.json');
const corpus = JSON.parse(readFileSync(path, 'utf8'));

makeRepo(DIR, {
  'README.md': '# shop\n\nThe website of a small shop.\n',
  'package.json': '{ "name": "shop", "version": "0.1.0", "type": "module" }\n',
});
otea(['init', '--here']);
otea(['projects', 'lang', 'en']);
otea(['board', 'add', 'Shop', '--template', 'tasks', '--lang', 'en']);
// The server opens the project once, as a desk does.
const first = await serve({});
await first.api('/assistant');
await first.stop();

const roots = new Map(corpus.messages.map((m) => [m.id, m]));
const answered = new Set(
  corpus.messages.filter((m) => m.author === 'assistant').map((m) => m.root),
);
withDb(DIR, (db) => {
  // The board's own ids for its parts and its step, as `otea board add` made them.
  const board = JSON.parse(
    db
      .prepare(
        "SELECT v.definition FROM board_versions v JOIN boards b ON b.id = v.board_id AND v.version = b.live_version WHERE b.collection = 'Shop'",
      )
      .get().definition,
  );
  const part = (key) => Object.values(board.parts).find((each) => each.key === key).id;
  const FIELDS = { description: part('todo'), 'What I did': part('did') };
  const step = board.steps[0].id;
  // The corpus says how an item stood; with no agent at work and no question open, these are the
  // board's own states for that.
  const STATES = {
    queued: step,
    returned: step,
    asking: step,
    doing: step,
    review: `${step}__review`,
    done: 'done',
    dropped: 'dropped',
  };
  db.exec('BEGIN');
  const item = db.prepare(
    `INSERT INTO items (id, collection, seq, title, state, fields, created_at, updated_at,
       created_by_kind, created_by_name, type, preset_version)
     VALUES (?, 'Shop', ?, ?, ?, ?, ?, ?, 'agent', 'assistant', 'item', 1)`,
  );
  const event = db.prepare(
    `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
     VALUES (?, 'note_answered', 'agent', 'assistant', ?, ?)`,
  );
  const created = db.prepare(
    `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
     VALUES (?, 'created', 'agent', 'assistant', ?, ?)`,
  );
  corpus.items.forEach((each, at) => {
    item.run(
      each.id,
      at + 1,
      each.title,
      STATES[each.state],
      JSON.stringify(
        Object.fromEntries(
          Object.entries(each.fields ?? {}).map(([name, value]) => {
            if (!FIELDS[name]) throw new Error(`no part for ${name}`);
            return [FIELDS[name], value];
          }),
        ),
      ),
      each.at,
      each.at,
    );
    created.run(
      each.id,
      each.at,
      JSON.stringify({ state: step, stateName: board.steps[0].name, channel: 'cli' }),
    );
    for (const [n, note] of (each.notes ?? []).entries()) {
      const text = typeof note === 'string' ? note : (note.text ?? '');
      event.run(each.id, each.at, JSON.stringify({ note: n + 1, text }));
    }
  });
  db.prepare("UPDATE collections SET next_seq = ? WHERE name = 'Shop'").run(
    corpus.items.length + 1,
  );
  // Everything was read and nothing is owed: no message of the past comes back to the assistant.
  const message = db.prepare(
    `INSERT INTO conversation_messages (id, author, author_name, text, at, reply_to, root, read_at,
       kind, kind_by, stopped)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const each of [...corpus.messages].sort((a, b) => a.id - b.id)) {
    const person = each.author === 'person';
    const isRoot = each.root === each.id;
    const replies =
      !person && !isRoot && roots.get(each.root)?.author === 'person' ? each.root : null;
    const classed = person && isRoot && answered.has(each.root);
    message.run(
      each.id,
      person ? 'person' : 'assistant',
      person ? 'human' : 'assistant',
      each.text,
      each.at,
      replies,
      each.root,
      each.at,
      classed ? 'consultation' : null,
      classed ? 'assistant' : null,
      person && !answered.has(each.root) ? 1 : 0,
    );
  }
  db.exec('COMMIT');
});
openKeyWindow(DIR);
const counts = withDb(DIR, (db) => ({
  messages: db.prepare('SELECT count(*) AS n FROM conversation_messages').get().n,
  items: db.prepare('SELECT count(*) AS n FROM items').get().n,
  older: db.prepare('SELECT count(*) AS n FROM talk_older').get().n,
  topics: db.prepare('SELECT count(*) AS n FROM talk_topics').get().n,
  leases: db.prepare('SELECT count(*) AS n FROM items WHERE lease_holder IS NOT NULL').get().n,
}));
snapshot();
const meta = {
  slot: SLOT,
  corpus: createHash('sha256').update(readFileSync(path)).digest('hex'),
  ...counts,
  lastAt: [...corpus.messages, ...corpus.items]
    .map((each) => each.at)
    .sort()
    .at(-1),
};
writeFileSync(join(SLOT_DIR, 'meta.json'), JSON.stringify(meta, null, 1));
console.log(JSON.stringify(meta));
