import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryMachine } from '../app/machine.ts';
import { initProject } from '../app/project.ts';
import { removeProject } from '../app/trash.ts';
import { ended, tempGitRepo } from '../cli/testing.ts';
import { machineProjects } from './hub.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// Deleting and adding a project on the desk, with the real server holding the databases open.
describe('the desk adds and deletes projects', () => {
  const repos: Array<{ dir: string; remove: () => void }> = [];
  let home: string;
  let env: Record<string, string>;
  let server: OteaServer;
  let id: string;
  let name: string;

  const made = () => {
    const repo = tempGitRepo();
    repos.push(repo);
    return repo.dir;
  };
  const call = (path: string, method = 'GET', payload?: unknown) =>
    Promise.resolve(
      server.app.request(`/p/${id}${path}`, {
        method,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        headers: {
          host: LOCAL_HOST,
          origin: `http://${LOCAL_HOST}`,
          cookie: SESSION_COOKIE,
          'content-type': 'application/json',
        },
      }),
    );

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-delete-home-'));
    env = { OTEA_HOME: home };
    const first = initProject(made(), {}, env);
    ({ id, name } = first.identity);
    first.db.close();
    const second = initProject(made(), {}, env);
    second.db.close();
    server = createServer(machineProjects(env, memoryMachine()), {
      token: TOKEN,
      env,
      livenessEveryMs: 50,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    server.close();
    for (const repo of repos.splice(0)) repo.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  it('closes the open database first, keeps the folder, and tells the pages open on it that it was deleted', async () => {
    expect((await call('/api/project')).status).toBe(200);

    const done = await call('/api/project/removal', 'POST', { mode: 'keep' });
    const body = (await done.json()) as { status: string; next: string | null };

    expect(done.status).toBe(200);
    // Windows cannot move a folder whose database is open: the server let go of it first.
    expect(body.status).toBe('kept');
    expect(body.next).not.toBe(id);
    expect(existsSync(join(home, 'data', id))).toBe(false);
    const after = await call('/api/project');
    expect(after.status).toBe(410);
    expect(((await after.json()) as { error: { code: string } }).error.code).toBe(
      'project_deleted',
    );
    const kept = (await (
      await server.app.request('/api/projects/kept', {
        headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
      })
    ).json()) as Array<{
      id: string;
      daysLeft: number;
    }>;
    expect(kept).toMatchObject([{ id, daysLeft: 30 }]);
  });

  it('lets go of the folder it watches for commits, with a page streaming changes open on it', async () => {
    // An open desk is subscribed to the change feed, which looks at the project's folder the moment
    // its files change: a watched folder cannot be moved on Windows, so the delete must end that too.
    const stream = await call('/api/stream');
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('ready');

    const done = await call('/api/project/removal', 'POST', { mode: 'keep' });

    expect(((await done.json()) as { status: string }).status).toBe('kept');
    expect(existsSync(join(home, 'data', id))).toBe(false);
    expect(existsSync(join(home, 'trash', id, 'data'))).toBe(true);
    await reader.cancel();
  });

  it('answers a project brought back as live, with no answer a browser may keep from when it was gone', async () => {
    // A browser keeps a 410 that says nothing about keeping for ever (RFC 9111: cacheable by default;
    // Chromium never asks again), so the project brought back still read as deleted.
    const live = await call('/api/project');
    expect(live.headers.get('cache-control')).toBe('no-store');
    expect((await call('/api/project/removal', 'POST', { mode: 'keep' })).status).toBe(200);
    const gone = await call('/api/project');
    expect(gone.status).toBe(410);
    expect(gone.headers.get('cache-control')).toBe('no-store');

    const restored = await server.app.request(`/api/projects/kept/${id}/restore`, {
      method: 'POST',
      headers: {
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        cookie: SESSION_COOKIE,
        'content-type': 'application/json',
      },
    });
    expect(restored.status).toBe(200);
    expect((await call('/api/project')).status).toBe(200);
  });

  it('asks for the name to delete for good, and then nothing of it is left', async () => {
    const refused = await call('/api/project/removal', 'POST', { mode: 'now', name: 'nope' });
    expect(refused.status).toBe(403);
    expect(existsSync(join(home, 'data', id))).toBe(true);

    const done = await call('/api/project/removal', 'POST', { mode: 'now', name });

    expect(((await done.json()) as { status: string }).status).toBe('deleted');
    expect(existsSync(join(home, 'data', id))).toBe(false);
    expect(existsSync(join(home, 'trash', id))).toBe(false);
    // Nothing of it is kept on disk, yet a page still open on it is told it was deleted.
    expect((await call('/api/project')).status).toBe(410);
  });

  it('lets go of a project the CLI deleted while it serves it, so the folder can be finished', async () => {
    expect((await call('/api/project')).status).toBe(200);

    // The CLI is another process: it cannot close what this server holds.
    const removal = removeProject(env, id, { mode: 'keep', facts: () => ({}) as never });
    expect(['kept', 'finishing']).toContain(removal.status);

    await vi.waitFor(() => expect(existsSync(join(home, 'trash', id, 'data'))).toBe(true), {
      timeout: 5000,
      interval: 50,
    });
    expect(existsSync(join(home, 'data', id))).toBe(false);
  });

  it('checks a typed folder and makes the project there, served at once', async () => {
    // Each look is a Node process started against a limit of 4 s, which a busy machine can miss:
    // what is asked here is what the looks say, and `slow` has its own test (app/removal.test.ts).
    vi.stubEnv('OTEA_LOOK_LIMIT_MS', '60000');
    const folder = made();
    const outside = mkdtempSync(join(tmpdir(), 'otea-delete-plain-'));

    const relative = await call('/api/projects/check', 'POST', { path: 'relative/dir' });
    const missing = await call('/api/projects/check', 'POST', { path: join(outside, 'nothing') });
    const plain = await call('/api/projects/check', 'POST', { path: outside });
    const fresh = await call('/api/projects/check', 'POST', { path: folder });

    expect(await relative.json()).toMatchObject({ state: 'invalid', reason: 'relative' });
    expect(await missing.json()).toEqual({ state: 'missing' });
    expect(await plain.json()).toMatchObject({ state: 'new', git: false });
    expect(await fresh.json()).toMatchObject({ state: 'new', git: true, root: folder });

    const created = await call('/api/projects', 'POST', { path: folder });
    const project = (await created.json()) as { id: string; created: boolean };
    expect(created.status).toBe(201);
    const opened = await server.app.request(`/p/${project.id}/api/project`, {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    expect(opened.status).toBe(200);
    const again = await call('/api/projects/check', 'POST', { path: folder });
    expect(await again.json()).toMatchObject({ state: 'has_project', id: project.id });
    rmSync(outside, { recursive: true, force: true, maxRetries: 10 });
    // Each look at a folder is a process of its own, and this makes six.
  }, 120_000);

  it('answers 503 registry_busy, with nothing deleted, when the registry stays busy', async () => {
    const locked = join(home, 'a-locked');
    const peer = join(home, 'hold.mjs');
    writeFileSync(
      peer,
      `import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
const db = new DatabaseSync(${JSON.stringify(join(home, 'registry.db'))}, { timeout: 10_000 });
db.exec('BEGIN IMMEDIATE'); writeFileSync(${JSON.stringify(locked)}, 'x');
const keep = setInterval(() => db.isTransaction, 1000); setTimeout(() => clearInterval(keep), 50_000);`,
    );
    const holder = spawn(process.execPath, ['--no-warnings', peer], { stdio: 'inherit' });
    try {
      await vi.waitFor(() => expect(existsSync(locked)).toBe(true), {
        timeout: 15_000,
        interval: 50,
      });

      const done = await call('/api/project/removal', 'POST', { mode: 'keep' });

      expect(done.status).toBe(503);
      const body = (await done.json()) as { error: { code: string; details?: { kind: string } } };
      expect(body.error.code).toBe('registry_busy');
      expect(body.error.details?.kind).toBe('registry_busy');
      expect(existsSync(join(home, 'data', id))).toBe(true);
    } finally {
      holder.kill();
      await ended(holder);
    }
  }, 60_000);
});
