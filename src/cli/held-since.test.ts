import { afterEach, describe, expect, it } from 'vitest';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// A row says for how long the agent has had the item: the server's own reading of its claim.

describe('since when a holder has had its item', () => {
  let repo: TempRepo;
  afterEach(() => repo.remove());

  it('is the time of its claim, and goes with the lease', async () => {
    repo = tempGitRepo();
    const otea: Cli = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--template', 'none');
    presetCollection(repo.dir, 'tasks');
    declareProfiles(repo.dir, 'quill');
    await otea('create', '--collection', 'tasks', '--title', 'T');
    const shown = async () => JSON.parse((await otea('list', '--json')).out);
    const item = (data: { items?: unknown[] } | unknown[]) =>
      (Array.isArray(data) ? data : (data.items ?? []))[0] as Record<string, unknown>;
    expect(item(await shown()).heldSince).toBeUndefined();
    const before = new Date().toISOString();
    const claimed = await otea('claim', 'TASKS-1');
    expect(claimed.code, claimed.err).toBe(0);
    const held = item(await shown());
    expect(held.heldSince).toEqual(expect.any(String));
    expect((held.heldSince as string) >= before).toBe(true);
    expect((await otea('release', 'TASKS-1')).code).toBe(0);
    expect(item(await shown()).heldSince).toBeUndefined();
  });
});
