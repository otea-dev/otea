import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rolePrompt } from '../core/agent-prompts.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

// The commands the role texts quote are the ones the real CLI takes: a flag the CLI does not know
// would send an agent into a usage error on its first wait.
describe('the commands the role texts quote', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    await otea('init', '--local', '--template', 'none');
    await otea('board', 'add', 'Bug reports', '--template', 'bug-reports');
  });

  afterEach(() => repo.remove());

  const quotedCommands = (text: string, start: string) =>
    [...text.matchAll(/`(otea [^`]+)`/g)]
      .map((found) => found[1] ?? '')
      .filter((command) => command.startsWith(start));

  const words = (command: string) => [...command.matchAll(/"[^"]*"|\S+/g)].map((m) => m[0]);

  for (const lang of ['en', 'es'] as const) {
    it(`a worker's waits parse, are scoped to its board and end with a timeout the harness allows (${lang})`, async () => {
      const text = rolePrompt('worker', lang, { board: 'Bug reports', name: 'ana' });
      // The wait of a worker with nothing else to do; `otea wait <id>` waits for one item and names
      // no board (wait-item.test.ts runs it).
      const waits = quotedCommands(text, 'otea wait --turn');
      expect(waits.length).toBeGreaterThan(0);
      for (const wait of waits) {
        const argv = words(wait).slice(1);
        expect(argv).toContain('--collection');
        expect(argv[argv.indexOf('--collection') + 1]).toBe('"Bug reports"');
        // A bounded wait that nothing woke exits 13 (timeout): no failure, to run again. Never 2
        // (a usage error): the flags the text quotes are the CLI's.
        const real = argv.map((word) => word.replace(/^"(.*)"$/, '$1'));
        const at = real.indexOf('--timeout');
        expect(at).toBeGreaterThan(-1);
        real[at + 1] = '1';
        expect((await otea(...real)).code).toBe(13);
      }
    });

    it(`the assistant's language step reads the project's language with the real CLI (${lang})`, async () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const read = quotedCommands(text, 'otea projects lang').find((c) => !c.includes('<'));
      expect(read).toBeDefined();
      const result = await otea(...words(read ?? '').slice(1));
      expect(result.code).toBe(0);
    });
  }
});
