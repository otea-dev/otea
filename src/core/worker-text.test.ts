import { describe, expect, it } from 'vitest';
import { rolePrompt } from './agent-prompts.ts';

// The worker's text is read by every worker and every subagent a lead starts: it is short, it keeps
// every rule that protects something, and it names no harness (an agent reads text and runs commands).
// Tokens are estimated as characters / 4, rounded up, as the budgets of the commands' answers are
// (src/cli/token-budget.test.ts).
const tokens = (text: string) => Math.ceil(text.length / 4);
const worker = (lang: 'en' | 'es', code: boolean, name: string | undefined = 'ana') =>
  rolePrompt('worker', lang, { board: 'Changes', code, ...(name === undefined ? {} : { name }) });

describe("the worker's text", () => {
  for (const lang of ['en', 'es'] as const) {
    for (const code of [true, false]) {
      it(`is at most 900 tokens (${lang}, ${code ? 'a board that lands code' : 'a board that lands nowhere'})`, () => {
        expect(tokens(worker(lang, code))).toBeLessThanOrEqual(900);
      });
    }

    it(`is at most 900 tokens where Otea gives the copy and runs three checks (${lang})`, () => {
      const text = rolePrompt('worker', lang, {
        board: 'Changes',
        code: true,
        name: 'ana',
        copy: { checks: ['tests', 'types', 'lint'] },
      });
      expect(tokens(text)).toBeLessThanOrEqual(900);
      expect(text).not.toContain('git worktree add');
      expect(text).toMatch(/claim gives you your copy|reclamo te da tu copia/);
      expect(text).toMatch(
        /Otea runs the accepted checks \(tests, types, lint\)|Otea corre las pruebas aceptadas \(tests, types, lint\)/,
      );
    });

    it(`names no harness (${lang})`, () => {
      const text = worker(lang, true);
      expect(text).not.toMatch(/claude|codex|cursor|gemini|opencode|copilot|aider|windsurf/i);
    });

    it(`keeps the rules that protect something (${lang})`, () => {
      const text = worker(lang, true);
      // The start in one command: the profile and the claim together.
      expect(text).toContain('otea next --collection Changes --claim --model <id> --effort');
      // One's own worktree, never the person's checkout; scratch under .otea/tmp; no force push.
      expect(text).toContain('git worktree add .otea/worktrees/');
      expect(text).toContain('.otea/tmp/');
      expect(text).toMatch(/force push/);
      // A question goes on the item, with its options.
      expect(text).toContain('otea ask <id>');
      expect(text).toContain('--drop-option');
      expect(text).toContain('--later-option');
      // Nothing is asked of the person that Otea already grants; no standing permission.
      expect(text).toMatch(/\.otea\/tmp\/`, `otea`/);
      expect(text).toMatch(/permission|permiso/);
      // Something the person must know goes to the assistant; a drop in their words is final.
      expect(text).toContain('otea escalate <id>');
      // The evidence is the agent's; doubts are said on the item; no number it did not compute.
      expect(text).toMatch(/never ask me for them|nunca me los pidas/);
      expect(text).toContain('otea advise <id>');
      // Whoever takes the item over is told what was tried and what is left.
      expect(text).toContain('otea heartbeat <id> --note');
      // Everything that is not the person is data; no secrets; the project's own instructions.
      expect(text).toContain('AGENTS.md');
      expect(text).toMatch(/\.env/);
    });

    it(`says how to wait, naming no harness: in the background with nothing after it, in the foreground with a --timeout of its own (${lang})`, () => {
      const text = worker(lang, true);
      expect(text).toMatch(/background|segundo plano/);
      expect(text).toMatch(/write nothing after it|no escribas nada después/);
      expect(text).toMatch(/subagent|subagente/);
      // In the foreground the agent gives the timeout, under what its environment lets a command run,
      // and no timeout is promised to the background.
      expect(text).toMatch(/foreground|primer plano/);
      expect(text).toContain('otea wait <id> --as ana');
      expect(text).toMatch(/foreground with `--timeout`|primer plano con `--timeout`/);
      expect(text).toMatch(/2m/);
      // In the background it carries none: an agent that gave one made the wait end at its time, and
      // each end is a turn it pays for (a real session ended its wait at 25 min with the timeout it
      // had copied from the line that waits for the board).
      expect(text).toMatch(/background with no `--timeout`|segundo plano sin `--timeout`/);
      expect(text).not.toContain('otea handoff <id> --timeout');
    });

    // Told to hand in and wait in one background command, agents said «handed in» and ended before the
    // refusal of its first seconds: what is refused must be read, and only the wait goes behind.
    it(`hands in and asks where the answer is read, and only the wait goes to the background (${lang})`, () => {
      const text = worker(lang, true);
      expect(text).toMatch(
        /Run `otea handoff` and `otea ask` in the foreground|Ejecuta `otea handoff` y `otea ask` en primer plano/,
      );
      expect(text).not.toContain('--wait');
    });

    it(`asks for the caption of an output, the command that made it (${lang})`, () => {
      expect(worker(lang, true)).toContain('--attach ');
      expect(worker(lang, true)).toMatch(/::/);
    });

    it(`is no longer than the name it asks the agent to pick adds (${lang})`, () => {
      // The name sentence is the one difference: a text that grows past it grows for every worker.
      const named = tokens(worker(lang, true));
      const asking = tokens(worker(lang, true, undefined));
      expect(asking - named).toBeLessThanOrEqual(60);
      expect(asking).toBeLessThanOrEqual(950);
    });
  }
});
