import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { searchWords, wordsHeld } from '../core/search-words.ts';
import { selectSearchable } from '../store/conversation.ts';
import { MIGRATIONS } from '../store/migrations.ts';
import { selectProjectIdentity } from '../store/queries.ts';
import type { Context } from './context.ts';
import { listProjects, withRegistry } from './home.ts';
import { type ItemHit, itemHitLines, searchItems } from './item-search.ts';
import { localProjects } from './machine.ts';
import { databasePath, type Env, oteaDir, type Project } from './project.ts';
import { searchTopics, topicLine } from './topics.ts';

// otea search: what was said or decided before. An agent looks here before it asks the person
// about it: in the items (title, fields, the whole thread: notes, answers, handoff notes) and, for
// the project's assistant alone, in the conversation with the person. Both are ranked the same way:
// by how many of the words searched a hit holds, then the latest; five of each at most.

export const TURN_HITS_AT_MOST = 5;

const SAID_MAX = 200;

const short = (text: string) => {
  const line = text.trim().replace(/\s+/g, ' ');
  return line.length <= SAID_MAX ? line : `${line.slice(0, SAID_MAX - 1).trimEnd()}…`;
};

// A turn of the conversation found: the message that holds the most of the words (`said`, by whom
// and when), and the question that began the turn, when that is another message.
export type TurnHit = {
  turn: number;
  said: string;
  by: string;
  at: string;
  asked?: string;
};

// `conversation`: whether the conversation was searched. It is only for the assistant, and only in
// the project it is the assistant of.
export type Found = {
  items: ItemHit[];
  turns: TurnHit[];
  // The conversation's topics whose name, items or words hold the search (the assistant's, as the
  // turns are): id, name, where it stands and its last date, read as the desk reads them.
  topics: { id: string; line: string }[];
  conversation: boolean;
};

export type ProjectRef = { id: string; name: string; folder?: string | undefined };

// The turns of the conversation that hold any of the words searched, the one holding the most first,
// then the newest. The message of a turn that holds the most words is the one shown, the latest
// when they tie.
function searchTurns(project: Pick<Project, 'db'>, search: string): TurnHit[] {
  const searched = searchWords(search);
  if (searched.length === 0) return [];
  const turns = new Map<number, ReturnType<typeof selectSearchable>>();
  for (const message of selectSearchable(project.db))
    turns.set(message.root, [...(turns.get(message.root) ?? []), message]);
  const hits = [...turns].flatMap(([turn, inTurn]) => {
    const score = wordsHeld(inTurn.map(({ text }) => text).join('\n'), searched);
    if (score === 0) return [];
    const top = inTurn.reduce((kept, each) => {
      const diff = wordsHeld(each.text, searched) - wordsHeld(kept.text, searched);
      return diff > 0 || (diff === 0 && each.id > kept.id) ? each : kept;
    });
    const first = inTurn.find((message) => message.id === turn);
    const hit: TurnHit = {
      turn,
      said: short(top.text),
      by: top.by,
      at: top.at,
      ...(first && first.id !== top.id ? { asked: short(first.text) } : {}),
    };
    return [{ hit, score }];
  });
  return hits
    .sort((a, b) => b.score - a.score || b.hit.turn - a.hit.turn)
    .slice(0, TURN_HITS_AT_MOST)
    .map(({ hit }) => hit);
}

// This project: its items, and its conversation only when `conversation` says the caller may read it
// (the assistant: the CLI decides, as `otea conversation` does).
export function searchProject(
  project: Pick<Project, 'db'> & Partial<Context>,
  search: string,
  look: { conversation: boolean },
): Found {
  return {
    items: searchItems(project, search),
    turns: look.conversation ? searchTurns(project, search) : [],
    topics: look.conversation
      ? searchTopics(project as Context, search)
          .topics.slice(0, TURN_HITS_AT_MOST)
          .map((topic) => ({ id: topic.id, line: topicLine(topic) }))
      : [],
    conversation: look.conversation,
  };
}

// A project of this computer other than the one asked in, found without opening it.
export type Candidate = {
  id: string;
  name: string;
  folder?: string | undefined;
  database: string;
};

export type FoundIn = { project: ProjectRef; found: Found };
export type Skipped = { name: string; reason: string };

