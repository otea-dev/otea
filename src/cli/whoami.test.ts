import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { endProcess, waitBeat } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, presetCollection, tempGitRepo } from './testing.ts';

// One agent, one name across sessions (P2S-5, P3C-7, P6-6, P7-12, P8-3): a new session asks
// otea whoami and gets back the name it worked under from this folder through the same harness,
// while nobody works under it now; a second terminal next to a working agent never gets its name.
describe('otea whoami', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;

  const json = async (cli: Cli, ...argv: string[]) =>
    JSON.parse((await cli(...argv, '--json')).out);

  // A session of `name` through `harness`, from the repo, that has since ended.
  const workedHere = async (name: string, harness: string, from = repo.dir) => {
    const agent = cliAt(from, { OTEA_AGENT: name });
    await agent(
      'profile',
      '--model',
      'claude-haiku-4-5',
      '--effort',
      'unknown',
      '--harness',
      harness,
    );
    await agent('list');
  };

  // Moves every sighting ten minutes back: those sessions ended.
  const later = () => {
    const project = openProject(repo.dir);
    try {
      const past = new Date(Date.now() - 10 * 60_000).toISOString();
      project.db.prepare('UPDATE agents SET last_seen = ?').run(past);
    } finally {
      project.db.close();
    }
  };

  // Moves the names whoami handed out ten minutes back: the sessions it handed them to are long
  // under way, so the next ask stands for a later session.
  const offersLater = () => {
    const project = openProject(repo.dir);
    try {
      const past = new Date(Date.now() - 10 * 60_000).toISOString();
      project.db.prepare('UPDATE name_offers SET offered_at = ?').run(past);
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    await otea('init', '--local');
    presetCollection(repo.dir, 'tasks');
  });

  afterEach(() => repo.remove());

  it('gives a returning session of the same harness its name back', async () => {
    await workedHere('ana', 'claude-code');
    later();

    const { code, out } = await otea('whoami', '--harness', 'Claude Code');

    expect(code).toBe(0);
    expect(out).toMatch(/^Reuse your name: ana \(last seen /);
    expect(out).toContain('--as ana');
    offersLater();
    expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({
      name: 'ana',
      reuse: true,
    });
  });

  it('never gives the name a session works under: a second terminal picks its own', async () => {
    await workedHere('ana', 'claude-code');
    const ana = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
    await ana('create', '--collection', 'tasks', '--title', 'Docs', '--description', 'For v1');
    await ana('claim', 'TASKS-1');

    const { out } = await otea('whoami', '--harness', 'claude-code');

    expect(out).toBe(
      'Take the name ana-2: your earlier name here is taken by a session working now, and ana-2 is handed to this session only. Put it on every command: --as ana-2 (MCP tools: as).\n',
    );
    expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({
      name: null,
      reuse: false,
      suggested: 'ana-3',
      working: ['ana', 'ana-2'],
    });
  });

  // P6-R2-1: two sessions started together both ran whoami before either acted, both were told
  // to reuse one name, and both worked under it, sharing its leases.
  it('hands two sessions that ask at once distinct names', async () => {
    await workedHere('ana', 'claude-code');
    later();

    const first = await json(otea, 'whoami', '--harness', 'claude-code');
    const second = await json(otea, 'whoami', '--harness', 'claude-code');

    expect(first).toMatchObject({ name: 'ana', reuse: true });
    expect(second).toMatchObject({ name: null, reuse: false, suggested: 'ana-2' });
    expect(second.working).toContain('ana');
  });

  // P7-R3-11: claude-haiku's session ended with a lease on an item; the next day whoami skipped
  // its name as busy and handed the session another one (with the command line as its harness),
  // so what landed then was recorded under the wrong agent.
  it('gives back the name of an ended session that still holds an item, with what it holds', async () => {
    await workedHere('claude-haiku', 'claude-code');
    const haiku = cliAt(repo.dir, { OTEA_AGENT: 'claude-haiku' });
    await haiku('create', '--collection', 'tasks', '--title', 'Rachas', '--description', 'x');
    expect((await haiku('claim', 'TASKS-1')).code).toBe(0);
    const project = openProject(repo.dir);
    try {
      const past = new Date(Date.now() - 16 * 60_000).toISOString();
      project.db.prepare('UPDATE agents SET last_seen = ?, acted_at = ?').run(past, past);
    } finally {
      project.db.close();
    }

    const { out } = await otea('whoami');

    expect(out).toMatch(/^Reuse your name: claude-haiku \(last seen /);
    expect(out).toContain(
      'claude-haiku holds TASKS-1 from its last session: carry it on (otea next) or let go of it (otea release TASKS-1).',
    );
    expect(out).not.toContain('acted moments ago');
    // Declared again without --harness, its profile keeps the harness it had.
    const declared = await haiku('profile', '--model', 'claude-haiku-5-5', '--effort', 'unknown');
    expect(declared.out).toContain('on claude-code');
  });

  // A session that closed a moment ago comes back under its name, told another may still be at it.
  it('gives back the name of an agent that acted moments ago, saying another terminal may have it', async () => {
    await workedHere('ana', 'claude-code');

    const { out } = await otea('whoami', '--harness', 'claude-code');

    expect(out).toMatch(/^Reuse your name: ana/);
    expect(out).toContain(
      'ana acted moments ago: keep the name unless you know another terminal of yours works as ana now; then take a new name of your own. Decide it yourself: never ask the person which name to use.',
    );
    offersLater();
    expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({
      name: 'ana',
      lately: true,
    });
  });

  it('gives no name worked under through another harness, or from another folder', async () => {
    await workedHere('ana', 'claude-code');
    const elsewhere = join(repo.dir, '..', `${repo.dir.split(/[\\/]/).pop()}-wt`);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: repo.dir,
        stdio: 'ignore',
      });
    git('commit', '--quiet', '--allow-empty', '-m', 'first');
    execFileSync('git', ['worktree', 'add', '--quiet', '--detach', elsewhere], {
      cwd: repo.dir,
      stdio: 'ignore',
    });
    try {
      await workedHere('bo', 'opencode', elsewhere);
      later();

      expect((await json(otea, 'whoami', '--harness', 'opencode')).name).toBeNull();
      expect((await json(otea, 'whoami', '--harness', 'claude-code')).name).toBe('ana');
      expect((await json(cliAt(elsewhere), 'whoami', '--harness', 'opencode')).name).toBe('bo');
    } finally {
      execFileSync('git', ['worktree', 'remove', '--force', elsewhere], { cwd: repo.dir });
    }
  });

  // P6-R2-2: a CLI test name (profile --harness cli) was handed to a Claude session.
  it('gives no name declared for the command line to a session of another harness', async () => {
    await workedHere('probe', 'cli');
    later();

    expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({ name: null });
  });

  // P2S-R2-3: a name seen only through a failed command was offered before one with a profile.
  it('prefers the name whose profile names the harness over one with no profile', async () => {
    await workedHere('a1', 'claude-code');
    await cliAt(repo.dir, { OTEA_AGENT: 'a2-probe' })('list');
    later();
    // a2-probe was seen last.
    const project = openProject(repo.dir);
    try {
      const after = new Date(Date.now() - 9 * 60_000).toISOString();
      project.db.prepare("UPDATE agents SET last_seen = ? WHERE name = 'a2-probe'").run(after);
    } finally {
      project.db.close();
    }

    expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({
      name: 'a1',
      others: ['a2-probe'],
    });
  });

  // P8-R2-9: "Open Code 2.0" matched no opencode agent, and an agent of unknown harness was
  // offered as one that worked "through this harness".
  it('matches a harness named with its version, and says so only for the same harness', async () => {
    await workedHere('oc', 'opencode');
    later();

    const { out } = await otea('whoami', '--harness', 'Open Code 2.0');
    expect(out).toContain('Reuse your name: oc');
    expect(out).toContain('worked here before through this harness');

    await cliAt(repo.dir, { OTEA_AGENT: 'pa' })('list');
    later();
    offersLater();
    const told = await otea('whoami', '--harness', 'codex');
    expect(told.out).toContain('Reuse your name: pa');
    expect(told.out).not.toContain('through this harness');
    expect(told.out).toContain('its harness is not known');
  });

  // p3-company run 2: the person restarted the agent mid-setup so MCP would load; the new session
  // lost the interview, and nothing pointed it to the board it had begun to draft.
  it('points a new session to a board draft left open, kept as it was', async () => {
    await workedHere('ana', 'claude-code');
    const drafted = await cliAt(repo.dir, { OTEA_AGENT: 'ana' })(
      'board',
      'draft',
      '--new',
      'Cambios',
      '--why',
      'Los cambios de la API',
    );
    expect(drafted.code).toBe(0);
    // Its session ended: the wait it listened through (this test's process) is gone.
    const project = openProject(repo.dir);
    try {
      waitBeat(project.db, { agent: 'ana', channel: 'cli', waiter: process.pid }).run();
      endProcess(project.db, process.pid);
    } finally {
      project.db.close();
    }
    later();

    const { out } = await otea('whoami', '--harness', 'claude-code');

    expect(out).toMatch(/^Reuse your name: ana /);
    expect(out).toContain(
      'A board draft is open on PED-1, "Cambios", held by ana: Otea kept it as it was. If you were drafting it, carry it on: otea show PED-1 --as ana says how to hand it in.',
    );
  });

  it('names the agent that holds a board draft left open, under another name', async () => {
    await workedHere('ana', 'claude-code');
    await cliAt(repo.dir, { OTEA_AGENT: 'ana' })(
      'board',
      'draft',
      '--new',
      'Cambios',
      '--why',
      'x',
    );

    const { out } = await otea('whoami', '--harness', 'claude-code');

    expect(out).toMatch(/^Take the name ana-2/);
    expect(out).toContain('A board draft is open on PED-1, "Cambios", held by ana.');
    expect(out).not.toContain('carry it on');
  });

  it('says nothing of board drafts when none is open', async () => {
    await workedHere('ana', 'claude-code');
    later();

    expect((await otea('whoami', '--harness', 'claude-code')).out).not.toContain('board draft');
  });

  it('says who you are when you gave a name', async () => {
    const { out } = await cliAt(repo.dir, { OTEA_AGENT: 'ana' })('whoami');

    expect(out).toBe('You are ana: put it on every command (--as ana; MCP tools: as).\n');
  });

  it('reads the harness from the MCP client, needing no name', async () => {
    await workedHere('ana', 'claude-code');
    later();
    const client = new Client({ name: 'claude-code', version: '2.1.0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(COMMANDS, { cwd: repo.dir, json: true, warn: () => {} }).connect(
      serverSide,
    );
    await client.connect(clientSide);
    try {
      const reply = await client.callTool({ name: 'whoami', arguments: {} });

      expect(reply.isError).toBeFalsy();
      const said = JSON.parse((reply.content as { text: string }[])[0]?.text ?? '');
      expect(said).toMatchObject({ name: 'ana', reuse: true });
    } finally {
      await client.close();
    }
  });

  // D-17baf2 (truth audit rc12, six personas): the study's assistant restarted, ran whoami as the
  // prompt says, and was handed «the agent that worked here before» for its folder and harness: a
  // worker that wrote CAM-3. Talk named it the assistant while the Agents menu listed the others.
  describe('as a session that starts as the assistant', () => {
    // `ana` took an item and is gone: the name a plain whoami hands out.
    const anaWorked = async () => {
      await workedHere('ana', 'claude-code');
      const ana = cliAt(repo.dir, { OTEA_AGENT: 'ana' });
      const made = await ana('create', '--collection', 'tasks', '--title', 'First');
      if (made.code !== 0) throw new Error(made.err);
      const claimed = await ana('claim', 'TASKS-1');
      if (claimed.code !== 0) throw new Error(claimed.err);
      await ana('release', 'TASKS-1');
      later();
      offersLater();
    };

    // The assistant `sol` declared and was last heard 40 minutes ago, its session unknown.
    const solWentQuiet = async () => {
      const sol = cliAt(repo.dir, { OTEA_AGENT: 'sol' });
      const declared = await sol(
        'profile',
        '--role',
        'assistant',
        '--model',
        'claude-haiku-4-5',
        '--effort',
        'unknown',
        '--harness',
        'claude-code',
      );
      if (declared.code !== 0) throw new Error(declared.err);
      const project = openProject(repo.dir);
      try {
        const past = new Date(Date.now() - 40 * 60_000).toISOString();
        project.db.prepare('UPDATE agents SET last_seen = ?, acted_at = ?').run(past, past);
      } finally {
        project.db.close();
      }
      offersLater();
    };

    it('never hands out the name of an agent that took items', async () => {
      await anaWorked();
      // The control: a worker's session is handed ana, as always.
      expect(await json(otea, 'whoami', '--harness', 'claude-code')).toMatchObject({ name: 'ana' });
      offersLater();

      const said = await json(otea, 'whoami', '--role', 'assistant', '--harness', 'claude-code');

      expect(said.name).toBeNull();
      expect(said.reuse).toBe(false);
      const { out } = await otea('whoami', '--role', 'assistant', '--harness', 'claude-code');
      expect(out).toMatch(/pick a new short name of your own/);
      expect(out).toContain('never the name of another agent here');
      expect(out).not.toContain('Reuse your name');
    });

    it('gives the assistant its own name back once that session is gone', async () => {
      await anaWorked();
      await solWentQuiet();

      const said = await json(otea, 'whoami', '--role', 'assistant', '--harness', 'claude-code');

      expect(said).toMatchObject({ name: 'sol', reuse: true });
      // And the other way: a worker's session is never handed the assistant's name.
      offersLater();
      expect((await json(otea, 'whoami', '--harness', 'claude-code')).name).not.toBe('sol');
    });

    it('refuses to declare the assistant under the name of an agent that took items', async () => {
      await anaWorked();

      const { code, err } = await cliAt(repo.dir, { OTEA_AGENT: 'ana' })(
        'profile',
        '--role',
        'assistant',
      );

      expect(code).not.toBe(0);
      expect(err).toContain('already works here as a worker');
      const status = await json(otea, 'whoami', '--role', 'assistant');
      expect(status.name).toBeNull();
    });
  });
});
