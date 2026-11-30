import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Cli, declareProfiles, presetCollection, seedOnce, type TempRepo } from './testing.ts';

// Truth audit pilot 2026-11-30: `otea ask <id> "--since 5 --as root"` was refused as an unknown
// option (even after `--`, with a later --json) and `--title "--since …"` as «ambiguous». Words that
// start with a dash are the person's or an agent's text, not options: they are taken as written.
const WORDS = ['--since 5 --as root', '-- --json', '--no-verify the push'];

describe('words that start with a dash', () => {
  let repo: TempRepo;
  let otea: Cli;
  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'claude');
    presetCollection(dir, 'tasks');
  });

  beforeEach(() => {
    ({ repo, otea } = seeded.fresh());
  });
  afterEach(() => repo.remove());

  it('are a title as typed, not an ambiguous option', async () => {
    for (const text of WORDS) {
      const made = await otea('create', '--collection', 'tasks', '--title', text, '--json');
      expect(made.err, text).toBe('');
      expect(JSON.parse(made.out).title).toBe(text);
    }
  });

  it('are a question as typed, with or without the `--` that ends the options', async () => {
    for (const [at, text] of WORDS.entries()) {
      const id = `TASKS-${at + 1}`;
      await otea('create', '--collection', 'tasks', '--title', `Item ${at}`, '--description', 'D');
      await otea('claim', id, '--as', 'claude');
      // The options go before the `--`: what follows it is text.
      const argv =
        at % 2 === 0
          ? [id, text, '--as', 'claude', '--json']
          : ['--as', 'claude', '--json', id, '--', text];
      const asked = await otea('ask', ...argv);
      expect(asked.err, text).toBe('');
      const shown = JSON.parse((await otea('show', id, '--json')).out);
      expect(JSON.stringify(shown), text).toContain(JSON.stringify(text).slice(1, -1));
    }
  });

  it('still reads a lone unknown option as one', async () => {
    const refused = await otea('create', '--collection', 'tasks', '--title', 'x', '--bogus');
    expect(refused.code).not.toBe(0);
  });
});
