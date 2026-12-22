import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errores } from '../core/board/testing.ts';
import { HEAVY_BYTES, TRASH_DAYS } from '../core/disk.ts';
import { updateItemState } from '../store/queries.ts';
import {
  diskView,
  finishFreeing,
  freeDue,
  recordFreeing,
  restoreFiles,
  setFreeAfter,
  trashFile,
} from './disk.ts';
import { sizeOf } from './disk-size.ts';
import { attachEvidence, evidenceFile, evidenceReadPath, evidenceToServe } from './evidence.ts';
import { remakePreviews } from './facts.ts';
import { createItem, showItem } from './items.ts';
import { dropItem } from './next.ts';
import { previewDir } from './previews.ts';
import type { Project } from './project.ts';
import { IDENTITY, memoryContext, projectOf, publishAs } from './testing.ts';

// L23: the person may free the heavy files of items closed long ago. Nothing is freed by default, an
// open item and what it shares are never touched, nothing outside the project's folder in the Otea
// home is, the record stays, what goes waits 7 days in the project's trash, and a kill at any step is
// finished by the next look.

const you = { kind: 'human' as const, name: 'fede' };
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const at = (days: number) => () => new Date(START + days * DAY).toISOString();
// The computer has been on all along: its uptime goes with the days.
const up = (days: number) => () => days * 86_400;
const NOW = at(200);
const UP = up(200);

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
const trashed = (sha256: string) => existsSync(trashFile(project.dataDir, sha256));
const entriesOf = (id: string) => showItem(project, id, { actor: you, channel: 'ui' }).evidence;
const entry = (id: string, file: number) => entriesOf(id).find((each) => each.id === file);
const freedAt = (id: string, file: number) => entry(id, file)?.freedAt;
const view = (day = 200) => diskView(project, env, at(day));
const free = (after: 30 | 90 | 180 | 'never', day = 200) =>
  setFreeAfter(project, env, after, at(day), up(day));
const look = (day: number, uptime = up(day)) => finishFreeing(project, env, at(day), uptime);

// A closed item with a picture, a small log and a large log.
function closedItem(title = 'Closed', day = 1) {
  const id = item(title);
  const picture = attach(id, 'shot.png', `picture of ${title}`);
  const note = attach(id, 'run.log', `short log of ${title}`);
  const big = attach(id, 'trace.log', Buffer.alloc(HEAVY_BYTES, title.length));
  close(id, day);
  return { id, picture, note, big };
}

const HEAVY = 'picture of Closed'.length + HEAVY_BYTES;

const previewOf = (sha256: string, kind: 'image' | 'pdf') => {
  const dir = previewDir(project.dataDir, sha256, kind);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'w320.webp'), 'small picture');
  return dir;
};
const PREVIEW = 'small picture'.length;

describe('what is freed', () => {
  it('is nothing until the person chooses a time', () => {
    const { picture, big } = closedItem();
    expect(freeDue(project, env, NOW, UP)).toEqual({ trashed: { files: 0, bytes: 0 }, gone: 0 });
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(view().after).toBe('never');
  });

  it('is the heavy files of items closed that long ago: they go to the trash, the record stays', () => {
    const { id, picture, note, big } = closedItem();
    const preview = previewOf(picture.sha256, 'image');
    const named = evidenceReadPath(project.dataDir, picture) as string;
    expect(view().plans[90]).toEqual({ items: 1, files: 2, bytes: HEAVY, previews: PREVIEW });
    const before = sizeOf(project.dataDir).bytes;

    expect(free(90)).toEqual({ trashed: { files: 2, bytes: HEAVY }, gone: PREVIEW });

    // Only the previews have left the disk: the files wait in the trash, and are said apart.
    expect(before - sizeOf(project.dataDir).bytes).toBe(PREVIEW);
    expect(stored(picture.sha256) || stored(big.sha256)).toBe(false);
    expect(trashed(picture.sha256) && trashed(big.sha256)).toBe(true);
    expect(existsSync(preview)).toBe(false);
    expect(existsSync(named)).toBe(false);
    expect(view().freed).toEqual({ files: 0, bytes: PREVIEW, at: NOW() });
    const deletesAt = at(200 + TRASH_DAYS)();
    expect(view().trash).toEqual({
      files: 2,
      bytes: HEAVY,
      items: [{ id, title: 'Closed', files: 2, bytes: HEAVY, deletesAt }],
    });
    // The text stays, and every entry keeps its name, size and date.
    expect(stored(note.sha256)).toBe(true);
    expect(entriesOf(id).map(({ filename, size }) => [filename, size])).toEqual([
      ['shot.png', 'picture of Closed'.length],
      ['run.log', 'short log of Closed'.length],
      ['trace.log', HEAVY_BYTES],
    ]);
    expect(entry(id, picture.id)).toMatchObject({ freedAt: NOW(), deletesAt });
    expect(freedAt(id, note.id)).toBeUndefined();
    expect(() => evidenceToServe(project, String(picture.id))).toThrow(/freed/);
  });

  it('keeps an open item, and an item closed more recently than the time chosen', () => {
    const open = item('Open');
    const kept = attach(open, 'open.png', 'an open picture');
    const recent = closedItem('Recent', 180);
    free(30);
    expect(stored(recent.picture.sha256)).toBe(true);
    free(180);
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
    expect(view().plans[30]).toEqual({ items: 0, files: 0, bytes: 0, previews: 0 });
    free(30);
    expect(stored(shared.sha256) && stored(said.sha256)).toBe(true);
    expect(freedAt(closed, shared.id)).toBeUndefined();
  });
});

