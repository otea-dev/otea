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
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errores } from '../core/board/testing.ts';
import { HEAVY_BYTES, TRASH_DAYS } from '../core/disk.ts';
import { updateItemState } from '../store/queries.ts';
import { captureToBandeja } from './bandeja.ts';
import { archiveBoard, deleteBoardForever } from './board-archive.ts';
import { postPersonMessage } from './conversation.ts';
import {
  diskLooker,
  diskView,
  finishFreeing,
  freeDue,
  recordFreeing,
  restoreFiles,
  setFreeAfter,
  trashFile,
  useDiskHook,
} from './disk.ts';
import { sizeOf } from './disk-size.ts';
import {
  attachEvidence,
  evidenceFile,
  evidenceReadPath,
  evidenceToServe,
  namedReadCopy,
} from './evidence.ts';
import { remakePreviews, sweepFacts } from './facts.ts';
import { createItem, showItem } from './items.ts';
import { dropItem } from './next.ts';
import { previewDir, useRunner } from './previews.ts';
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
  useDiskHook(undefined);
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
const view = (day = 200) => diskView(project, env, at(day), up(day));
// The person's board has steps; a closed item opened again stands on its first one.
const stateOf = (id: string) =>
  String(project.db.prepare('SELECT state FROM items WHERE id = ?').get(id)?.state);
