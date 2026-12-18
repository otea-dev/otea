import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lockFileName } from './terminal-lock.ts';

// Two real processes race over one dead lock, round after round: never both may win. The parent makes a
// lock whose holder is gone, says «go», both children take it as fast as they can, and each writes what
// it got; the parent counts the winners and clears the lock for the next round.
const ROUNDS = 120;

describe('two copies racing over one dead lock', () => {
  it('never both hold it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-race-'));
    try {
      const dir = join(root, 'locks');
      const out = join(root, 'out');
      mkdirSync(dir);
      mkdirSync(out);
      const here = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');
      const child = join(root, 'child.ts');
      writeFileSync(
        child,
        `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { takeLock } from 'file:///${here}terminal-lock.ts';
const [dir, out, id] = process.argv.slice(2);
// Nobody but the real processes of this test is alive; the dead holder's pid is nobody's.
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const env = { dir, pid: process.pid, now: () => Date.now(), startOf: async () => 1, alive };
for (let round = 0; round < ${ROUNDS}; round++) {
  while (!existsSync(out + '/go.' + round)) await new Promise((r) => setTimeout(r, 0));
  const until = Number(readFileSync(out + '/go.' + round, 'utf8'));
  while (Date.now() < until) {}
  const got = await takeLock('/shared', env);
  writeFileSync(out + '/r.' + round + '.' + id, got.kind);
  while (!existsSync(out + '/next.' + round)) await new Promise((r) => setTimeout(r, 0));
}
`,
      );
      const run = (id: string) =>
        spawn(process.execPath, [child, dir, out, id], { stdio: 'ignore', windowsHide: true });
      const kids = [run('a'), run('b')];
      const name = lockFileName('/shared');
      let both = 0;
      for (let round = 0; round < ROUNDS; round++) {
        // A lock whose holder is gone (a pid that no process has) and that is not old.
        writeFileSync(
          join(dir, name),
          JSON.stringify({ pid: 2_000_000_000, start: 1, at: Date.now() }),
        );
        writeFileSync(join(out, `go.${round}`), String(Date.now() + 15));
        for (let waited = 0; waited < 5000; waited++) {
          if (existsSync(join(out, `r.${round}.a`)) && existsSync(join(out, `r.${round}.b`))) break;
          await new Promise((r) => setTimeout(r, 2));
        }
        const got = ['a', 'b'].map((id) => readFileSync(join(out, `r.${round}.${id}`), 'utf8'));
        if (got.filter((kind) => kind === 'held').length > 1) both += 1;
        // The next round starts clean: the winner's lock and any stale files are removed.
        for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true });
        writeFileSync(join(out, `next.${round}`), '');
      }
      for (const kid of kids) kid.kill();
      expect(both).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 120_000);
});