describe('the previews of a closed item past the time', () => {
  it('go without the trash, and are made again when the file is opened', () => {
    const id = item('Closed');
    const paper = attach(id, 'plan.pdf', 'a small document');
    close(id);
    const preview = previewOf(paper.sha256, 'pdf');
    project.db
      .prepare(`UPDATE evidence_facts SET state = 'ready', facts = ? WHERE sha256 = ?`)
      .run(JSON.stringify({ previews: { widths: [320], type: 'webp' } }), paper.sha256);
    const state = () =>
      project.db.prepare('SELECT state FROM evidence_facts WHERE sha256 = ?').get(paper.sha256)
        ?.state;

    expect(view().plans[30]).toEqual({ items: 0, files: 0, bytes: 0, previews: PREVIEW });
    free(30);
    expect(existsSync(preview)).toBe(false);
    expect(stored(paper.sha256)).toBe(true);

    remakePreviews(project, paper, NOW);
    expect(state()).toBe('pending');
  });
});

describe('the trash', () => {
  const inTrash = () => {
    const made = closedItem();
    free(30);
    return made;
  };

  it(`deletes a file after ${TRASH_DAYS} days counted as lived, and only then says it left the disk`, () => {
    const { id, picture } = inTrash();
    for (let day = 201; day < 200 + TRASH_DAYS; day++) look(day);
    expect(trashed(picture.sha256)).toBe(true);
    expect(view().freed.files).toBe(0);

    expect(look(200 + TRASH_DAYS).gone).toBe(HEAVY);

    expect(trashed(picture.sha256) || stored(picture.sha256)).toBe(false);
    expect(entry(id, picture.id)?.freedAt).toBe(NOW());
    expect(entry(id, picture.id)?.deletesAt).toBeUndefined();
    expect(view().freed).toMatchObject({ files: 2, bytes: HEAVY });
    expect(view().trash).toEqual({ files: 0, bytes: 0, items: [] });
  });

  it('counts a clock that jumps as no more than the computer was on', () => {
    const { picture } = inTrash();
    look(260, () => 200 * 86_400 + 90);
    expect(trashed(picture.sha256)).toBe(true);
    // A computer off for a month counts one day.
    look(290, () => 40);
    expect(trashed(picture.sha256)).toBe(true);
  });

  it('gives a file back, by its item or by itself, and never frees that one again', () => {
    const { id, picture, big } = inTrash();
    expect(restoreFiles(project, env, { evidence: picture.id }, at(202))).toEqual({
      files: 1,
      bytes: picture.size,
    });
    expect(readFileSync(evidenceFile(project.dataDir, picture.sha256), 'utf8')).toBe(
      'picture of Closed',
    );
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(freedAt(id, big.id)).toBe(NOW());

    expect(restoreFiles(project, env, { item: id }, at(202)).files).toBe(1);
    free(30, 250);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(() => restoreFiles(project, env, { item: id }, at(250))).toThrow(/trash/);
  });

  it('gives everything back when the person chooses never, or the item opens again', () => {
    const { id, picture, big } = inTrash();
    updateItemState(project.db, id, 'sfill:doing', at(201)());
    look(201);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();

    updateItemState(project.db, id, 'closed:discarded', at(201)());
    free(30, 250);
    expect(trashed(picture.sha256)).toBe(true);
    free('never', 251);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
  });
});

