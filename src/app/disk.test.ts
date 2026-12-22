import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errores } from '../core/board/testing.ts';
import { HEAVY_BYTES } from '../core/disk.ts';
import { diskView, finishFreeing, freeDue, recordFreeing, setFreeAfter } from './disk.ts';
import { sizeOf } from './disk-size.ts';
import { attachEvidence, evidenceFile, evidenceReadPath, evidenceToServe } from './evidence.ts';
import { createItem, showItem } from './items.ts';
import { dropItem } from './next.ts';
import { previewDir } from './previews.ts';
import type { Project } from './project.ts';
import { IDENTITY, memoryContext, projectOf, publishAs } from './testing.ts';

// L23: the person may free the heavy files of items closed long ago. Nothing is freed by default, an
// open item and what it shares are never touched, nothing outside the project's folder in the Otea
// home is, the record stays, and a kill at any step is finished by the next look.

const you = { kind: 'human' as const, name: 'fede' };
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const at = (days: number) => () => new Date(START + days * DAY).toISOString();
const NOW = at(200);

let home: string;
let env: Record<string, string>;
let project: Project;
let files: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'otea-disk-'));
  env = { OTEA_HOME: home };
  const dataDir = join(home, 'data', IDENTITY.id);
  mkdirSync(dataDir, { recursive: true });
  files = mkdtempSync(join(tmpdir(), 'otea-disk-files-'));
  const ctx = memoryContext();
  publishAs(ctx, errores(), 'berr', at(0));
  project = { ...projectOf(files, ctx), storage: 'common', dataDir };
});
afterEach(() => {
  project.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  rmSync(files, { recursive: true, force: true, maxRetries: 10 });
});

const item = (title: string) =>
  createItem(project, { collection: 'Errores', title, actor: you, channel: 'ui' }, at(0)).id;

const attach = (id: string, name: string, content: string | Buffer) => {
  const path = join(files, name);
  writeFileSync(path, content);
  return attachEvidence(project, { id, path, actor: you, channel: 'ui' }, at(0));
};

const close = (id: string, day = 1) =>
  dropItem(
    project,
    { id, actor: you, channel: 'ui', motive: 'Rechazado', reason: 'done with it' },
    at(day),
  );

const stored = (sha256: string) => existsSync(evidenceFile(project.dataDir, sha256));
const entriesOf = (id: string) => showItem(project, id, { actor: you, channel: 'ui' }).evidence;
const freedAt = (id: string, file: number) =>
  entriesOf(id).find((entry) => entry.id === file)?.freedAt;

// A closed item with a picture, a small log and a large log.
function closedItem(title = 'Closed', day = 1) {
  const id = item(title);
  const picture = attach(id, 'shot.png', `picture of ${title}`);
  const note = attach(id, 'run.log', `short log of ${title}`);
  const big = attach(id, 'trace.log', Buffer.alloc(HEAVY_BYTES, title.length));
  close(id, day);
  return { id, picture, note, big };
}

describe('what is freed', () => {
  it('is nothing until the person chooses a time', () => {
    const { picture, big } = closedItem();
    expect(freeDue(project, env, NOW)).toEqual({ files: 0, bytes: 0 });
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(diskView(project, env, NOW).after).toBe('never');
  });

  it('is the heavy files of items closed that long ago, and their record stays', () => {
    const { id, picture, note, big } = closedItem();
    const preview = previewDir(project.dataDir, picture.sha256, 'image');
    mkdirSync(preview, { recursive: true });
    writeFileSync(join(preview, 'w320.webp'), 'small picture');
    const named = evidenceReadPath(project.dataDir, picture) as string;
    const heavy = Buffer.byteLength('picture of Closed') + 'small picture'.length + HEAVY_BYTES;
    const shown = diskView(project, env, NOW);
    expect(shown.plans[90]).toEqual({ items: 1, files: 2, bytes: heavy });
    const before = sizeOf(project.dataDir).bytes;

    expect(setFreeAfter(project, env, 90, NOW)).toEqual({ files: 2, bytes: heavy });

    expect(before - sizeOf(project.dataDir).bytes).toBe(heavy);
    expect(stored(picture.sha256)).toBe(false);
    expect(stored(big.sha256)).toBe(false);
    expect(existsSync(preview)).toBe(false);
    expect(existsSync(named)).toBe(false);
    // The text stays, and every entry keeps its name, size and date.
    expect(stored(note.sha256)).toBe(true);
    const after = entriesOf(id);
    expect(after.map(({ filename, size }) => [filename, size])).toEqual([
      ['shot.png', 'picture of Closed'.length],
      ['run.log', 'short log of Closed'.length],
      ['trace.log', HEAVY_BYTES],
    ]);
    expect(freedAt(id, picture.id)).toBe(NOW());
    expect(freedAt(id, note.id)).toBeUndefined();
    expect(() => evidenceToServe(project, String(picture.id))).toThrow(/freed/);
    expect(diskView(project, env, NOW).freed).toEqual({ files: 2, bytes: heavy, at: NOW() });
  });

  it('keeps an open item, and an item closed more recently than the time chosen', () => {
    const open = item('Open');
    const kept = attach(open, 'open.png', 'an open picture');
    const recent = closedItem('Recent', 180);
    setFreeAfter(project, env, 30, at(200));
    expect(stored(recent.picture.sha256)).toBe(true);
    setFreeAfter(project, env, 180, at(200));
    expect(stored(kept.sha256)).toBe(true);
    expect(stored(recent.picture.sha256)).toBe(true);
  });

  it('keeps a file an open item also uses, and one the conversation holds', () => {
    const closed = item('Closed');
    const shared = attach(closed, 'same.png', 'the same bytes');
    const said = attach(closed, 'said.png', 'bytes said in the conversation');
    close(closed);
    const open = item('Open');
    attach(open, 'other-name.png', 'the same bytes');
    project.db
      .prepare(
        `INSERT INTO conversation_messages (author, author_name, text, at)
         VALUES ('person', 'fede', 'look', ?)`,
      )
      .run(at(0)());
    project.db
      .prepare(
        `INSERT INTO conversation_attachments (message_id, filename, content_type, kind, size, sha256)
         VALUES (1, 'said.png', 'image/png', 'image', ?, ?)`,
      )
      .run(said.size, said.sha256);
    expect(diskView(project, env, NOW).plans[30]).toEqual({ items: 0, files: 0, bytes: 0 });
    setFreeAfter(project, env, 30, NOW);
    expect(stored(shared.sha256) && stored(said.sha256)).toBe(true);
    expect(freedAt(closed, shared.id)).toBeUndefined();
  });
});

