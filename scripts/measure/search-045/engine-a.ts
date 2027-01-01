// A and A+: the product's own search of 0.43.0 (src/app/search.ts, searchProject) over a real Otea
// database in memory, filled with the corpus. No logic of the search is copied here: this file only
// writes the rows it reads.

import type { Context } from '../../../src/app/context.ts';
import { searchProject } from '../../../src/app/search.ts';
import { memoryContext } from '../../../src/app/testing.ts';
import { AT_MOST, type Corpus, type Engine, fuse, type Shown } from './data.ts';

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

function once(corpus: Corpus, query: string): Shown {
  const found = searchProject(context(corpus), query, { conversation: true });
  return { turns: found.turns.map(({ turn }) => turn), items: found.items.map(({ id }) => id) };
}

export const engineA: Engine = async (corpus, queries) => once(corpus, queries[0] ?? '');

export const engineAPlus: Engine = async (corpus, queries) => {
  const each = queries.map((query) => once(corpus, query));
  return {
    turns: fuse(each.map(({ turns }) => turns)).slice(0, AT_MOST),
    items: fuse(each.map(({ items }) => items)).slice(0, AT_MOST),
  };
};
