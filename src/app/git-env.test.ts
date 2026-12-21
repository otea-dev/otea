import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { makeCopy } from './copy.ts';
import { gitRun } from './git-run.ts';
import { liveBoardOf } from './next.ts';
import { openProject } from './project.ts';

// What Otea runs on its own in the person's name (a landing, the fetch at a claim) never opens a prompt of
// any kind, whatever the environment supplies (an askpass helper, a credential window); the git command of
// an agent (its `handoff --push`) keeps the environment it always had, so the helper its harness supplies
// still answers. On a real git, against a real server that asks for credentials, with a helper that notes
// each time it is asked.
describe('who may be asked for a password', () => {
  let dir: string;
  let server: Server;
  let url: string;
  let marker: string;
  let repo: TempRepo;
  const keep = { ...process.env };
  const asked = () =>
    existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean).length : 0;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-askpass-'));
    marker = join(dir, 'asked.log').replace(/\\/g, '/');
    const helper = join(dir, 'ask.sh').replace(/\\/g, '/');
    writeFileSync(helper, `#!/bin/sh\necho asked >> "${marker}"\necho secret\n`);
    chmodSync(helper, 0o755);
    // A server that asks for credentials, and refuses whatever comes after.
    server = createServer((request, response) => {
      if (request.headers.authorization === undefined) {
        response.writeHead(401, { 'www-authenticate': 'Basic realm="otea"' });
      } else response.writeHead(404);
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/r.git`;
    repo = tempGitRepo();
    process.env.GIT_ASKPASS = helper;
    delete process.env.GIT_TERMINAL_PROMPT;
  });
  afterEach(async () => {
    for (const name of Object.keys(process.env)) if (!(name in keep)) delete process.env[name];
    Object.assign(process.env, keep);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    repo.remove();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('a landing and the fetch at a claim never ask; an agent’s hand-in push still can', async () => {
    git(repo.dir, 'config', 'core.autocrlf', 'false');
    // (an identity of the repository's own: the test does not depend on the computer's git config)
    git(repo.dir, 'config', 'user.name', 'someone');
    git(repo.dir, 'config', 'user.email', 'someone@example.test');
    writeFileSync(join(repo.dir, 'a.txt'), 'one\n');
    writeFileSync(join(repo.dir, '.gitignore'), '.otea/\n');
    git(repo.dir, 'add', '-A');
    git(repo.dir, 'commit', '-q', '-m', 'first');
    git(repo.dir, 'branch', '-M', 'main');
    git(repo.dir, 'remote', 'add', 'origin', url);

    // The landing's own git, and the claim's fetch: asked of the remote, never of the person.
    await gitRun(repo.dir, ['fetch', '--quiet', 'origin', 'main'], { timeoutMs: 20_000 });
    expect(asked()).toBe(0);
    const made = await makeCopy({
      checkout: repo.dir,
      id: 'CAM-9',
      title: 'x',
      base: 'main',
      prefix: 'cambio',
      slots: join(dir, 'slots'),
      alive: () => true,
    });
    expect(made.made).toBe(true);
    expect(asked()).toBe(0);

    // An agent hands in with --push from its copy: its git is run as it always was.
    const person = cliAt(repo.dir);
    expect((await person('init', '--local', '--template', 'none')).code).toBe(0);
    expect((await person('board', 'add', 'Cambios', '--template', 'changes')).code).toBe(0);
    declareProfiles(repo.dir, 'quill');
    const agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const created = await agent(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=que diga dos',
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    const open = openProject(repo.dir);
    try {
      const step = liveBoardOf(open, 'Cambios')?.def.steps.find(({ name }) => name === 'Hacerlo');
      if (!step) throw new Error('no Hacerlo');
      updateItemState(
        open.db,
        id,
        stateOf({ step: step.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      open.db.close();
    }
    const claimed = await agent('next', '--collection', 'Cambios', '--claim', '--copy');
    const tree = /Your copy: (.+?) \(branch/.exec(claimed.out)?.[1] ?? '';
    expect(tree, claimed.out + claimed.err).not.toBe('');
    const before = asked();
    writeFileSync(join(tree, 'a.txt'), 'two\n');
    const handed = await cliAt(tree, { OTEA_AGENT: 'quill' })(
      'handoff',
      id,
      '--commit',
      '--push',
      '--note',
      'lo cambié; probé; nada más',
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );
    // The server refuses the push afterwards; the helper of the agent's environment was asked.
    expect(handed.code, handed.out + handed.err).not.toBe(0);
    expect(asked(), handed.out + handed.err).toBeGreaterThan(before);
  }, 180_000);
});
