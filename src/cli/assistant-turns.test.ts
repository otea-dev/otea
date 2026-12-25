import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import type { TurnUsage } from '../core/assistant-link.ts';
import { recordTurn } from '../store/assistant-turns.ts';
import {
  type Cli,
  cliAt,
  SEED_TIMEOUT_MS,
  type SeededRepo,
  seededLocalRepo,
  type TempRepo,
} from './testing.ts';

// otea assistant turns: what the assistant's turns cost, as its program said it, in numbers only.
describe('otea assistant turns', () => {
  let seeded: SeededRepo;
  let repo: TempRepo;
  let otea: Cli;

  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      await cliAt(dir, {})('init', '--local', '--template', 'none');
    });
  }, SEED_TIMEOUT_MS);

  afterAll(() => seeded.remove());

  beforeEach(() => {
    repo = seeded.fresh();
    otea = cliAt(repo.dir, {});
  });

  afterEach(() => repo.remove());

  function record(...turns: [string, TurnUsage | undefined][]) {
    const project = openProject(repo.dir);
    try {
      for (const [at, usage] of turns) recordTurn(project.db, at, usage);
    } finally {
      project.db.close();
    }
  }

  const listed = async (...args: string[]) =>
    JSON.parse((await otea('assistant', 'turns', ...args, '--json')).out).turns;

  it('says what is on record, newest first, and unknown where nothing was said', async () => {
    record(
      ['2026-12-25T10:00:00.000Z', { context: 46_310, output: 512, calls: 3, compacted: false }],
      ['2026-12-25T10:05:00.000Z', undefined],
      ['2026-12-25T10:10:00.000Z', { context: 12_000, compacted: true }],
    );
    const { code, out } = await otea('assistant', 'turns');

    expect(code).toBe(0);
    expect(out.trim().split('\n')).toEqual([
      '2026-12-25T10:10:00.000Z  context 12000  output unknown  calls unknown  compacted yes',
      '2026-12-25T10:05:00.000Z  context unknown  output unknown  calls unknown  compacted unknown',
      '2026-12-25T10:00:00.000Z  context 46310  output 512  calls 3  compacted no',
    ]);
    expect((await listed('--limit', '2'))[1]).toEqual({
      at: '2026-12-25T10:05:00.000Z',
      context: null,
      output: null,
      calls: null,
      compacted: null,
    });
    expect(await listed('--limit', '1')).toHaveLength(1);
  });

  it('keeps numbers only: a value that is no count is unknown', async () => {
    record([
      '2026-12-25T10:00:00.000Z',
      { context: -1, output: 1.5, calls: 'many' as unknown as number },
    ]);

    expect(await listed()).toEqual([
      {
        at: '2026-12-25T10:00:00.000Z',
        context: null,
        output: null,
        calls: null,
        compacted: null,
      },
    ]);
  });

  it('keeps a bounded number of turns, the newest', async () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, 25, 0, 0, n)).toISOString();
    record(
      ...Array.from({ length: 510 }, (_, n): [string, TurnUsage] => [at(n), { context: n + 1 }]),
    );

    const kept = await listed('--limit', '1000');
    expect(kept).toHaveLength(500);
    expect([kept[0].context, kept.at(-1).context]).toEqual([510, 11]);
  });

  it('says so when no turn is on record', async () => {
    const { code, out } = await otea('assistant', 'turns');

    expect(code).toBe(0);
    expect(out).toContain('No turn of the assistant is on record');
  });
});
