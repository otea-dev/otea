import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { attachEvidence, evidenceDir, evidenceFile } from './evidence.ts';
import { changedUnderReview } from './hand-in-rounds.ts';
import { createItem, requireItem, showItem } from './items.ts';
import { handoffItem } from './next.ts';
import { leaveNote, replyNote } from './notes.ts';
import type { Project } from './project.ts';
import { roundProofs, tickPoint } from './proofs.ts';
import { IDENTITY, memoryContext, projectOf, publishAs } from './testing.ts';

// An agent whose only copy of a file changed what Otea stored cannot attach the same bytes again:
// a whole file under the same name takes its place, and what rested on the old one says only what
// is true.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 17, 9, 0, tick++)).toISOString();

let root: string;
let project: Project;
let id: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-replaced-'));
  const def = creatures();
  const concept = def.steps[0];
  if (!concept) throw new Error('no step');
  def.parts.elog = { id: 'elog', name: 'Registro', kind: 'log', hint: '', options: [] };
  concept.hand = [
    { ref: 'eart', req: 'no', fresh: false },
    { ref: 'elog', req: 'no', fresh: false },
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

const attach = (content: string, name: string, module = 'eart') => {
  const path = join(root, name);
  writeFileSync(path, content);
  return attachEvidence(project, { id, path, module, actor: quill, channel: 'cli' }, now);
};
const change = (sha256: string) =>
  writeFileSync(evidenceFile(project.dataDir, sha256), 'changed afterwards');
const hand = () => handoffItem(project, { id, actor: quill, channel: 'cli', note: 'Listo' }, now);
const tickWith = (point: string, source: Parameters<typeof tickPoint>[1]['source']) =>
  tickPoint(project, { id, point, source, actor: quill, channel: 'cli' }, now);
const proofs = () =>
  roundProofs(project, id).map(({ point, kind, evidence }) => [point, kind, evidence]);

describe('a changed file another whole one takes the place of', () => {
  it('no longer holds the handoff, and the proof on it moves to the new one', () => {
    const first = attach('round one', 'art.png');
    tickWith('Silueta', { evidence: first.id });
    leaveNote(
      project,
      {
        id,
        text: 'here',
        anchor: { evidence: first.id, x: 50, y: 50 },
        actor: you,
        channel: 'ui',
      },
      now,
    );
    change(first.sha256);
    expect(hand).toThrow(/under the same name/);

    const again = attach('round one, drawn again', 'art.png');
    expect(proofs()).toEqual([['cone', 'file', again.id]]);
    replyNote(project, { id, note: 1, text: 'drawn again', actor: quill, channel: 'cli' }, now);
    expect(hand).not.toThrow();
    // The person is not told to ask for it again: it was sent.
    expect(changedUnderReview(project, requireItem(project.db, id))).toEqual([]);
    // The note stays on the file it was made on, which the page says is not the one handed in.
    expect(showItem(project, id, { actor: you, channel: 'ui' }).evidence.map((e) => e.id)).toEqual([
      first.id,
      again.id,
    ]);
  });

  it('keeps a log proof only where the new log still says the line', () => {
    const log = attach('one\nit flies\n', 'run.log', 'elog');
    tickWith('Silueta', { log: { file: 'run.log', line: 2 } });
    tickWith('Paleta', { log: { file: 'run.log', line: 1 } });
    change(log.sha256);

    const again = attach('another\nit flies\n', 'run.log', 'elog');
    expect(proofs()).toEqual([['cone', 'log', again.id]]);
  });

  it('is never read to prove a point', () => {
    const log = attach('one\nit flies\n', 'run.log', 'elog');
    change(log.sha256);

    expect(() => tickWith('Silueta', { log: { file: 'run.log', line: 1 } })).toThrow(
      /not the file handed in/,
    );
    expect(proofs()).toEqual([]);
  });

  it('is put right where the stored file was made read-only, with nothing left aside', () => {
    const first = attach('round one', 'art.png');
    change(first.sha256);
    const stored = evidenceFile(project.dataDir, first.sha256);
    chmodSync(stored, 0o444);

    attach('round one', 'art.png');
    expect(readFileSync(stored, 'utf8')).toBe('round one');
    expect(readdirSync(evidenceDir(project.dataDir))).toEqual([first.sha256]);
  });
});