describe('what is never touched', () => {
  it('is another project, even with the same bytes', () => {
    const { picture } = closedItem();
    const other = join(home, 'data', 'other-bbbbbb', 'evidence');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, picture.sha256), 'picture of Closed');
    setFreeAfter(project, env, 30, NOW);
    expect(stored(picture.sha256)).toBe(false);
    expect(readFileSync(join(other, picture.sha256), 'utf8')).toBe('picture of Closed');
  });

  it('is anything outside the Otea home', () => {
    const { picture } = closedItem();
    const elsewhere = { ...project, storage: 'local' as const };
    expect(diskView(elsewhere, env, NOW).available).toBe(false);
    expect(() => setFreeAfter(elsewhere, env, 30, NOW)).toThrow(/repository/);
    const away = { OTEA_HOME: join(files, 'other-home') };
    expect(() => setFreeAfter(project, away, 30, NOW)).toThrow();
    expect(stored(picture.sha256)).toBe(true);
  });

  it('is what a link points at', () => {
    const { picture } = closedItem();
    const mine = join(files, 'mine');
    mkdirSync(mine);
    writeFileSync(join(mine, 'precious.txt'), 'mine');
    // A link inside the folder of a freed file's copies goes as a link.
    mkdirSync(join(project.dataDir, 'files', String(picture.id)), { recursive: true });
    symlinkSync(mine, join(project.dataDir, 'files', String(picture.id), 'up'), 'junction');
    setFreeAfter(project, env, 30, NOW);
    expect(stored(picture.sha256)).toBe(false);
    expect(readFileSync(join(mine, 'precious.txt'), 'utf8')).toBe('mine');
  });

  it('is a folder of evidence that is a link', () => {
    const { picture } = closedItem();
    const moved = join(files, 'moved');
    mkdirSync(moved);
    writeFileSync(join(moved, picture.sha256), 'picture of Closed');
    rmSync(join(project.dataDir, 'evidence'), { recursive: true });
    symlinkSync(moved, join(project.dataDir, 'evidence'), 'junction');
    expect(() => setFreeAfter(project, env, 30, NOW)).toThrow(/link/);
    expect(existsSync(join(moved, picture.sha256))).toBe(true);
  });
});

describe('a kill between the record and the delete', () => {
  const chosen = () => {
    const made = closedItem();
    project.db
      .prepare('INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, 30, ?)')
      .run(NOW());
    return made;
  };

  it('says nothing is freed until it is, and the next look finishes it', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(diskView(project, env, NOW)).toMatchObject({ finishing: 2, freed: { files: 0 } });

    expect(finishFreeing(project, env, NOW).files).toBe(2);
    expect(stored(picture.sha256)).toBe(false);
    expect(freedAt(id, picture.id)).toBe(NOW());
    expect(diskView(project, env, NOW).finishing).toBe(0);
  });

  it('is finished too when the file went and the record did not say so', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    rmSync(evidenceFile(project.dataDir, picture.sha256));
    finishFreeing(project, env, NOW);
    expect(freedAt(id, picture.id)).toBe(NOW());
  });

  it('keeps a file an open item took in the meantime', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    const open = item('Open');
    attach(open, 'again.png', 'picture of Closed');
    finishFreeing(project, env, NOW);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
  });

  it('shows a freed file again once the same bytes are attached again', () => {
    const { id, picture } = closedItem();
    setFreeAfter(project, env, 30, NOW);
    expect(freedAt(id, picture.id)).toBe(NOW());
    attach(item('Open'), 'again.png', 'picture of Closed');
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(evidenceToServe(project, String(picture.id)).evidence.id).toBe(picture.id);
  });

  it('is dropped when the person chooses never before it happened', () => {
    const { picture } = chosen();
    recordFreeing(project, env, NOW);
    setFreeAfter(project, env, 'never', NOW);
    finishFreeing(project, env, NOW);
    expect(stored(picture.sha256)).toBe(true);
    expect(diskView(project, env, NOW).finishing).toBe(0);
  });
});
