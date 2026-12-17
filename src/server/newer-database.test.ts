import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryMachine } from '../app/machine.ts';
import { databasePath, initProject } from '../app/project.ts';
import { tempGitRepo } from '../cli/testing.ts';
import { MIGRATIONS } from '../store/migrations.ts';
import { machineProjects } from './hub.ts';
import { createServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// An update that migrates the database leaves the terminal's older `otea`, and the app before it,
// unable to open the project. The CLI says so in a sentence with the way out (two-installs.test.ts);
// the desk's server answered «Unexpected error», which names nothing a person can do.
describe('a project a newer Otea migrated, opened by this one', () => {
  let home: string;
  const repo = tempGitRepo();
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-newer-home-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  it('answers with a code and a plain sentence, not «Unexpected error»', async () => {
    const env = { OTEA_HOME: home };
    const project = initProject(repo.dir, {}, env);
    const id = project.identity.id;
    project.db.close();
    const db = new DatabaseSync(databasePath(project.dataDir));
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 3}`);
    db.close();

    const machine = memoryMachine();
    const server = createServer(machineProjects(env, machine), { token: TOKEN, machine });
    try {
      const response = await server.app.request(`/p/${id}/api/items`, {
        headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
      });
      const body = (await response.json()) as { error: { code: string; message: string } };
      expect(response.status).toBe(409);
      expect(body.error.code).toBe('newer_database');
      expect(body.error.message).toMatch(/newer Otea/);
      expect(body.error.message).not.toMatch(/Unexpected/);
      expect(body.error.message).toContain('npm i -g @otea/cli');

      // A page, in the person's language, with the way out; and the home says the same, never
      // «no project yet».
      for (const path of [`/p/${id}/`, '/']) {
        const page = await server.app.request(path, {
          headers: {
            host: LOCAL_HOST,
            cookie: SESSION_COOKIE,
            accept: 'text/html',
            'accept-language': 'es',
          },
        });
        const html = await page.text();
        expect(page.status, path).toBe(409);
        expect(html).toContain('<html lang="es">');
        expect(html).toContain('más nueva de Otea');
        expect(html).toContain('npm i -g @otea/cli');
        expect(html).not.toMatch(/todavía no tiene ningún proyecto/);
      }
    } finally {
      server.close();
      machine.close();
      repo.remove();
    }
  });
});
