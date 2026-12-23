import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Cli,
  cliAt,
  type Harness,
  oteaLine,
  removeOnceReleased,
  startHarness,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

// Field study rc10, U8 (D-015902): `OTEA_AGENT=intruso otea open --no-open` printed a single-use
// link that signs a browser in AS THE PERSON. A sign-in (or a pairing code) is the person's act: no
// agent gets it from Otea, whatever it is called, and neither does a process that runs under an
// agent's harness without giving a name.
describe('a sign-in link is the person’s, never an agent’s', () => {
  let repo: TempRepo;
  let interrupt: AbortController;
  let person: Cli;
  const harnesses: Harness[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    person = cliAt(repo.dir, {}, interrupt.signal);
    await person('init', '--local');
    const served = await person('serve', '--port', '0', '--no-open');
    expect(served.out).toContain('Sign a browser in at ');
  }, 60_000);

  afterEach(async () => {
    for (const harness of harnesses.splice(0)) harness.remove();
    interrupt.abort();
    await removeOnceReleased(repo.dir);
  });

  const LINK = /\/auth\?token=/;

  it('prints the person a link, as before', async () => {
    const { code, out } = await person('open', '--no-open');

    expect(code).toBe(0);
    expect(out).toMatch(LINK);
  });

  it.each([
    ['--as', (otea: Cli, args: string[]) => otea(...args, '--as', 'intruso')],
    [
      'OTEA_AGENT',
      (_otea: Cli, args: string[]) => cliAt(repo.dir, { OTEA_AGENT: 'intruso' })(...args),
    ],
  ])('refuses a name given with %s the link of open, serve and serve start', async (_how, as) => {
    for (const args of [
      ['open', '--no-open'],
      ['open'],
      ['serve', '--no-open'],
      ['serve', 'start', '--no-open'],
    ]) {
      const { code, out, err } = await as(person, args);

      expect({ args, code }).toEqual({ args, code: 7 });
      expect(err).toContain("the person's");
      expect(out + err).not.toMatch(LINK);
    }
  });

  // The attack as the study ran it: a process of an agent's session, with no name given at all.
  it('refuses a command that runs under an agent’s harness, whatever it says it is', async () => {
    const harness = startHarness(repo.dir, [
      oteaLine('open', '--no-open'),
      oteaLine('serve', 'start', '--no-open'),
    ]);
    harnesses.push(harness);

    await until(() => harness.result(1) !== undefined, 90_000);

    const [open, serveStart] = [harness.result(0), harness.result(1)];
    expect(open?.code).toBe(7);
    expect(open?.err).toContain("the person's");
    expect(serveStart?.code).toBe(7);
  }, 120_000);

  // A worker ran otea serve from its session on a new home and got the link: a script of its own
  // stood between its harness and otea, and no session was noted yet to stand under. Later commands
  // it ran directly were refused.
  it('refuses a command a script of the agent runs, on a first run too', async () => {
    const aside = mkdtempSync(join(tmpdir(), 'otea-between-'));
    const script = join(aside, 'run.js');
    writeFileSync(
      script,
      [
        "const { spawnSync } = require('node:child_process');",
        'const [main, cwd, ...argv] = process.argv.slice(2);',
        "const ran = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...argv], {",
        "  cwd, encoding: 'utf8', env: process.env,",
        '});',
        // Both to stderr, which is what the harness keeps of a command.
        'process.stderr.write(ran.stdout + ran.stderr); process.exit(ran.status);',
      ].join('\n'),
    );
    const words = [process.execPath, script, MAIN, repo.dir, 'open', '--no-open'];
    const harness = startHarness(repo.dir, [words.map((word) => `"${word}"`).join(' ')]);
    harnesses.push(harness);
    try {
      await until(() => harness.result(0) !== undefined, 90_000);

      const ran = harness.result(0);
      expect(ran?.err).not.toMatch(LINK);
      expect(ran?.code).toBe(7);
    } finally {
      rmSync(aside, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 120_000);

  // D-sign-in (rc11, u8): a process detached from its agent's harness (its parent ended: a double
  // fork, nohup, start /b) is under no harness at all, so the check above found none to refuse, and
  // it printed the link. A person's terminal has a live chain above it; a command whose parent is
  // gone has none, and Otea cannot tell whose it is. The detached command here is a real one: a
  // process the harness's shell started and that outlives the process that started it.
  describe('a command detached from its parent', () => {
    let aside: string;
    beforeEach(() => {
      aside = mkdtempSync(join(tmpdir(), 'otea-detached-'));
    });
    afterEach(() => rmSync(aside, { recursive: true, force: true, maxRetries: 10 }));

    // Runs `otea <argv>` detached and returns what it printed, once it printed it.
    async function detached(inHarness: boolean, ...argv: string[]): Promise<string> {
      const out = join(aside, `out-${argv.join('-')}.txt`);
      const script = join(aside, 'detach.js');
      writeFileSync(
        script,
        [
          "const { spawn } = require('node:child_process');",
          "const { openSync } = require('node:fs');",
          'const [main, cwd, out, ...argv] = process.argv.slice(2);',
          "const fd = openSync(out, 'w');",
          "spawn(process.execPath, ['--disable-warning=ExperimentalWarning', main, ...argv], {",
          "  cwd, detached: true, stdio: ['ignore', fd, fd], windowsHide: true,",
          '}).unref();',
        ].join('\n'),
      );
      const words = [process.execPath, script, MAIN, repo.dir, out, ...argv];
      if (inHarness) {
        const harness = startHarness(repo.dir, [words.map((word) => `"${word}"`).join(' ')]);
        harnesses.push(harness);
      } else {
        spawn(process.execPath, words.slice(1), { stdio: 'ignore' }).unref();
      }
      const printed = () => (existsSync(out) ? readFileSync(out, 'utf8') : '');
      // A link, or any refusal: one on a slow machine says it could not read the processes.
      const answered = /auth\?token=|never gets it|cannot tell|could not read the process table/;
      await until(() => answered.test(printed()), 90_000);
      return printed();
    }

    it('under an agent’s harness gets no link', async () => {
      const printed = await detached(true, 'open', '--no-open');

      expect(printed).not.toMatch(LINK);
      expect(printed).toContain("the person's");
    }, 120_000);

    it('started by a process that ended gets no link', async () => {
      const printed = await detached(false, 'open', '--no-open');

      expect(printed).not.toMatch(LINK);
      expect(printed).toContain("the person's");
    }, 120_000);
  });
});
