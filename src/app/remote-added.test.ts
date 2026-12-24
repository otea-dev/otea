import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliAt, type TempRepo, tempGitRepo } from '../cli/testing.ts';
import { projectSettings } from '../server/projects.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { openProject, type Project } from './project.ts';
import { confirmRemoteAdded, remotesAddedLater, repoNameAt } from './repos.ts';

// A remote added after Otea first saw the repository is told where the person turns landing by Otea
// on, with the one tap or the one command that settles it: the first landing never stops to ask it by
// surprise, in a project that was already in use.
describe('a remote added after Otea first saw the repository', () => {
  let repo: TempRepo;
  let home: string;
  let bare: string;
  let project: Project;
  const env = () => ({ ...process.env, OTEA_HOME: home });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  // A read of the desk's, as the page makes it.
  const ask = async (of: Project, path: string): Promise<unknown> => {
    const server = createServer(of, { token: TOKEN, env: env() });
    try {
      const answer = await server.app.request(
        `/p/${of.identity.id}/api${path}`,
        { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      );
      expect(answer.status, await answer.clone().text()).toBe(200);
      return await answer.json();
    } finally {
      server.close();
    }
  };

  // The note of a project made with Otea asks for this alone: the same words the settings carry.
  it('answers who does the paperwork without reading the settings', async () => {
    const { remoteAdded: _, ...paperwork } = projectSettings(project, env()).paperwork;
    expect(await ask(project, '/project/paperwork')).toEqual(paperwork);
  });

  beforeEach(async () => {
    repo = tempGitRepo();
    home = mkdtempSync(join(tmpdir(), 'otea-remote-added-home-'));
    bare = mkdtempSync(join(tmpdir(), 'otea-remote-added-bare-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', bare], { stdio: 'ignore' });
    writeFileSync(join(repo.dir, 'a.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
    expect((await cliAt(repo.dir, { OTEA_HOME: home })('init', '--local')).code).toBe(0);
    project = openProject(repo.dir);
  }, 60_000);

  afterEach(() => {
    project.db.close();
    repo.remove();
    for (const dir of [home, bare]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('says nothing while no remote was added', () => {
    expect(remotesAddedLater(project, env())).toEqual([]);
    expect(projectSettings(project, env()).paperwork.remoteAdded).toEqual([]);
  });

  it('is named where landing by Otea is turned on, and one tap says it is the same project', async () => {
    // Otea first saw the repository by its first commit, and the remote came after.
    expect(remotesAddedLater(project, env())).toEqual([]);
    git('remote', 'add', 'origin', bare);
    const found = remotesAddedLater(project, env());
    expect(found).toHaveLength(1);
    expect(found[0]?.repo).toBeTruthy();
    expect(found[0]?.checkout.toLowerCase()).toBe(repo.dir.toLowerCase());
    // What the desk's settings carry: the same list, and the name the one command takes.
    expect(projectSettings(project, env()).paperwork.remoteAdded).toEqual(found);
    // The desk's offer row asks for this alone, not for the whole settings.
    expect(await ask(project, '/project/paperwork/remote-added')).toEqual({ remoteAdded: found });
    // Until it is said, a landing would stop on it: the repository is unknown by that remote.
    expect(() => repoNameAt(project, repo.dir, env())).toThrow(/remote was added after Otea first/);

    // The desk's tap: the person's own, through the signed-in route.
    const server = createServer(project, { token: TOKEN, env: env() });
    try {
      const headers = {
        host: LOCAL_HOST,
        cookie: SESSION_COOKIE,
        origin: `http://${LOCAL_HOST}`,
        'content-type': 'application/json',
      };
      const incoming = { incoming: { socket: { remoteAddress: '127.0.0.1' } } };
      const wrong = await server.app.request(
        `/p/${project.identity.id}/api/project/paperwork/same-project`,
        { method: 'POST', headers, body: JSON.stringify({ checkout: join(repo.dir, 'nope') }) },
        incoming,
      );
      expect(wrong.status).toBe(404);
      const tap = await server.app.request(
        `/p/${project.identity.id}/api/project/paperwork/same-project`,
        { method: 'POST', headers, body: JSON.stringify({ checkout: found[0]?.checkout }) },
        incoming,
      );
      expect(tap.status, await tap.clone().text()).toBe(200);
    } finally {
      server.close();
    }
    // Said: nothing left to say, and the repository is known by its remote now.
    expect(remotesAddedLater(project, env())).toEqual([]);
    expect(projectSettings(project, env()).paperwork.remoteAdded).toEqual([]);
    expect(repoNameAt(project, repo.dir, env())).toBe(found[0]?.repo);
  });

  it('the command in a terminal says the same, and the list is empty after it', () => {
    git('remote', 'add', 'origin', bare);
    const [found] = remotesAddedLater(project, env());
    if (found === undefined) throw new Error('it should be listed');
    // `otea repos add --name <repo>` is the act the tap makes.
    confirmRemoteAdded(project, found.checkout, env());
    expect(remotesAddedLater(project, env())).toEqual([]);
  });

  it('a folder that is not in that case cannot be confirmed (the tap never names a repository by chance)', () => {
    expect(() => confirmRemoteAdded(project, repo.dir, env())).toThrow(/waiting for your word/);
  });
});
