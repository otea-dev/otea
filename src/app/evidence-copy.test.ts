import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { openablePaths, postPersonMessage } from './conversation.ts';
import { cropNote } from './crop.ts';
import { itemDiagrams } from './diagrams.ts';
import { attachEvidence, evidenceFile, evidenceReadPath, evidenceToServe } from './evidence.ts';
import { createItem, showItem } from './items.ts';
import { handoffItem } from './next.ts';
import { leaveNote } from './notes.ts';
import type { Project } from './project.ts';
import { IDENTITY, memoryContext, projectOf, publishAs } from './testing.ts';

// A file handed out to read is a copy: what is done to it never changes what was handed in, and the
// path given again holds the attached bytes. What is stored and is no longer the file handed in is
// never served as if it were.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 17, 9, 0, tick++)).toISOString();

let root: string;
let project: Project;
let id: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-copy-'));
  const def = creatures();
  const concept = def.steps[0];
  if (!concept) throw new Error('no step');
  def.parts.ediag = {
    id: 'ediag',
    name: 'Flujo',
    kind: 'diagram',
    hint: '',
    options: [],
  };
  concept.hand = [
    { ref: 'eart', req: 'no', fresh: false },
    { ref: 'ediag', req: 'no', fresh: false },
  ];
  concept.groups = [];
  const ctx = memoryContext();
  publishAs(ctx, def, 'bround', now);
  const dataDir = join(root, 'data', IDENTITY.id);
  mkdirSync(dataDir, { recursive: true });
  project = { ...projectOf(root, ctx), storage: 'common', dataDir };
  id = createItem(
    project,
    { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
    now,
  ).id;
});
afterEach(() => {
  project.db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const attach = (content: string, name = 'art.png') => {
  const path = join(root, name);
  writeFileSync(path, content);
  return attachEvidence(project, { id, path, module: 'eart', actor: quill, channel: 'cli' }, now);
};
const storedText = (sha256: string) => readFileSync(evidenceFile(project.dataDir, sha256), 'utf8');
const given = (entry: { id: number; sha256: string; filename: string }) =>
  evidenceReadPath(project.dataDir, entry) as string;
const served = (file: number) => readFileSync(evidenceToServe(project, String(file)).path, 'utf8');
const hand = () => handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Listo' }, now);

describe('the path given to read an attached file', () => {
  it('overwritten in place, leaves the stored file and is given again with the attached bytes', () => {
    const first = attach('round one');
    const path = given(first);
    writeFileSync(path, 'round two');

    expect(storedText(first.sha256)).toBe('round one');
    expect(served(first.id)).toBe('round one');
    expect(readFileSync(given(first), 'utf8')).toBe('round one');

    // The edited file attached as the next round: two files, each with its own bytes.
    const second = attachEvidence(
      project,
      { id, path: writeAndReturn(path, 'round two'), module: 'eart', actor: quill, channel: 'cli' },
      now,
    );
    expect(second.sha256).not.toBe(first.sha256);
    expect([served(first.id), served(second.id)]).toEqual(['round one', 'round two']);
  });

  it('replaced by a rename, is given again with the attached bytes', () => {
    const first = attach('round one');
    const path = given(first);
    const edited = `${path}.new`;
    writeFileSync(edited, 'edited by an editor');
    renameSync(edited, path);

    expect(readFileSync(given(first), 'utf8')).toBe('round one');
    expect(storedText(first.sha256)).toBe('round one');
  });

  it('edited without changing its size, is told by its moved time and given again', () => {
    const first = attach('aaaa');
    const path = given(first);
    const { mtimeMs } = lstatSync(path);
    writeFileSync(path, 'bbbb');
    // Set two seconds on, so the edit moves the time whatever the disk's clock step is.
    utimesSync(path, new Date(), new Date(mtimeMs + 2000));

    expect(readFileSync(given(first), 'utf8')).toBe('aaaa');
  });

  it('left by an earlier version in its place, is replaced by a copy', () => {
    const first = attach('round one');
    const path = join(project.dataDir, 'files', String(first.id), 'art.png');
    mkdirSync(dirname(path), { recursive: true });
    linkSync(evidenceFile(project.dataDir, first.sha256), path);

    expect(given(first)).toBe(path);
    expect(lstatSync(path).nlink).toBe(1);
    writeFileSync(path, 'edited');
    expect(storedText(first.sha256)).toBe('round one');
  });

  it('is never written through a link or a folder that stands in its place', () => {
    const first = attach('round one');
    const elsewhere = join(root, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(join(project.dataDir, 'files'), { recursive: true });
    const folder = join(project.dataDir, 'files', String(first.id));
    symlinkSync(elsewhere, folder, 'junction');

    expect(evidenceReadPath(project.dataDir, first)).toBeUndefined();
    expect(existsSync(join(elsewhere, 'art.png'))).toBe(false);

    rmSync(folder, { recursive: true, force: true });
    mkdirSync(join(folder, 'art.png'), { recursive: true });
    expect(evidenceReadPath(project.dataDir, first)).toBeUndefined();
    expect(lstatSync(join(folder, 'art.png')).isDirectory()).toBe(true);
  });

  it('is a copy too where the zone of a note is asked of an image Otea cannot cut', () => {
    // A 10 by 10 GIF: its size is read, but only a PNG is cut, so the image itself is named.
    const gif = 'GIF89a\n\0\n\0\0\0\0;';
    const picture = attach(gif, 'art.gif');
    hand();
    const note = leaveNote(
      project,
      {
        id,
        text: 'here',
        anchor: { evidence: picture.id, x: 50, y: 50 },
        actor: you,
        channel: 'ui',
      },
      now,
    );
    const { text } = cropNote(project, { id, note: note.note });
    const path = text.split('The image: ')[1] as string;
    expect(path).toBe(join(project.dataDir, 'files', String(picture.id), 'art.gif'));
    writeFileSync(path, 'edited');

    expect(storedText(picture.sha256)).toBe(gif);
    expect(served(picture.id)).toBe(gif);
  });

  it('is a copy for a file said in the conversation too', () => {
    const { message } = postPersonMessage(project, {
      text: 'look',
      files: [{ filename: 'note.txt', bytes: Buffer.from('as sent') }],
    });
    const path = () => [...openablePaths(project, [message]).paths.values()][0] as string;
    writeFileSync(path(), 'edited');

    expect(storedText(message.attachments[0]?.sha256 ?? '')).toBe('as sent');
    expect(readFileSync(path(), 'utf8')).toBe('as sent');
  });
});

describe('a stored file that is no longer the one handed in', () => {
  const change = (sha256: string) =>
    writeFileSync(evidenceFile(project.dataDir, sha256), 'changed afterwards');

  it('is not served nor given as a path, and the same file attached again puts it right', () => {
    const first = attach('round one');
    change(first.sha256);

    expect(() => evidenceToServe(project, String(first.id))).toThrow(/not the file handed in/);
    expect(evidenceReadPath(project.dataDir, first)).toBeUndefined();

    expect(attach('round one')).toMatchObject({ id: first.id, duplicate: true });
    expect(served(first.id)).toBe('round one');
  });

  it('is not given as a path where a copy was made before it changed', () => {
    const first = attach('round one');
    given(first);
    // Of the same size, which the copy alone would not show.
    writeFileSync(evidenceFile(project.dataDir, first.sha256), 'round 111');

    expect(evidenceReadPath(project.dataDir, first)).toBeUndefined();
  });

  it('leaves nothing of an earlier version where it was asked for', () => {
    const first = attach('round one');
    const path = join(project.dataDir, 'files', String(first.id), 'art.png');
    mkdirSync(dirname(path), { recursive: true });
    linkSync(evidenceFile(project.dataDir, first.sha256), path);
    change(first.sha256);

    expect(evidenceReadPath(project.dataDir, first)).toBeUndefined();
    expect(existsSync(path)).toBe(false);
  });

  it('is not drawn nor compared when it is a diagram', () => {
    const path = join(root, 'flow.mmd');
    writeFileSync(path, 'flowchart LR\n  A[In] --> B[Out]\n');
    const file = attachEvidence(
      project,
      { id, path, module: 'ediag', actor: quill, channel: 'cli' },
      now,
    );
    const read = () => itemDiagrams(project, id, 'flow.mmd').data.diagrams[0];
    expect(read()?.model).toBeDefined();

    writeFileSync(
      evidenceFile(project.dataDir, file.sha256),
      'flowchart LR\n  A[In] --> C[Else]\n',
    );

    expect(read()?.model).toBeUndefined();
    expect(read()?.why).toBe('what is stored is no longer the file handed in');
  });

  it('is not handed in: the agent is told which file, and attaching it again is enough', () => {
    const first = attach('round one');
    change(first.sha256);

    expect(hand).toThrow(new RegExp(`#${first.id} art\\.png`));
    expect(showItem(project, id, { actor: you, channel: 'ui' }).turn).toBe('agent');

    attach('round one');
    expect(hand).not.toThrow();
  });
});

function writeAndReturn(path: string, content: string): string {
  writeFileSync(path, content);
  return path;
}
