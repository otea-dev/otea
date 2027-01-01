// A and A+: the product's own search of 0.43.0 (src/app/search.ts, searchProject) over a real Otea
// database in memory, filled with the corpus. No logic of the search is copied here: this file only
// writes the rows it reads.

import { registerHooks } from 'node:module';
import type { Context } from '../../../src/app/context.ts';
import { AT_MOST, type Corpus, type Engine, fuse, type Shown } from './data.ts';

// A+ joins lists 20 deep, as B and C do (the plan's ruling), and the product stops at 5. So its two
// limits, and nothing else, are raised as its source loads; each ranks first and cuts after, so A's
// own 5 are the first 5 of the 20.
export const DEEP = 20;

const raised = new Set<string>();
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    const name = /\/src\/app\/(search|item-search)\.ts$/.exec(url)?.[1];
    if (!name) return loaded;
    const limit = name === 'search' ? 'TURN_HITS_AT_MOST' : 'ITEM_HITS_AT_MOST';
    const line = `export const ${limit} = ${AT_MOST};`;
    const source = String(loaded.source);
    if (!source.includes(line)) throw new Error(`${url} has no "${line}"`);
    raised.add(name);
    return { ...loaded, source: source.replace(line, `export const ${limit} = ${DEEP};`) };
  },
});

const { searchProject } = await import('../../../src/app/search.ts');
const { memoryContext } = await import('../../../src/app/testing.ts');
// Loaded before the hook (by an earlier import), the limits would still be 5.
if (raised.size !== 2) throw new Error('the product search was loaded before engine-a');

const made = new WeakMap<Corpus, Context>();

export function seed(corpus: Corpus): Context {
  const context = memoryContext();
  const { db } = context;
  db.exec('BEGIN');
  db.prepare("INSERT INTO collections (name, prefix, next_seq) VALUES ('Bench', 'B', 1)").run();
  const item = db.prepare(
    `INSERT INTO items (id, collection, seq, title, state, fields, created_at, updated_at,
       created_by_kind, created_by_name) VALUES (?, 'Bench', ?, ?, ?, ?, ?, ?, 'agent', 'claude')`,
  );
  const event = db.prepare(
    `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
     VALUES (?, 'note_answered', 'agent', 'claude', ?, ?)`,
  );
  corpus.items.forEach((each, at) => {
    item.run(
      each.id,
      at + 1,
      each.title,
      each.state,
      JSON.stringify(each.fields ?? {}),
      each.at,
      each.at,
    );
    for (const note of each.notes ?? []) {
      const text = typeof note === 'string' ? note : (note.text ?? '');
      event.run(each.id, each.at, JSON.stringify({ text }));
    }
  });
  const message = db.prepare(
    `INSERT INTO conversation_messages (id, author, author_name, text, at, root)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const each of [...corpus.messages].sort((a, b) => a.id - b.id))
    message.run(
      each.id,
      each.author === 'person' ? 'person' : 'assistant',
      each.author,
      each.text,
      each.at,
      each.root,
    );
  db.exec('COMMIT');
  return context;
}

function context(corpus: Corpus): Context {
  const kept = made.get(corpus) ?? seed(corpus);
  made.set(corpus, kept);
  return kept;
}

// One search, 20 deep.
export function searchDeep(corpus: Corpus, query: string): Shown {
  const found = searchProject(context(corpus), query, { conversation: true });
  return { turns: found.turns.map(({ turn }) => turn), items: found.items.map(({ id }) => id) };
}

export const engineA: Engine = async (corpus, queries) => {
  const { turns, items } = searchDeep(corpus, queries[0] ?? '');
  return { turns: turns.slice(0, AT_MOST), items: items.slice(0, AT_MOST) };
};

export const engineAPlus: Engine = async (corpus, queries) => {
  const each = queries.map((query) => searchDeep(corpus, query));
  return {
    turns: fuse(each.map(({ turns }) => turns)).slice(0, AT_MOST),
    items: fuse(each.map(({ items }) => items)).slice(0, AT_MOST),
  };
};
