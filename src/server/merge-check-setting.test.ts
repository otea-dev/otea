import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pairDevice } from '../app/devices.ts';
import { mergeCheckSetting } from '../app/merge-check.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf } from '../app/testing.ts';
import { insertProjectIdentity, selectCheckChanges } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// The command Otea runs on a merge of main into approved work (app/merge-check.ts) is the person's
// to set, on the desk: a command an agent or a phone could set would let anything carry over.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';

describe('the check run on a merge of main', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  const call = (
    path: string,
    init: { method?: string; body?: unknown } = {},
    from: 'desk' | 'phone' = 'desk',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: init.method ?? 'GET',
          headers: {
            host,
            origin: `http://${host}`,
            cookie: from === 'desk' ? SESSION_COOKIE : phoneCookie,
            'content-type': 'application/json',
          },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };
  const shown = async () =>
    ((await (await call('/project/settings')).json()) as { mergeCheck: unknown }).mergeCheck;

  let root: string;

  beforeEach(() => {
    // A project whose own files say how it checks itself: the desk offers that, and sets nothing.
    root = mkdtempSync(join(tmpdir(), 'otea-check-root-'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { check: 'vitest run' } }));
    writeFileSync(join(root, 'package-lock.json'), '{}');
    project = projectOf(root, memoryContext());
    insertProjectIdentity(project.db, project.identity);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });
  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  const SUGGESTED = 'npm ci && npm run check';

  it('has none until the desk sets one, with the default time limit', async () => {
    // It offers what the project's files suggest, and sets nothing by itself.
    expect(await shown()).toEqual({ command: null, timeoutSeconds: 600, suggested: SUGGESTED });
    expect(mergeCheckSetting(project.db)).toBeUndefined();
    expect(selectCheckChanges(project.db)).toEqual([]);

    const set = await call('/project/check', {
      method: 'POST',
      body: { command: 'npm ci && npm test', timeoutSeconds: 90 },
    });

    expect(set.status).toBe(200);
    expect(await shown()).toEqual({
      command: 'npm ci && npm test',
      timeoutSeconds: 90,
      suggested: null,
    });
    expect(mergeCheckSetting(project.db)).toEqual({
      command: 'npm ci && npm test',
      timeoutMs: 90_000,
    });
    // The change is the person's, kept signed by them.
    expect(selectCheckChanges(project.db)).toMatchObject([
      { actor: { kind: 'human' }, command: 'npm ci && npm test', timeoutMs: 90_000 },
    ]);
  });

  it('is removed with a null command, and refuses a phone and a bad body', async () => {
    await call('/project/check', { method: 'POST', body: { command: 'npm test' } });

    const fromPhone = await call(
      '/project/check',
      { method: 'POST', body: { command: 'true' } },
      'phone',
    );
    expect(fromPhone.status).toBe(403);
    expect((await shown()) as { command: string }).toMatchObject({ command: 'npm test' });
    const bad = await call('/project/check', { method: 'POST', body: { command: 7 } });
    expect(bad.status).toBe(400);

    await call('/project/check', { method: 'POST', body: { command: null } });
    expect(await shown()).toEqual({ command: null, timeoutSeconds: 600, suggested: SUGGESTED });
  });
});
