import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsShell } from '../../test/testing-table.ts';
import { processAlive } from '../app/presence.ts';
import { databasePath, openProject } from '../app/project.ts';
import { takeLease } from '../store/queries.ts';
import { migrateRegistry } from '../store/registry.ts';
import { readServeFile } from './serve-file.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  spawnCli,
  spawnPerson,
  tempGitRepo,
  until,
} from './testing.ts';

// A person's home folder that exists, since the purge refuses when it cannot find the real one.
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>();
  const { mkdtempSync: make } = await import('node:fs');
  const { join: at } = await import('node:path');
  const fake = make(at(os.tmpdir(), 'otea-user-home-'));
  const homedir = () => fake;
  return { ...os, homedir, default: { ...os, homedir } };
});

const AUTHOR = ['-c', 'user.name=t', '-c', 'user.email=t@t'];

describe('uninstall', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', [...AUTHOR, ...args], { cwd: repo.dir, stdio: 'pipe', encoding: 'utf8' });
  const status = () => git('status', '--porcelain');
  const read = (path: string) => readFileSync(join(repo.dir, path), 'utf8');
  const hookFile = () => join(repo.dir, '.git', 'hooks', 'pre-push');

  // The settings an older otea hook install --claude wrote beside a hook of the person's own.
  const MINE = { type: 'command', command: 'echo mine' };
  const OTEAS = { type: 'command', command: 'otea check --gate push --claude-hook' };
  const settings = (hooks: unknown[]) =>
    `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks }] } }, null, 2)}\n`;

  beforeEach(() => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
  });

  afterEach(() => repo.remove());

  it('leaves the repo as it was before init: only Otea’s hook, hooks and block go, and git status is clean', async () => {
    repo.write('AGENTS.md', '# Mine\n\nHouse rules.\n');
    repo.write('.claude/settings.local.json', settings([MINE]));
    git('add', '-A');
    git('commit', '--quiet', '-m', 'one');
    expect(status()).toBe('');

    expect((await otea('init', '--template', 'none', '--agents-md')).code).toBe(0);
    expect((await otea('hook', 'install', '--git')).code).toBe(0);
    repo.write('.claude/settings.local.json', settings([MINE, OTEAS]));
    expect(read('AGENTS.md')).toContain('<!-- otea:begin -->');
    expect(existsSync(hookFile())).toBe(true);
    expect(status()).not.toBe('');

    const result = await otea('uninstall', '--only', 'repos');

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Removed the pre-push hook ${hookFile()}`);
    expect(result.out).toContain('Removed the Otea hooks and allow rules in');
    expect(result.out).toContain("Removed Otea's block from");
    expect(result.out).toContain('Your Otea data stays in');
    expect(existsSync(hookFile())).toBe(false);
    expect(read('AGENTS.md')).toBe('# Mine\n\nHouse rules.\n');
    expect(read('.claude/settings.local.json')).toBe(settings([MINE]));
    expect(status()).toBe('');
  });

  it('deletes the AGENTS.md Otea made, and says so', async () => {
    git('commit', '--quiet', '--allow-empty', '-m', 'one');
    await otea('init', '--template', 'none', '--agents-md');
    expect(existsSync(join(repo.dir, 'AGENTS.md'))).toBe(true);

    const result = await otea('uninstall', '--only', 'repos');

    expect(result.out).toContain("which held only Otea's block");
    expect(existsSync(join(repo.dir, 'AGENTS.md'))).toBe(false);
    expect(status()).toBe('');
  });

  it('never removes a pre-push hook that is not Otea’s, and says it left it', async () => {
    repo.write('.git/hooks/pre-push', '#!/bin/sh\necho mine\n');

    const result = await otea('uninstall', '--only', 'repos');

    expect(result.code).toBe(0);
    expect(read('.git/hooks/pre-push')).toBe('#!/bin/sh\necho mine\n');
    expect(result.out).toContain('Left the pre-push hook');
  });

  it('leaves another pre-push hook that runs Otea’s check, and says to take those lines out', async () => {
    repo.write(
      '.git/hooks/pre-push',
      '#!/bin/sh\notea check --gate push --branch x --repo || exit 1\n',
    );

    const result = await otea('uninstall', '--only', 'repos');

    expect(read('.git/hooks/pre-push')).toContain('otea check --gate push');
    expect(result.out).toContain("with Otea's check in it; take those lines out yourself");
  });

  it('takes out an outdated Otea hook too, whatever its version', async () => {
    // The hook of the version before the fail-closed one, exactly as it was written.
    repo.write(
      '.git/hooks/pre-push',
      [
        '#!/bin/sh',
        '# otea-hook: pre-push',
        '# Written by otea hook install --git; otea hook remove --git removes it.',
        'while read -r local_ref local_sha remote_ref remote_sha; do',
        '  case "$remote_ref" in',
        '    refs/heads/*)',
        '      otea check --gate push --branch "${remote_ref#refs/heads/}" --repo --commits "$remote_sha..$local_sha" < /dev/null',
        '      if [ $? -eq 19 ]; then exit 1; fi',
        '      ;;',
        '  esac',
        'done',
        'exit 0',
        '',
      ].join('\n'),
    );

    await otea('uninstall', '--only', 'repos');

    expect(existsSync(hookFile())).toBe(false);
  });

  it('--dry-run says what it would do and changes nothing', async () => {
    git('commit', '--quiet', '--allow-empty', '-m', 'one');
    await otea('init', '--template', 'none', '--agents-md');
    await otea('hook', 'install', '--git');
    const before = [read('AGENTS.md'), read('.git/hooks/pre-push'), status()];

    const result = await otea('uninstall', '--dry-run');

    expect(result.code).toBe(0);
    expect(result.out).toContain('Dry run: nothing was changed.');
    expect(result.out).toContain('Would remove the pre-push hook');
    expect(result.out).toContain('Would remove');
    expect([read('AGENTS.md'), read('.git/hooks/pre-push'), status()]).toEqual(before);
  });

  it('is safe to run twice, and outside a repo it only looks at the machine', async () => {
    await otea('hook', 'install', '--git');
    expect((await otea('uninstall')).code).toBe(0);

    const again = await otea('uninstall');
    expect(again.code).toBe(0);
    expect(again.out).toContain(`Nothing of Otea's in ${repo.dir}`);

    const outside = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-nogit-')));
    try {
      const away = cliAt(outside, { OTEA_AGENT: 'claude' });
      const machine = await away('uninstall', '--only', 'machine');
      expect(machine.code).toBe(0);
      expect(machine.out).toContain('No otea serve is running');
      expect(machine.out).not.toContain('pre-push');
      const bad = await away('uninstall', '--only', 'everything');
      expect(bad.code).toBe(2);
    } finally {
      rmSync(outside, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  describe('connect and uninstall', () => {
    it('connect says it wrote the block, naming the file and the way back, and --json has a field', async () => {
      git('commit', '--quiet', '--allow-empty', '-m', 'one');
      const otea = cliAt(repo.dir);
      await otea('init', '--template', 'none');
      const file = join(repo.dir, 'AGENTS.md');

      const first = await otea('connect');
      expect(first.out).toContain(
        `${file} is the only file otea connect writes in your repo: the block between <!-- otea:begin --> and <!-- otea:end -->`,
      );
      expect(first.out).toContain('otea uninstall takes it out');

      const again = await otea('connect');
      expect(again.out).not.toContain('is the only file otea connect writes');
      expect(JSON.parse((await otea('connect', '--json')).out).agentsMd).toEqual({
        path: file,
        action: 'unchanged',
      });
    });

    // Otea was set up in several repos (the registry knows them): one uninstall cleans them all,
    // whatever folder it runs from, and tells the one that is gone.
    describe('in every repo the registry knows', () => {
      let second: ReturnType<typeof tempGitRepo>;
      let gone: ReturnType<typeof tempGitRepo>;
      let away: string;
      let elsewhere: Cli;
      const gitIn = (dir: string, ...args: string[]) =>
        execFileSync('git', [...AUTHOR, ...args], { cwd: dir, stdio: 'pipe', encoding: 'utf8' });

      beforeEach(async () => {
        second = tempGitRepo();
        gone = tempGitRepo();
        away = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-away-')));
        elsewhere = cliAt(away);
        repo.write('AGENTS.md', '# First\n');
        git('add', '-A');
        git('commit', '--quiet', '-m', 'one');
        gitIn(second.dir, 'commit', '--quiet', '--allow-empty', '-m', 'one');
        gitIn(gone.dir, 'commit', '--quiet', '--allow-empty', '-m', 'one');
        for (const dir of [repo.dir, second.dir, gone.dir]) {
          const at = cliAt(dir);
          expect((await at('init', '--template', 'none')).code).toBe(0);
          expect((await at('connect')).code).toBe(0);
          expect((await at('hook', 'install', '--git')).code).toBe(0);
        }
        gone.remove();
      });

      afterEach(() => {
        second.remove();
        rmSync(away, { recursive: true, force: true, maxRetries: 10 });
      });

      it('lists every repo and file it would touch under --dry-run, and touches none', async () => {
        const before = [
          readFileSync(join(repo.dir, 'AGENTS.md'), 'utf8'),
          readFileSync(join(second.dir, 'AGENTS.md'), 'utf8'),
        ];

        const result = await elsewhere('uninstall', '--only', 'repos', '--dry-run');

        expect(result.code).toBe(0);
        for (const dir of [repo.dir, second.dir]) {
          expect(result.out).toContain(
            `Would remove the pre-push hook ${join(dir, '.git', 'hooks', 'pre-push')}`,
          );
        }
        expect(result.out).toContain(
          `Would remove Otea's block from ${join(repo.dir, 'AGENTS.md')}`,
        );
        expect(result.out).toContain(
          `Would remove ${join(second.dir, 'AGENTS.md')}, which held only Otea's block`,
        );
        expect(result.out).toContain(`Skipped ${gone.dir}: it no longer exists`);
        expect([
          readFileSync(join(repo.dir, 'AGENTS.md'), 'utf8'),
          readFileSync(join(second.dir, 'AGENTS.md'), 'utf8'),
        ]).toEqual(before);
        expect(existsSync(join(second.dir, '.git', 'hooks', 'pre-push'))).toBe(true);
      });

      it('takes the block and the hook out of each, from a folder that is no repo', async () => {
        const result = await elsewhere('uninstall', '--only', 'repos');

        expect(result.code).toBe(0);
        expect(result.out).toContain(`Skipped ${gone.dir}: it no longer exists`);
        expect(readFileSync(join(repo.dir, 'AGENTS.md'), 'utf8')).toBe('# First\n');
        expect(existsSync(join(second.dir, 'AGENTS.md'))).toBe(false);
        for (const dir of [repo.dir, second.dir]) {
          expect(existsSync(join(dir, '.git', 'hooks', 'pre-push'))).toBe(false);
          expect(gitIn(dir, 'status', '--porcelain')).toBe('');
        }
        expect(JSON.parse((await elsewhere('uninstall', '--json')).out).repos).toEqual(
          expect.arrayContaining([repo.dir, second.dir]),
        );
      });
    });
  });

  describe('--purge-data', () => {
    let home: string;
    let asked: string[];

    beforeEach(async () => {
      home = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-purge-')));
      vi.stubEnv('OTEA_HOME', home);
      git('commit', '--quiet', '--allow-empty', '-m', 'one');
      expect((await otea('init', '--template', 'none')).code).toBe(0);
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
      asked = [];
      // Deleting the data is the person's: here they run it, with no agent's name.
      otea = cliAt(repo.dir);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    });

    const answering = (answer: string): Cli =>
      cliAt(repo.dir, {}, undefined, undefined, async (question) => {
        asked.push(question);
        return answer;
      });

    it('is the person’s: a name, or an agent’s harness above it, deletes nothing', async () => {
      const named = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
      const shell = cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, false, {
        listing: agentsShell,
      });

      for (const agent of [named, shell]) {
        const refused = await agent('uninstall', '--purge-data', '--yes');

        expect(refused.code, refused.err).toBe(7);
        expect(refused.err).toContain('an agent never does it');
      }
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    it('deletes the data where the machine file is damaged', async () => {
      writeFileSync(join(home, 'machine.db'), 'not a database');

      const result = await otea('uninstall', '--only', 'machine', '--purge-data', '--yes');

      expect(result.code, result.err).toBe(0);
      expect(existsSync(join(home, 'registry.db'))).toBe(false);
    });

    it('says what to do where the registry is damaged, and deletes nothing', async () => {
      for (const file of ['registry.db-wal', 'registry.db-shm']) {
        rmSync(join(home, file), { force: true });
      }
      writeFileSync(join(home, 'registry.db'), 'not a database');

      const result = await otea('uninstall', '--only', 'machine', '--purge-data', '--yes');

      expect(result.code).toBe(7);
      expect(result.err).toContain('delete the folder yourself');
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    it('deletes nothing where the server’s file is there and cannot be read', async () => {
      writeFileSync(join(home, 'serve.json'), '{"port":');

      const result = await otea('uninstall', '--purge-data', '--yes');

      expect(result.code).toBe(7);
      expect(result.err).toContain(join(home, 'serve.json'));
      expect(result.err).toContain('run this again');
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    // An item held by an agent, in the project the folder is linked to.
    const atWork = async () => {
      declareProfiles(repo.dir, 'ana');
      presetCollection(repo.dir, 'tasks');
      const ana = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
      const made = await ana(
        'create',
        '--collection',
        'tasks',
        '--title',
        'T',
        '--description',
        'D',
      );
      expect(made.code, made.err).toBe(0);
      const project = openProject(repo.dir);
      try {
        const at = new Date();
        const expiresAt = new Date(at.getTime() + 15 * 60_000).toISOString();
        takeLease(project.db, 'TASKS-1', { holder: 'ana', expiresAt }, at.toISOString());
      } finally {
        project.db.close();
      }
    };

    it('names the agents at work in its question, and refuses --yes while they are', async () => {
      await atWork();

      const unasked = await otea('uninstall', '--purge-data', '--yes');

      expect(unasked.code, unasked.err).not.toBe(0);
      expect(unasked.err).toContain('ana (1 item)');
      expect(existsSync(join(home, 'registry.db'))).toBe(true);

      const no = await answering('no')('uninstall', '--purge-data');

      expect(no.code).toBe(7);
      expect(asked[0]).toContain('agents at work now');
      expect(asked[0]).toContain('ana (1 item)');
      expect(asked[0]).not.toContain('worktrees');
    });

    const projectData = () => {
      const project = openProject(repo.dir);
      project.db.close();
      return databasePath(project.dataDir);
    };

    // A healthy project whose agents cannot be read here: made by a newer Otea.
    it('refuses --yes where a project that can be read does not say who is at work', async () => {
      await atWork();
      const db = new DatabaseSync(projectData());
      db.exec('PRAGMA user_version = 100000');
      db.close();

      const unasked = await otea('uninstall', '--purge-data', '--yes');

      expect(unasked.code, unasked.err).not.toBe(0);
      expect(unasked.err).toContain('could not read whether agents are at work');
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    it('goes on with --yes past a project whose data is damaged, and says so', async () => {
      const data = projectData();
      for (const file of [`${data}-wal`, `${data}-shm`]) rmSync(file, { force: true });
      writeFileSync(data, 'not a database');

      const result = await otea('uninstall', '--only', 'machine', '--purge-data', '--yes');

      expect(result.code, result.err).toBe(0);
      expect(result.err).toContain('could not read whether agents are at work');
      expect(existsSync(join(home, 'registry.db'))).toBe(false);
    });

    it('says in its question that a local project’s worktrees go with it', async () => {
      const local = tempGitRepo();
      try {
        const there = cliAt(local.dir);
        expect((await there('init', '--local')).code).toBe(0);
        const worktrees = join(local.dir, '.otea', 'worktrees');
        mkdirSync(join(worktrees, 'TASKS-1'), { recursive: true });

        const answered = cliAt(local.dir, {}, undefined, undefined, async (question) => {
          asked.push(question);
          return 'no';
        });
        expect((await answered('uninstall', '--purge-data')).code).toBe(7);

        expect(asked[0]).toContain(realpathSync.native(worktrees));
        expect(asked[0]).toContain('not committed');
      } finally {
        local.remove();
      }
    });

    it('offers an agent no way through the desk, which has none', async () => {
      const refused = await cliAt(repo.dir, { OTEA_AGENT: 'claude' })('uninstall', '--purge-data');

      expect(refused.err).toContain('in a terminal of their own');
      expect(refused.err).not.toContain('desk');
    });

    it('keeps the data unless asked, and a no at the prompt keeps it too', async () => {
      expect((await otea('uninstall')).code).toBe(0);
      expect(existsSync(join(home, 'registry.db'))).toBe(true);

      const refused = await answering('no')('uninstall', '--purge-data');

      expect(refused.code).toBe(7);
      expect(asked[0]).toContain(home);
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
      const unasked = await otea('uninstall', '--purge-data');
      expect(unasked.code).toBe(7);
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    it('--dry-run only says it would delete it', async () => {
      const result = await otea('uninstall', '--purge-data', '--dry-run');

      expect(result.out).toContain(`Would delete the Otea data in ${home}`);
      expect(existsSync(join(home, 'registry.db'))).toBe(true);
    });

    it('deletes the Otea home after a yes, or --yes', async () => {
      const result = await answering('yes')('uninstall', '--purge-data');

      expect(result.code).toBe(0);
      expect(result.out).toContain(`Deleted the Otea data in ${home}`);
      expect(existsSync(home)).toBe(false);
      expect(status()).toBe('');

      mkdirSync(home);
      await otea('init', '--template', 'none');
      expect((await otea('uninstall', '--purge-data', '--yes')).code).toBe(0);
      expect(existsSync(join(home, 'registry.db'))).toBe(false);
    });

    it('never deletes a folder that holds the repo it runs in', async () => {
      vi.stubEnv('OTEA_HOME', repo.dir);
      // A registry that reads and lists nothing, so what refuses is where the command runs.
      const registry = new DatabaseSync(join(repo.dir, 'registry.db'));
      migrateRegistry(registry);
      registry.close();
      mkdirSync(join(repo.dir, 'data'));

      const result = await otea('uninstall', '--purge-data', '--yes');

      expect(result.code).toBe(7);
      expect(result.err).toContain('or holds the folder you are in');
      expect(existsSync(join(repo.dir, 'data'))).toBe(true);
      expect(existsSync(join(repo.dir, 'registry.db'))).toBe(true);
    });
  });
});

describe('uninstall --only machine', () => {
  let repo: ReturnType<typeof tempGitRepo>;

  beforeEach(async () => {
    repo = tempGitRepo();
    expect((await spawnCli(repo.dir, 'init', '--local')).code).toBe(0);
  });

  afterEach(async () => {
    await spawnCli(repo.dir, 'serve', 'stop');
    repo.remove();
  });

  it('stops this home’s background server by its pid, and a dry run only says it would', async () => {
    // The person starts it: a printed sign-in link is theirs, never an agent's.
    const started = await spawnPerson(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(started.code).toBe(0);
    const running = readServeFile(process.env.OTEA_HOME ?? '');
    expect(running).toBeDefined();
    const pid = running?.pid ?? 0;

    const dry = await spawnCli(repo.dir, 'uninstall', '--only', 'machine', '--dry-run');
    expect(dry.out).toContain(`Would stop otea serve (pid ${pid}`);
    expect(processAlive(pid)).toBe(true);

    const result = await spawnCli(repo.dir, 'uninstall', '--only', 'machine');

    expect(result.code).toBe(0);
    expect(result.out).toContain(`Stopped otea serve (pid ${pid}`);
    await until(() => !processAlive(pid), 15_000);
    expect(readServeFile(process.env.OTEA_HOME ?? '')).toBeUndefined();
  });
});