const reopen = (id: string, day = 200) => updateItemState(project.db, id, 'sfill', at(day)());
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
    const nothing = { trashed: { files: 0, bytes: 0 }, gone: 0, back: 0 };
    expect(freeDue(project, env, NOW, UP)).toEqual(nothing);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(view().after).toBe('never');
  });

  it('is the heavy files of items closed that long ago: they go to the trash, the record stays', () => {
    const { id, picture, note, big } = closedItem();
    const preview = previewOf(picture.sha256, 'image');
    const named = evidenceReadPath(project.dataDir, picture) as string;
    // A read copy takes room of its own, the one of a small file too.
    const small = evidenceReadPath(project.dataDir, note) as string;
    const made = PREVIEW + picture.size + note.size;
    expect(view().plans[90]).toEqual({ items: 1, files: 2, bytes: HEAVY, previews: made });
    const before = sizeOf(project.dataDir).bytes;

    const done = free(90);
    expect(done).toMatchObject({ trashed: { files: 2, bytes: HEAVY }, gone: made });

    // Only the previews and copies have left the disk: the files wait in the trash, and are said
    // apart.
    expect(before - sizeOf(project.dataDir).bytes).toBe(made);
    expect(existsSync(small)).toBe(false);
    expect(stored(picture.sha256) || stored(big.sha256)).toBe(false);
    expect(trashed(picture.sha256) && trashed(big.sha256)).toBe(true);
    expect(existsSync(preview)).toBe(false);
    expect(existsSync(named)).toBe(false);
    expect(view().freed).toEqual({ files: 0, bytes: made, at: NOW() });
    const daysLeft = TRASH_DAYS;
    expect(view().trash).toEqual({
      files: 2,
      bytes: HEAVY,
      items: [{ id, title: 'Closed', files: 2, bytes: HEAVY, daysLeft }],
    });
    // The text stays, and every entry keeps its name, size and date.
    expect(stored(note.sha256)).toBe(true);
    expect(entriesOf(id).map(({ filename, size }) => [filename, size])).toEqual([
      ['shot.png', 'picture of Closed'.length],
      ['run.log', 'short log of Closed'.length],
      ['trace.log', HEAVY_BYTES],
    ]);
    expect(entry(id, picture.id)).toMatchObject({ freedAt: NOW(), trashDaysLeft: daysLeft });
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

  it('includes the copies read of what was attached to the conversation or a note that long ago', () => {
    const file = (name: string) => [{ filename: name, bytes: Buffer.from(`bytes of ${name}`) }];
    const said = postPersonMessage(project, { text: 'look', files: file('said.png') }, at(0));
    const noted = captureToBandeja(project, { text: '', files: file('noted.png') }, at(0));
    const fresh = captureToBandeja(project, { text: '', files: file('fresh.png') }, at(199));
    const copyOf = (folder: string, { sha256, name }: { sha256: string; name: string }) => {
      const copy = namedReadCopy(project.dataDir, folder, { sha256, filename: name });
      if (!('path' in copy)) throw new Error(copy.problem);
      return copy.path;
    };
    const one = (attached: { id: number; sha256: string; name: string; size: number }[]) => {
      const [first] = attached;
      if (!first) throw new Error('nothing attached');
      return first;
    };
    const inTalk = one(said.message.attachments);
    const inNote = one(noted.entry.attachments);
    const recent = one(fresh.entry.attachments);
    const old = [copyOf(`m${inTalk.id}`, inTalk), copyOf(`b${inNote.id}`, inNote)];
    const kept = copyOf(`b${recent.id}`, recent);
    const made = inTalk.size + inNote.size;

    expect(view().plans[30]).toEqual({ items: 0, files: 0, bytes: 0, previews: made });
    expect(free('never').gone).toBe(0);
    expect(free(30).gone).toBe(made);
    expect(old.map((path) => existsSync(path))).toEqual([false, false]);
    expect(existsSync(kept)).toBe(true);
    expect(view().freed).toEqual({ files: 0, bytes: made, at: NOW() });
    // What was attached stays, and is copied again when it is read.
    expect([inTalk, inNote].every(({ sha256 }) => stored(sha256))).toBe(true);
    expect(existsSync(copyOf(`m${inTalk.id}`, inTalk))).toBe(true);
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

  it('are not counted as freed once made again, and are cleared again later', async () => {
    const id = item('Closed');
    // The header of a picture 1000 by 500; Notes hold the same bytes, so the file itself stays.
    const png = Buffer.alloc(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    png.writeUInt32BE(1000, 16);
    png.writeUInt32BE(500, 20);
    const wide = attach(id, 'wide.png', png);
    close(id);
    captureToBandeja(project, { text: '', files: [{ filename: 'wide.png', bytes: png }] }, NOW);
    const preview = previewOf(wide.sha256, 'image');
    project.db
      .prepare(`UPDATE evidence_facts SET state = 'ready', facts = ? WHERE sha256 = ?`)
      .run(
        JSON.stringify({ width: 1000, height: 500, previews: { widths: [320], type: 'webp' } }),
        wide.sha256,
      );
    free(30);
    expect(existsSync(preview)).toBe(false);
    expect(view().freed.bytes).toBe(PREVIEW);

    remakePreviews(project, wide, NOW);
    useRunner(async (_tool, args) => {
      writeFileSync(String(args.at(-1)), 'made again');
      return { ok: true, stdout: Buffer.alloc(0) };
    });
    await sweepFacts(project, { tools: { ffmpeg: 'fake' } });
    useRunner(undefined);
    expect(existsSync(preview)).toBe(true);
    expect(view().freed.bytes).toBe(0);

    freeDue(project, env, NOW, UP);
    expect(existsSync(preview)).toBe(false);
    expect(view().freed.bytes).toBeGreaterThan(0);
  });
});

describe('a copy cleared and then read again', () => {
  it('is counted once, however many times it goes', () => {
    const id = item('Closed');
    const note = attach(id, 'run.log', 'a short log');
    close(id);
    const read = () => String(evidenceReadPath(project.dataDir, note, project.db));
    const path = read();
    free(30);
    expect(existsSync(path)).toBe(false);
    expect(view().freed.bytes).toBe('a short log'.length);

    read();
    expect(view().freed.bytes).toBe(0);
    read();
    expect(view().freed.bytes).toBe(0);

    freeDue(project, env, NOW, UP);
    expect(existsSync(path)).toBe(false);
    expect(view().freed.bytes).toBe('a short log'.length);
  });
});

describe('a preview job of a file that moves', () => {
  it('leaves no preview behind', async () => {
    const id = item('Closed');
    // The header of a picture 1000 by 500: enough to ask a tool for a smaller one.
    const png = Buffer.alloc(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    png.writeUInt32BE(1000, 16);
    png.writeUInt32BE(500, 20);
    const wide = attach(id, 'wide.png', png);
    close(id);
    let moved = false;
    useRunner(async (_tool, args) => {
      if (!moved) free(30);
      moved = true;
      const out = String(args.at(-1));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, 'made late');
      return { ok: true, stdout: Buffer.alloc(0) };
    });
    await sweepFacts(project, { tools: { ffmpeg: 'fake' } });
    useRunner(undefined);
    expect(moved).toBe(true);
    expect(existsSync(previewDir(project.dataDir, wide.sha256, 'image'))).toBe(false);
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
    expect(view(199 + TRASH_DAYS).freed.files).toBe(0);

    expect(look(200 + TRASH_DAYS).gone).toBe(HEAVY);

    expect(trashed(picture.sha256) || stored(picture.sha256)).toBe(false);
    expect(entry(id, picture.id)?.freedAt).toBe(NOW());
    expect(entry(id, picture.id)?.trashDaysLeft).toBeUndefined();
    expect(view().freed).toMatchObject({ files: 2, bytes: HEAVY });
    expect(view().trash).toEqual({ files: 0, bytes: 0, items: [] });
  });

  it('says the days of use left, never a date that may have passed', () => {
    const { id, picture } = inTrash();
    const said = () => {
      try {
        evidenceToServe(project, String(picture.id));
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    // Nobody looked for a month: nothing of it counted, and no day has passed that is said.
    expect(entry(id, picture.id)?.trashDaysLeft).toBe(TRASH_DAYS);
    expect(said()).toContain(`deleted after ${TRASH_DAYS} more days of use`);
    for (let day = 201; day <= 203; day++) look(day);
    expect(entry(id, picture.id)?.trashDaysLeft).toBe(TRASH_DAYS - 3);
    expect(said()).not.toContain('until 2026');
  });

  it('says a file is freed once it is in the trash, though a copy of it is still held', () => {
    const { id, picture } = closedItem();
    const copy = dirname(evidenceReadPath(project.dataDir, picture) as string);
    useDiskHook((step, path) => {
      if (step === 'purging' && path === copy) throw new Error('held');
    });
    free(30);
    expect(trashed(picture.sha256) && existsSync(copy)).toBe(true);
    expect(freedAt(id, picture.id)).toBe(NOW());
    expect(view()).toMatchObject({ finishing: 0, trash: { files: 2 } });
    // The next look takes the copy away once it is let go.
    useDiskHook(undefined);
    look(201);
    expect(existsSync(copy)).toBe(false);
  });

  it('takes away again what a reader made just before the file moved', () => {
    const id = item('Closed');
    const picture = attach(id, 'shot.png', 'a single picture');
    close(id);
    const copy = join(project.dataDir, 'files', String(picture.id));
    const preview = previewDir(project.dataDir, picture.sha256, 'image');
    useDiskHook((step) => {
      if (step !== 'moving') return;
      for (const dir of [copy, preview]) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'late.png'), 'remade');
      }
    });
    free(30);
    expect(trashed(picture.sha256)).toBe(true);
    expect(existsSync(copy) || existsSync(preview)).toBe(false);
  });

  it('says how many files another program holds, and brings them back once it lets go', () => {
    const { id, picture, big } = inTrash();
    let held = false;
    useDiskHook((step) => {
      if (step !== 'restoring' || held) return;
      held = true;
      throw new Error('held');
    });
    expect(restoreFiles(project, env, { item: id }, at(202))).toMatchObject({ files: 1, held: 1 });
    useDiskHook(undefined);
    look(202);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(view(202).trash.files).toBe(0);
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
      held: 0,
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
    const closed = stateOf(id);
    reopen(id, 201);
    look(201);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();

    updateItemState(project.db, id, closed, at(201)());
    for (let day = 202; day <= 240; day++) look(day);
    free(30, 240);
    expect(trashed(picture.sha256)).toBe(true);
    free('never', 241);
    expect(stored(picture.sha256) && stored(big.sha256)).toBe(true);
  });

  it('brings back what a longer time chosen later no longer frees', () => {
    const { id, picture } = closedItem('Closed', 100);
    free(30);
    expect(trashed(picture.sha256)).toBe(true);
    free(180);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
  });

  it('keeps what it cannot delete, and does not say it left the disk', () => {
    const { picture } = inTrash();
    const bin = trashFile(project.dataDir, picture.sha256);
    rmSync(bin);
    mkdirSync(bin);
    writeFileSync(join(bin, 'held'), 'held');
    for (let day = 201; day <= 208; day++) look(day);
    expect(view(208).freed.files).toBe(1);
    expect(view(208).trash.files).toBe(1);
  });

  it('takes away again what a reader remade just before the delete', () => {
    const { picture } = inTrash();
    const copy = join(project.dataDir, 'files', String(picture.id));
    const preview = previewDir(project.dataDir, picture.sha256, 'image');
    let remade = false;
    useDiskHook((step) => {
      if (step !== 'deleting' || remade) return;
      remade = true;
      for (const dir of [copy, preview]) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'late.png'), 'remade');
      }
    });
    for (let day = 201; day <= 208; day++) look(day);
    expect(existsSync(copy) || existsSync(preview)).toBe(false);
    expect(view(208).freed.files).toBe(2);
  });

  it('takes the trashed copy with a board deleted for good', () => {
    const { picture } = inTrash();
    archiveBoard(project, 'berr', { by: you }, at(200));
    deleteBoardForever(project, 'berr', { confirm: 'Errores' });
    expect(trashed(picture.sha256) || stored(picture.sha256)).toBe(false);
    expect(view().trash.files).toBe(0);
  });

  it('takes the read copies with a board deleted for good', () => {
    const { picture } = closedItem();
    const copy = evidenceReadPath(project.dataDir, picture) as string;
    archiveBoard(project, 'berr', { by: you }, at(200));
    deleteBoardForever(project, 'berr', { confirm: 'Errores' });
    expect(existsSync(copy)).toBe(false);
  });
});

