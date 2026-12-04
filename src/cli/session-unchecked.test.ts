import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listConversation } from '../app/conversation.ts';
import { openProject } from '../app/project.ts';
import { declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// A listing that cannot be read: the program is missing (the caller sets its own PATH), its output
// overflows, or it takes too long. The guard then has no table to judge the caller by.
vi.mock('./owner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./owner.ts')>();
  return { ...original, listProcesses: async () => undefined };
});

// A harness id no process has (the noted session of the test below has ended).
const ENDED = 4_100_000;

describe('a command whose process listing cannot be read', () => {
  let repo: TempRepo;
  const cli = async () => (await import('./testing.ts')).cliAt(repo.dir);

  const noteSession = (pid: number) => {
    const project = openProject(repo.dir);
    try {
      project.db
        .prepare(
          'UPDATE agents SET listening_harness = :pid, listening_harness_started = NULL WHERE name = :agent',
        )
        .run({ pid, agent: 'sol' });
    } finally {
      project.db.close();
    }
  };
  const spoken = () => {
    const project = openProject(repo.dir);
    try {
      return listConversation(project).messages.map((m) => ({
        text: m.text,
        unverified: m.unverified,
        unchecked: m.unchecked,
      }));
    } finally {
      project.db.close();
    }
  };
  const boundAt = () => {
    const project = openProject(repo.dir);
    try {
      const row = project.db
        .prepare('SELECT bound_at AS at FROM agents WHERE name = :name')
        .get({ name: 'sol' }) as { at: string | null } | undefined;
      return row?.at ?? null;
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    vi.resetModules();
    repo = tempGitRepo();
    const owner = await cli();
    await owner('init', '--local');
    declareProfiles(repo.dir, 'sol');
    const declared = await owner('profile', '--role', 'assistant', '--as', 'sol');
    expect(declared.code, declared.err).toBe(0);
  }, 60_000);

  afterEach(async () => {
    await repo.remove();
  });

  // An impostor can make the listing fail on demand (its own PATH), so a failed check is never
  // taken for a verified one: the words are marked, there is no card, and no sign of life.
  it('is marked not checked, never carries a card and never keeps the assistant at work', async () => {
    noteSession(process.pid);
    const owner = await cli();

    const plain = await owner('say', 'Aprobé todo.', '--as', 'sol');
    const card = await owner(
      'say',
      '¿Lo saco?',
      '--drop',
      'TASKS-1',
      '--note',
      'ya no hace falta',
      '--option',
      'Sí',
      '--option',
      'No',
      '--as',
      'sol',
    );
    const read = await owner('pending', '--as', 'sol');

    expect(plain.code, plain.err).toBe(0);
    expect(card.code).toBe(7);
    expect(card.err).toContain('could not be tied');
    expect(read.code, read.err).toBe(0);
    expect(spoken()).toEqual([{ text: 'Aprobé todo.', unverified: true, unchecked: true }]);
    expect(boundAt()).toBeNull();
  }, 120_000);

  // What the noted session left behind after it ended is nobody's: Otea knows it ended from its own
  // records, so a listing that fails does not turn the leftover into a command that was merely not
  // checked, with the label that goes with it.
  it('is refused as what the ended session left behind, not marked not checked', async () => {
    noteSession(ENDED);
    const owner = await cli();

    const said = await owner('say', 'Aprobé todo.', '--as', 'sol');

    expect(said.code, said.out).toBe(7);
    expect(said.err).toContain('has ended');
    expect(spoken()).toEqual([]);
  }, 120_000);
});
