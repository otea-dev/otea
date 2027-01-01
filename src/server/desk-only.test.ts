import { mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checksFor, propose } from '../app/checks.ts';
import { addCollection } from '../app/collections.ts';
import { pairDevice } from '../app/devices.ts';
import { initProject, type Project } from '../app/project.ts';
import { tempGitRepo } from '../cli/testing.ts';
import { listCollections } from '../store/queries.ts';
import type { ProjectSettings } from './projects.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

const DESK = '192.168.1.24';
const LAN_HOST = `${DESK}:4400`;
const PHONE = '192.168.1.50';

// The routes that change how the project is set up: its paths and its boards (Studio's every write).
type DeskRoute = {
  method?: 'POST' | 'PUT' | 'DELETE';
  path: string;
  body: (repo: string) => unknown;
};
const DESK_ONLY: DeskRoute[] = [
  { path: '/api/project/paths', body: (repo) => ({ path: repo }) },
  { path: '/api/project/paths/relink', body: (repo) => ({ from: repo, to: repo }) },
  { path: '/api/project/paths/forget', body: (repo) => ({ path: repo }) },
  // Adding and deleting projects: the desk's own, never a paired phone's.
  { path: '/api/projects/check', body: (repo) => ({ path: repo }) },
  { path: '/api/projects', body: (repo) => ({ path: repo }) },
  { path: '/api/project/removal', body: () => ({ mode: 'keep' }) },
  { path: '/api/projects/kept/x-abcdef/restore', body: () => ({}) },
  { path: '/api/projects/kept/x-abcdef/purge', body: () => ({ name: 'x' }) },
  // Freeing disk space: the files of closed items go for good.
  { path: '/api/project/space', body: () => ({ after: 30 }) },
  { path: '/api/project/space/restore', body: () => ({ item: 'X-1' }) },
  // Deleting an agent's working copy: files on this computer go for good.
  { path: '/api/project/copies/delete', body: () => ({ key: 'x:y', stamp: 'x' }) },
  // The switch of the computer's turns (server/computer.test.ts holds the rest of its routes).
  { path: '/api/computer/switch', body: () => ({ on: true }) },
  // The accounts of Claude Code on this computer (server/assistant-routes.ts).
  { path: '/api/assistant/account', body: () => ({ account: 'default' }) },
  { path: '/api/assistant/accounts', body: () => ({ name: 'work' }) },
  { path: '/api/assistant/accounts/remove', body: () => ({ name: 'work' }) },
  // Writing Otea's pre-push hook into the project's repos.
  { path: '/api/project/git-hook', body: () => ({}) },
  // Who does the project's paperwork, and what Otea runs: the person's tap at the desk (app/paperwork.ts).
  { path: '/api/project/paperwork', body: () => ({ mode: 'otea' }) },
  { path: '/api/project/paperwork', body: () => ({ mode: 'dismiss' }) },
  // «It is the same project»: the person's word about a remote added after Otea first saw the repository.
  { path: '/api/project/paperwork/same-project', body: (repo) => ({ checkout: repo }) },
  { path: '/api/project/checks', body: () => ({ repo: '*', config: { checks: [] } }) },
  { path: '/api/project/checks/accept', body: () => ({ id: 1, hash: 'x' }) },
  { path: '/api/project/checks/decline', body: () => ({ id: 1 }) },
  { path: '/api/boards', body: () => ({ name: 'Criaturas', lang: 'es' }) },
  { path: '/api/boards/set', body: () => ({ set: 'product', lang: 'es', boards: [] }) },
  {
    path: '/api/boards/agent-draft',
    body: () => ({ name: 'Criaturas', need: 'Un tablero', agent: null, lang: 'es' }),
  },
  { path: '/api/boards/publish-pair', body: () => ({ parent: 'b1', child: 'b2', moves: {} }) },
  { path: '/api/boards/restore-pair', body: () => ({ parent: 'b1', child: 'b2', versions: {} }) },
  {
    method: 'PUT',
    path: '/api/boards/b1/draft',
    body: () => ({ definition: {}, baseVersion: null }),
  },
  { method: 'DELETE', path: '/api/boards/b1/draft', body: () => ({}) },
  { path: '/api/boards/b1/draft/merge', body: () => ({ evidence: 1 }) },
  { path: '/api/boards/b1/publish', body: () => ({ moves: {} }) },
  { path: '/api/boards/b1/restore', body: () => ({ version: null }) },
  // Opening and closing the local network to phones.
  { path: '/api/lan/open', body: () => ({}) },
  { path: '/api/lan/close', body: () => ({}) },
  { path: '/api/boards/b1/archive', body: () => ({}) },
  { path: '/api/boards/b1/unarchive', body: () => ({}) },
  { method: 'DELETE', path: '/api/boards/b1', body: () => ({ confirm: 'Criaturas' }) },
  // The person's rules: what every agent is told of how they work (app/rules.ts).
  { path: '/api/rules', body: () => ({ list: 'project', text: 'x' }) },
  { path: '/api/rules/undo', body: () => ({ list: 'general', act: 1 }) },
  { path: '/api/rules/settings', body: () => ({ batchAt: 3 }) },
  { path: '/api/rules/p1/move', body: () => ({}) },
  { method: 'PUT', path: '/api/rules/p1', body: () => ({ text: 'y' }) },
  { method: 'DELETE', path: '/api/rules/p1', body: () => ({}) },
];

