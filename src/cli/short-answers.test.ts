import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { approveItem, type sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { type Cli, declareProfiles, seedOnce, type TempRepo } from './testing.ts';

// Otea's answers to agents say each thing once: what these leave out is printed elsewhere in the
// same answer, or says nothing the reader needs at that moment.
function board(dir: string): void {
  declareProfiles(dir, 'claude', 'quill', 'kiln');
  const def = creatures();
  def.parts.fplan = { id: 'fplan', name: 'Plan', kind: 'long', hint: '', options: [] };
  def.steps[0]?.hand.push({ ref: 'fplan', req: 'no', fresh: false });
  const project = openProject(dir);
  try {
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: def, baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: { kind: 'human', name: 'fede' } });
  } finally {
    project.db.close();
  }
}

describe('short answers', () => {
  let repo: TempRepo;
  let otea: Cli;

  const seeded = seedOnce(async (seed, dir) => {
    board(dir);
    await seed(
      'create',
      '--collection',
      'Criaturas',
      '--title',
      'Tortuga',
      '--field',
      'fdesc=Lenta y con caparazón de musgo',
    );
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });

  afterEach(() => repo.remove());

  const art = () => {
    const path = join(repo.dir, 'art.png');
    writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return path;
  };

  // The person's decision on a handoff, as the desk makes it.
  const decide = (
    move: typeof approveItem | typeof sendBackItem,
    how: { way?: string; reason?: string },
  ) => {
    const project = openProject(repo.dir);
    try {
      move(project, {
        id: 'CRI-1',
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
        ...how,
      });
    } finally {
      project.db.close();
    }
  };

  // Quill did Concepto and the person approved it: CRI-1 stands in Animar.
  const toAnimate = async () => {
    await otea('update', 'CRI-1', '--field', 'Plan=Tres poses', '--as', 'quill');
    await otea('attach', 'CRI-1', art(), '--module', 'eart', '--as', 'quill');
    await otea('handoff', 'CRI-1', '--as', 'quill');
    decide(approveItem, { way: 'Animar' });
  };

  it('gives the fields once in show, each with the step that filled it, and keeps the files', async () => {
    await toAnimate();

    const { out } = await otea('show', 'CRI-1', '--as', 'kiln');

    expect(out.match(/Lenta y con caparazón de musgo/g)).toHaveLength(1);
    expect(out).toContain('\nPlan (from Concepto): Tres poses\n');
    expect(out).toContain('\n  Starts with\n    Arte conceptual (from Concepto): 1 file\n');
    // next has no field list below it: it keeps them.
    const next = await otea('next', '--as', 'kiln');
    expect(next.out).toContain('Plan (from Concepto): Tres poses');
    expect(next.out).toContain('Descripción: Lenta');
    expect((await otea('show', 'CRI-1', '--as', 'kiln', '--json')).out).toContain(
      'Plan (from Concepto): Tres poses',
    );
  });
});
