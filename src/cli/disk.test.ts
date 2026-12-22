import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evidenceFile } from '../app/evidence.ts';
import { attachFiles } from '../app/intake.ts';
import { createItem } from '../app/items.ts';
import { openProject } from '../app/project.ts';
import { updateItemState } from '../store/queries.ts';
import { cliAt, presetCollection, type TempRepo, tempGitRepo } from './testing.ts';

// otea space: the person's, never an agent's; it says what would go and what stays before freeing.

const you = { kind: 'human' as const, name: 'fede' };
const long = () => '2025-01-01T00:00:00.000Z';

describe('otea space', () => {
  let repo: TempRepo;
  let stored: string;

  const person = (...argv: string[]) => cliAt(repo.dir)(...argv);

  beforeEach(async () => {
    repo = tempGitRepo();
    expect((await person('init')).code).toBe(0);
    presetCollection(repo.dir, 'tasks');
    const project = openProject(repo.dir);
    const { id } = createItem(
      project,
      {
        collection: 'tasks',
        title: 'Old',
        fields: { description: 'Now' },
        actor: you,
        channel: 'ui',
      },
      long,
    );
    const [file] = attachFiles(
      project,
      { id, actor: you, channel: 'ui' },
      [{ filename: 'shot.png', bytes: Buffer.from('a picture') }],
      long,
    );
    updateItemState(project.db, id, 'done', long());
    stored = evidenceFile(project.dataDir, file?.sha256 ?? '');
    project.db.close();
  });

  afterEach(() => repo.remove());

  it('says what each time would free, and frees nothing without the confirmation', async () => {
    const shown = await person('space');
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toContain('never');
    expect(shown.out).toMatch(/30 days: 9 B, 1 file of 1 closed item/);

    const asked = await person('space', 'free-after', '30');
    expect(asked.code).not.toBe(0);
    expect(asked.err).toContain('cannot be undone');
    expect(existsSync(stored)).toBe(true);
  });

  it('frees with --yes, and says what was freed', async () => {
    const done = await person('space', 'free-after', '30', '--yes');
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain('Freed 9 B');
    expect(existsSync(stored)).toBe(false);
    const item = await person('show', 'TASKS-1');
    expect(item.out).toMatch(/shot\.png.*freed/);
  });

  it('refuses an agent', async () => {
    for (const argv of [['space'], ['space', 'free-after', '30', '--yes']]) {
      const refused = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })(...argv);
      expect(refused.code).toBe(7);
    }
    expect(existsSync(stored)).toBe(true);
  });
});