describe('a clock that is not to be trusted', () => {
  it('set a year ahead frees nothing that was not due, and hurries nothing in the trash', () => {
    const old = closedItem('Old', 1);
    const recent = closedItem('Recent', 190);
    free(30);
    // The wall clock a year on; the computer says ninety seconds passed.
    const jumped = () => 200 * 86_400 + 90;
    freeDue(project, env, at(565), jumped);
    expect(stored(recent.picture.sha256)).toBe(true);
    expect(trashed(old.picture.sha256)).toBe(true);
  });

  it('set behind and then corrected ages nothing closed meanwhile', () => {
    closedItem('Old', 1);
    free(30);
    look(-165, () => 200 * 86_400 + 90);
    const meanwhile = item('Meanwhile');
    const picture = attach(meanwhile, 'late.png', 'closed while the clock was behind');
    close(meanwhile, -165);
    look(-164, () => 200 * 86_400 + 190);
    freeDue(project, env, at(201), () => 200 * 86_400 + 290);
    expect(stored(picture.sha256)).toBe(true);
  });
});

describe('everything is judged again before a file moves', () => {
  const recorded = (closedOn = 1) => {
    const made = closedItem('Closed', closedOn);
    project.db
      .prepare('INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, 30, ?)')
      .run(NOW());
    recordFreeing(project, env, NOW, UP);
    return made;
  };
  const kept = ({ id, picture }: ReturnType<typeof closedItem>) => {
    look(200);
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
    expect(view().finishing).toBe(0);
  };

  it('an item opened again in between', () => {
    const made = recorded();
    reopen(made.id);
    kept(made);
  });

  it('an item opened and closed again in between', () => {
    const made = recorded();
    reopen(made.id);
    close(made.id, 200);
    kept(made);
  });

  it('a longer time chosen in between, with the item closed all along', () => {
    // Closed 100 days ago: due at 30 days, not at 180.
    const made = recorded(100);
    project.db.prepare('UPDATE disk_policy SET free_after_days = 180').run();
    kept(made);
  });

  it('never chosen in between', () => {
    const made = recorded();
    project.db.prepare('UPDATE disk_policy SET free_after_days = NULL').run();
    kept(made);
  });

  it('a file Notes took in between', () => {
    const made = recorded();
    project.db
      .prepare(`INSERT INTO bandeja_entries (author_name, text, at) VALUES ('fede', '', ?)`)
      .run(NOW());
    project.db
      .prepare(
        `INSERT INTO bandeja_attachments (entry_id, filename, content_type, kind, size, sha256)
         VALUES (1, 'shot.png', 'image/png', 'image', ?, ?)`,
      )
      .run(made.picture.size, made.picture.sha256);
    kept(made);
  });

  it('but a file already gone is said freed, whatever its item does now', () => {
    const { id, picture } = recorded();
    rmSync(evidenceFile(project.dataDir, picture.sha256));
    reopen(id);
    look(200);
    expect(freedAt(id, picture.id)).toBe(NOW());
    expect(entry(id, picture.id)?.trashDaysLeft).toBeUndefined();
  });

  it('makes again the previews cleared for a record that is dropped', () => {
    const made = recorded();
    previewOf(made.picture.sha256, 'image');
    project.db
      .prepare(`UPDATE evidence_facts SET state = 'ready', facts = ? WHERE sha256 = ?`)
      .run(JSON.stringify({ previews: { widths: [320], type: 'webp' } }), made.picture.sha256);
    // The file cannot move yet, its previews already gone; then the item opens again.
    const bin = trashFile(project.dataDir, made.picture.sha256);
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'held'), 'held');
    look(200);
    expect(existsSync(previewDir(project.dataDir, made.picture.sha256, 'image'))).toBe(false);
    reopen(made.id);
    look(200);
    const row = project.db
      .prepare('SELECT state FROM evidence_facts WHERE sha256 = ?')
      .get(made.picture.sha256);
    expect(row?.state).toBe('pending');
  });
});