// The other projects of this computer, from the registry and the local projects the machine
// remembers, read and never changed: opening a project is a write (it migrates the database, syncs
// its boards), and the machine forgets a local project whose folder is gone.
export function candidatesOf(
  env: Env,
  machine: Parameters<typeof localProjects>[0],
  currentId: string,
): Candidate[] {
  const registered = (withRegistry(env, listProjects) ?? [])
    .filter(({ id }) => id !== currentId)
    .map(
      (project): Candidate => ({
        id: project.id,
        name: project.name,
        folder: project.paths.find((path) => !path.missing)?.path,
        database: databasePath(project.dataDir),
      }),
    );
  const known = new Set([currentId, ...registered.map(({ id }) => id)]);
  const local = localProjects(machine)
    .filter(({ id }) => !known.has(id))
    .map(
      ({ id, root }): Candidate => ({
        id,
        name: basename(root) || id,
        folder: existsSync(root) ? root : undefined,
        database: databasePath(oteaDir(root)),
      }),
    );
  return [...registered, ...local].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

type Opened = { db: DatabaseSync; name?: string | undefined } | { problem: string };

// A project's database opened to read: no migration, no journal change. One made by another Otea
// than this is not read, whatever shape it has, and says so.
function openToRead(database: string): Opened {
  if (!existsSync(database)) return { problem: `its data is missing (${database})` };
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(database, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 2000');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
    if (version > MIGRATIONS.length) {
      db.close();
      return {
        problem: `it was made by a newer Otea (schema ${version}; this one knows up to ${MIGRATIONS.length}): update Otea to search it`,
      };
    }
    if (version < MIGRATIONS.length) {
      db.close();
      return {
        problem: `it was made by an older Otea (schema ${version}): open it once with otea, in its folder, to bring it up to date`,
      };
    }
    return { db, name: selectProjectIdentity(db)?.name };
  } catch (error) {
    db?.close();
    return {
      problem: `it could not be read (${error instanceof Error ? error.message : String(error)})`,
    };
  }
}

// The items of the other projects that hold the words, each project with its folder to open a hit
// from. Never their conversations: those are each project's assistant's. A project that cannot be
// read is listed in `skipped` with why, and nothing of it is changed.
export function searchElsewhere(
  candidates: readonly Candidate[],
  search: string,
): { found: FoundIn[]; skipped: Skipped[] } {
  const found: FoundIn[] = [];
  const skipped: Skipped[] = [];
  for (const candidate of candidates) {
    const opened = openToRead(candidate.database);
    if ('problem' in opened) {
      skipped.push({ name: candidate.name, reason: opened.problem });
      continue;
    }
    try {
      const items = searchItems(opened, search);
      if (items.length > 0) {
        found.push({
          project: {
            id: candidate.id,
            name: opened.name ?? candidate.name,
            folder: candidate.folder,
          },
          found: { items, turns: [], topics: [], conversation: false },
        });
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      skipped.push({ name: candidate.name, reason: `it could not be read (${why})` });
    } finally {
      opened.db.close();
    }
  }
  return { found, skipped };
}

const day = (at: string) => at.slice(0, 10);

function turnLines(turn: TurnHit): string[] {
  return [
    `  ${day(turn.at)}  turn ${turn.turn}  ${turn.by}: ${turn.said}`,
    ...(turn.asked ? [`      asked: ${turn.asked}`] : []),
    `      read it: otea conversation --since ${Math.max(0, turn.turn - 1)}`,
  ];
}

// The command that opens an item of another project: from that project's folder, since an id means
// the project it is run in.
function openLine(project: ProjectRef, id: string): string {
  return project.folder === undefined
    ? `    open: ${id} is in ${project.name}, whose folder is missing: run otea show ${id} from it`
    : `    open: cd "${project.folder}" && otea show ${id}`;
}

// What a search found as lines, each kind said and how to open it: an item of this project by
// otea show <id>, of another by the command that opens it there, a turn of the conversation by its
// date and number and the command the assistant reads it with. A conversation that was not searched
// is said, and so is a project that could not be read. `entries` carry their project when it is
// another's.
export function searchText(
  entries: readonly { project?: ProjectRef; found: Found }[],
  search: string,
  notes: readonly string[] = [],
  skipped: readonly Skipped[] = [],
): string {
  const found = entries.filter(
    ({ found: each }) => each.items.length + each.turns.length + each.topics.length > 0,
  );
  const blocks = found.flatMap(({ project, found: each }) => {
    const out: string[] = [];
    if (each.items.length > 0)
      out.push(
        [
          project ? `Items in ${project.name}:` : 'Items (otea show <id>):',
          ...each.items.flatMap((hit) =>
            project
              ? [
                  ...itemHitLines(hit, `${project.name}  ${hit.id}  ${hit.title}`),
                  openLine(project, hit.id),
                ]
              : itemHitLines(hit),
          ),
        ].join('\n'),
      );
    if (each.topics.length > 0)
      out.push(
        [
          'Topics of the conversation (otea conversation --topic <id> reads one; say --topic <id> reuses it):',
          ...each.topics.map(({ line }) => `  ${line}`),
        ].join('\n'),
      );
    if (each.turns.length > 0)
      out.push(
        [
          'Conversation with the assistant (Assistant view, best match first; the desk opens a turn by its number):',
          ...each.turns.flatMap(turnLines),
        ].join('\n'),
      );
    return out;
  });
  const unsearched = entries.some(({ project, found: each }) => !project && !each.conversation)
    ? [
        "The conversation with the assistant was not searched: only the project's assistant reads it.",
      ]
    : [];
  const tail = [
    ...unsearched,
    ...notes,
    ...(skipped.length === 0
      ? []
      : ['Not searched:', ...skipped.map(({ name, reason }) => `  ${name}: ${reason}`)]),
  ];
  const head = blocks.length > 0 ? blocks : [`Nothing found for "${search.trim()}".`];
  return [...head, ...(tail.length > 0 ? [tail.join('\n')] : [])].join('\n\n');
}