describe('desk-only routes, with LAN access on', () => {
  const repos: Array<{ dir: string; remove: () => void }> = [];
  let home: string;
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;
  let folder: string;

  const repo = () => {
    const made = tempGitRepo();
    repos.push(made);
    return made.dir;
  };
  // This computer's signed-in browser, or a paired phone on the LAN.
  const post = (
    path: string,
    body: unknown,
    from: 'desk' | 'phone',
    method: DeskRoute['method'] = 'POST',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : LAN_HOST;
    const headers = {
      host,
      origin: `http://${host}`,
      cookie: from === 'desk' ? SESSION_COOKIE : phoneCookie,
      'content-type': 'application/json',
    };
    const remoteAddress = from === 'desk' ? '127.0.0.1' : PHONE;
    return Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}${path}`,
        { method, headers, body: JSON.stringify(body) },
        { incoming: { socket: { remoteAddress } } },
      ),
    );
  };
  const settings = async () => {
    const response = await server.app.request(
      `/p/${project.identity.id}/api/project/settings`,
      { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    return (await response.json()) as ProjectSettings;
  };

  const boards = async () => {
    const response = await server.app.request(
      `/p/${project.identity.id}/api/boards`,
      { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    return ((await response.json()) as { boards: Array<{ name: string }> }).boards;
  };

  // A project served with LAN access on and a paired phone. Opening one costs several git and
  // migration steps, which a loaded Windows runner stretches to seconds, so the refusals, which
  // change nothing, share one; the desk's writes each get their own.
  const open = () => {
    home = mkdtempSync(join(tmpdir(), 'otea-desk-home-'));
    const env = { OTEA_HOME: home };
    project = initProject(repo(), {}, env);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] }, env });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
    // A real folder for the routes that name one; a refused request never reads it.
    folder = repo();
  };
  const shut = () => {
    server.close();
    project.db.close();
    for (const made of repos.splice(0)) made.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  };

  describe('from a paired device', () => {
    beforeAll(open);
    afterAll(shut);

    it.each(DESK_ONLY)(
      'refuses $method $path to a paired device with 403',
      async ({ method, path, body }) => {
        const response = await post(path, body(folder), 'phone', method);

        expect(response.status).toBe(403);
        expect(((await response.json()) as { error: unknown }).error).toMatchObject({
          code: 'forbidden',
          details: { kind: 'desk_only' },
        });
      },
    );

    it.each([
      '/api/project/copies',
      '/api/project/copies/count',
      '/api/project/copies/one?key=x',
      '/api/project/copies/size?key=x',
    ])('does not let a paired device read %s', async (path) => {
      const response = await server.app.request(
        `/p/${project.identity.id}${path}`,
        { headers: { host: LAN_HOST, cookie: phoneCookie } },
        { incoming: { socket: { remoteAddress: PHONE } } },
      );

      expect(response.status).toBe(403);
    });

    it('changes nothing for a paired device', async () => {
      const before = await settings();
      for (const { method, path, body } of DESK_ONLY)
        await post(path, body(folder), 'phone', method);

      expect(await settings()).toEqual(before);
      expect((await boards()).map(({ name }) => name)).toEqual(['Pedidos']);
      expect(listCollections(project.db).map(({ name }) => name)).toEqual(['Pedidos']);
    });
  });

  describe('for the desk and for items', () => {
    beforeEach(open);
    afterEach(shut);

    it('lets the desk add, relink and forget a path', async () => {
      const added = repo();

      expect((await post('/api/project/paths', { path: added }, 'desk')).status).toBe(201);
      expect((await settings()).paths.map((path) => path.path)).toContain(added);
      const moved = join(
        realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-desk-moved-'))),
        'repo',
      );
      renameSync(added, moved);
      repos.push({
        dir: moved,
        remove: () => rmSync(moved, { recursive: true, force: true, maxRetries: 10 }),
      });
      const relinked = await post('/api/project/paths/relink', { from: added, to: moved }, 'desk');
      expect(relinked.status).toBe(200);
      expect((await post('/api/project/paths/forget', { path: moved }, 'desk')).status).toBe(200);
    });

    it('refuses a change of a rule made over words that are no longer there', async () => {
      await post('/api/rules', { list: 'project', text: 'Capturas' }, 'desk');
      const change = (text: string, was: string) =>
        post(
          '/api/rules/p1',
          { text, was: { text: was, where: { kind: 'always' } } },
          'desk',
          'PUT',
        );
      expect((await change('Capturas en oscuro', 'Capturas')).status).toBe(200);

      const refused = await change('Capturas en claro', 'Capturas');

      expect(((await refused.json()) as { error: unknown }).error).toMatchObject({
        details: { kind: 'rule', why: 'changed' },
      });
      expect(project.db.prepare('SELECT text FROM rules').all()).toEqual([
        { text: 'Capturas en oscuro' },
      ]);
    });

    it('does not let a paired device undo what would change the list of all projects', async () => {
      await post('/api/rules', { list: 'project', text: 'Sin guiones largos' }, 'desk');
      const moved = await post('/api/rules/p1/move', {}, 'desk');
      const { undo } = (await moved.json()) as { undo: unknown };

      const refused = await post('/api/rules/undo', undo, 'phone');

      expect(refused.status).toBe(403);
      expect(server.machine.prepare('SELECT removed_at FROM rules').all()).toEqual([
        { removed_at: null },
      ]);
      expect((await post('/api/rules/undo', undo, 'desk')).status).toBe(200);
    });

    it("lets the desk say who does the paperwork, and answer Otea's offer", async () => {
      const first = await post('/api/project/paperwork', { mode: 'otea' }, 'desk');
      expect(first.status).toBe(200);
      expect(((await first.json()) as { mode: string }).mode).toBe('otea');
      expect((await settings()).paperwork.mode).toBe('otea');
      const bad = await post('/api/project/paperwork', { mode: 'someone' }, 'desk');
      expect(bad.status).toBe(422);
      const later = await post('/api/project/paperwork', { mode: 'dismiss' }, 'desk');
      expect(((await later.json()) as { dismissed: boolean }).dismissed).toBe(true);
    });

    it('lets the desk accept a proposal of checks exactly as it looked at it, and no other, and write its own', async () => {
      const proposal = propose(project, {
        repo: '*',
        config: { checks: [{ name: 'tests', run: 'npm test' }] },
        by: { kind: 'agent', name: 'quill' },
      });
      const before = await post(
        '/api/project/checks/accept',
        { id: proposal.id, hash: 'not-it' },
        'desk',
      );
      expect(before.status).toBe(422);
      expect(checksFor(project, '*')).toBeUndefined();
      const done = await post(
        '/api/project/checks/accept',
        { id: proposal.id, hash: proposal.hash },
        'desk',
      );
      expect(done.status).toBe(200);
      expect(checksFor(project, '*')?.config.checks[0]?.run).toBe('npm test');
      const own = await post(
        '/api/project/checks',
        { repo: '*', config: { checks: [{ name: 'tests', run: 'make test' }] } },
        'desk',
      );
      expect(own.status).toBe(200);
      expect(checksFor(project, '*')?.version).toBe(2);
      const second = propose(project, {
        repo: '*',
        config: { checks: [{ name: 'lint', run: 'npm run lint' }] },
        by: { kind: 'agent', name: 'quill' },
      });
      expect((await post('/api/project/checks/decline', { id: second.id }, 'desk')).status).toBe(
        200,
      );
      expect(checksFor(project, '*')?.version).toBe(2);
    });

    it('lets the desk create a board', async () => {
      expect((await post('/api/boards', { name: 'Criaturas', lang: 'es' }, 'desk')).status).toBe(
        201,
      );
      expect((await boards()).map(({ name }) => name).sort()).toEqual(['Criaturas', 'Pedidos']);
    });

    it('still lets a paired device work on items', async () => {
      addCollection(project, { name: 'tasks' });
      const created = await post(
        '/api/items',
        { collection: 'tasks', fields: { title: 'From the phone', description: 'Now' } },
        'phone',
      );

      expect(created.status).toBe(201);
    });
  });
});