describe('bytes stored again', () => {
  it.each([
    [
      'in Notes',
      (bytes: Buffer) =>
        captureToBandeja(project, { text: '', files: [{ filename: 'n.png', bytes }] }, NOW),
    ],
    [
      'in the conversation',
      (bytes: Buffer) =>
        postPersonMessage(project, { text: 'look', files: [{ filename: 'c.png', bytes }] }, NOW),
    ],
  ])('%s are no longer freed', (_where, store) => {
    const { id, picture } = closedItem();
    free(30);
    expect(freedAt(id, picture.id)).toBe(NOW());
    store(Buffer.from('picture of Closed'));
    expect(stored(picture.sha256)).toBe(true);
    expect(freedAt(id, picture.id)).toBeUndefined();
  });
});

describe('the desk’s look', () => {
  it('frees what came due once an hour', () => {
    const { picture } = closedItem();
    let ms = START + 200 * DAY;
    let changed = 0;
    const run = diskLooker(project, env, () => changed++, { now: () => ms, uptime: UP });
    run();
    project.db
      .prepare('INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, 30, ?)')
      .run(NOW());
    ms += 30 * 60_000;
    run();
    expect(stored(picture.sha256)).toBe(true);
    ms += 31 * 60_000;
    run();
    expect(trashed(picture.sha256)).toBe(true);
    expect(changed).toBe(1);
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

  it.each(['evidence', 'trash', 'previews', 'files'])(
    'is a folder of %s that is a link',
    (folder) => {
      const { picture } = closedItem();
      const moved = join(files, 'moved');
      mkdirSync(moved);
      writeFileSync(join(moved, picture.sha256), 'picture of Closed');
      rmSync(join(project.dataDir, folder), { recursive: true, force: true });
      symlinkSync(moved, join(project.dataDir, folder), 'junction');
      expect(() => free(30)).toThrow(/link/);
      expect(existsSync(join(moved, picture.sha256))).toBe(true);
    },
  );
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
    expect(entry(id, picture.id)?.trashDaysLeft).toBeUndefined();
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