describe('what is never touched', () => {
  it('is another project, even with the same bytes', () => {
    const { picture } = closedItem();
    const other = join(home, 'data', 'other-bbbbbb', 'evidence');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, picture.sha256), 'picture of Closed');
    free(30);
    expect(stored(picture.sha256)).toBe(false);
    expect(readFileSync(join(other, picture.sha256), 'utf8')).toBe('picture of Closed');
  });

  it('is anything outside the Otea home', () => {
    const { picture } = closedItem();
    const elsewhere = { ...project, storage: 'local' as const };
    expect(diskView(elsewhere, env, NOW).available).toBe(false);
    expect(() => setFreeAfter(elsewhere, env, 30, NOW, UP)).toThrow(/repository/);
    const away = { OTEA_HOME: join(files, 'other-home') };
    expect(() => setFreeAfter(project, away, 30, NOW, UP)).toThrow();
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
    free(30);
    expect(stored(picture.sha256)).toBe(false);
    expect(readFileSync(join(mine, 'precious.txt'), 'utf8')).toBe('mine');
  });

  it.each(['evidence', 'trash'])('is a folder of %s that is a link', (folder) => {
    const { picture } = closedItem();
    const moved = join(files, 'moved');
    mkdirSync(moved);
    writeFileSync(join(moved, picture.sha256), 'picture of Closed');
    rmSync(join(project.dataDir, folder), { recursive: true, force: true });
    symlinkSync(moved, join(project.dataDir, folder), 'junction');
    expect(() => free(30)).toThrow(/link/);
    expect(existsSync(join(moved, picture.sha256))).toBe(true);
  });
});

describe('a kill at any step', () => {
  const chosen = () => {
    const made = closedItem();
    project.db
      .prepare('INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, 30, ?)')
      .run(NOW());
    return made;
  };
  const move = (from: string, to: string) => {
    mkdirSync(join(to, '..'), { recursive: true });
    renameSync(from, to);
  };

  it('says nothing is freed until it is, and the next look finishes it', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(view()).toMatchObject({ finishing: 2, trash: { files: 0 } });

    expect(look(200).trashed.files).toBe(2);
    expect(trashed(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBe(NOW());
    expect(view().finishing).toBe(0);
  });

  it('is finished when the file moved and the record did not say so', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    move(evidenceFile(project.dataDir, picture.sha256), trashFile(project.dataDir, picture.sha256));
    look(200);
    expect(freedAt(id, picture.id)).toBe(NOW());
  });

  it('is finished when a file came back and the record did not say so', () => {
    const { id, picture } = chosen();
    look(200);
    freeDue(project, env, NOW, UP);
    move(trashFile(project.dataDir, picture.sha256), evidenceFile(project.dataDir, picture.sha256));
    look(201);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(stored(picture.sha256)).toBe(true);
  });

  it('is finished when a file was deleted and the record did not say so', () => {
    const { id, picture } = chosen();
    freeDue(project, env, NOW, UP);
    rmSync(trashFile(project.dataDir, picture.sha256));
    look(201);
    expect(entry(id, picture.id)?.freedAt).toBe(NOW());
    expect(entry(id, picture.id)?.deletesAt).toBeUndefined();
  });

  it('keeps a file an open item took in the meantime', () => {
    const { id, picture } = chosen();
    recordFreeing(project, env, NOW);
    attach(item('Open'), 'again.png', 'picture of Closed');
    look(200);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
  });

  it('shows a freed file again once the same bytes are attached again', () => {
    const { id, picture } = closedItem();
    free(30);
    attach(item('Open'), 'again.png', 'picture of Closed');
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(evidenceToServe(project, String(picture.id)).evidence.id).toBe(picture.id);
    // The copy the trash still had is the same file: it goes.
    look(201);
    expect(trashed(picture.sha256)).toBe(false);
  });

  it('is dropped when the person chooses never before it happened', () => {
    const { picture } = chosen();
    recordFreeing(project, env, NOW);
    free('never');
    look(200);
    expect(stored(picture.sha256)).toBe(true);
    expect(view().finishing).toBe(0);
  });
});
