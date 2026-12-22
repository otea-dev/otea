import { execFile } from 'node:child_process';
import { copyFileSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withMachine } from '../app/machine.ts';
import { lanOpen } from '../app/phone.ts';
import type { ProcessLister } from './owner.ts';
import { STARTED_BY } from './started-by.ts';
import {
  agentsShell,
  type Cli,
  cliAt,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
  whyNoPerson,
} from './testing.ts';

const noPerson = await whyNoPerson();

// Every way otea hands somebody the person's place: a sign-in (the permanent key, or a link that
// works once) passed to a program or printed, and what opens this computer to the network or changes
// who may enter. All of them are the person's (person-only.ts). The processes above each command are
// given here, so the answers do not depend on who runs this suite.
describe('the doors that are the person’s', () => {
  let repo: TempRepo;
  let interrupt: AbortController;
  let person: Cli;
  let agent: Cli;
  const opened: string[] = [];

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    opened.length = 0;
    const openUrl = async (url: string) => {
      opened.push(url);
    };
    person = cliAt(repo.dir, {}, interrupt.signal, openUrl);
    agent = cliAt(repo.dir, {}, interrupt.signal, openUrl, undefined, undefined, false, {
      listing: agentsShell,
    });
    await person('init', '--local');
    const served = await person('serve', '--port', '0', '--no-open');
    expect(served.code, served.err).toBe(0);
  }, 60_000);

  afterEach(async () => {
    interrupt.abort();
    await removeOnceReleased(repo.dir);
  });

  const key = () => readFileSync(join(process.env.OTEA_HOME as string, 'ui-token'), 'utf8').trim();
  const tokenOf = (url: string) => new URL(url).searchParams.get('token');
  const OPENING = [['serve', 'start'], ['start', '--no-board'], ['serve', '--port', '0'], ['open']];

  it.each(OPENING)(
    'opens the person’s browser with a link that works once: %s %s',
    async (...argv) => {
      const { code, err } = await person(...argv.filter(Boolean));

      expect(code, err).toBe(0);
      expect(opened).toHaveLength(1);
      const link = opened[0] as string;
      expect(tokenOf(link)).not.toBe(key());
      const first = await fetch(link, { redirect: 'manual' });
      expect(first.status).toBe(302);
      const again = await fetch(link, { redirect: 'manual' });
      expect(again.status).not.toBe(302);
    },
  );

  // The desk may be started for the person; nothing that signs a browser in goes with it.
  it.each([
    ['serve', 'start'],
    ['start', '--no-board'],
  ])('starts the desk for an agent and opens nothing: %s %s', async (...argv) => {
    const { code, out, err } = await agent(...argv);

    expect(code, err).toBe(0);
    expect(out).toContain('http://127.0.0.1:');
    expect(out + err).not.toContain(key());
    expect(out + err).not.toContain('token=');
    expect(opened).toEqual([]);
  });

  // Where Otea cannot tell that a person runs it, the desk starts and nothing signs anyone in.
  const nobodys: ProcessLister = async () => ({
    rows: [
      { pid: STARTED_BY, parent: 2_000_000_009, name: 'zsh' },
      { pid: process.pid, parent: STARTED_BY, name: 'node' },
    ],
    complete: true,
  });

  it.each([
    ['serve', 'start', 'nobody’s', nobodys],
    ['start', '--no-board', 'nobody’s', nobodys],
    ['serve', 'start', 'unreadable', async () => undefined],
    ['start', '--no-board', 'unreadable', async () => undefined],
  ] as const)(
    'starts the desk and gives no link: %s %s, the command %s',
    async (first, second, _verdict, listing) => {
      const cli = cliAt(
        repo.dir,
        {},
        interrupt.signal,
        async (url) => {
          opened.push(url);
        },
        undefined,
        undefined,
        false,
        { listing },
      );

      const { code, out, err } = await cli(first, second);

      expect(code, err).toBe(0);
      expect(out).toContain('http://127.0.0.1:');
      expect(out + err).not.toContain(key());
      expect(out + err).not.toContain('token=');
      expect(err).toContain('No browser was opened');
      expect(opened).toEqual([]);
    },
  );

  it.each([
    ['open'],
    ['serve'],
    ['serve', '--daemon', '--lan'],
    ['phone', 'lan', '--open'],
    ['phone', 'lan', '--close'],
    ['phone', 'lan'],
    ['phone', 'tailscale'],
    ['devices', 'revoke', 'dev-1'],
    ['devices', 'revoke', 'b0123456789ab'],
    ['devices', 'browsers'],
  ])('refuses an agent: %s %s %s', async (...argv) => {
    const { code, out, err } = await agent(...argv.filter(Boolean));

    expect({ code, err }).toMatchObject({ code: 7 });
    expect(err).toContain("the person's");
    expect(out + err).not.toContain('token=');
    expect(opened).toEqual([]);
    expect(withMachine(process.env, lanOpen)).toBe(false);
  });

  it('lets the person choose the local network', async () => {
    const { code, err } = await person('phone', 'lan');

    expect(code, err).toBe(0);
  });

  // The one case with nothing given: otea as installed, reading the processes of this machine. The
  // program that runs it is called as a terminal Otea knows: a runner has none above the tests.
  it.skipIf(noPerson !== undefined)(
    `gives a person a link, judged by the real processes${noPerson ? ` (skipped: ${noPerson})` : ''}`,
    async () => {
      const main = fileURLToPath(new URL('./main.ts', import.meta.url));
      const terminal = join(repo.dir, process.platform === 'win32' ? 'tmux.exe' : 'tmux');
      if (process.platform === 'win32') copyFileSync(process.execPath, terminal);
      else symlinkSync(process.execPath, terminal);
      const run = `process.stdout.write(require('node:child_process').execFileSync(
        ${JSON.stringify(process.execPath)},
        ['--disable-warning=ExperimentalWarning', ${JSON.stringify(main)}, 'open', '--no-open']))`;

      const { stdout } = await promisify(execFile)(terminal, ['-e', run], {
        cwd: repo.dir,
        env: process.env,
      });

      expect(stdout).toContain('/auth?token=');
    },
    90_000,
  );
});
