import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../app/project.ts';
import { openProjects } from './hub.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, TOKEN } from './testing.ts';

// The desk's first load after the sign-in link: the browser follows `/auth` (which sets the cookie on
// its redirect), loads the project's page, and the page asks for its state at once. None of those
// reads may answer 401 for a browser that came in through the link.

const ID = 'alpha-aaaaaa';
// What the desk reads when it boots (the persona runs' failed first load, verify-rc19).
const BOOT = [
  'notify',
  'boards',
  'items',
  'collections',
  'language',
  'presets',
  'projects',
  'project',
  'agents',
  'pending',
  'assistant',
  'events?latest=200',
  'version',
];

describe('the first load after the sign-in link', () => {
  let project: Project;
  let server: OteaServer;
  const call = (path: string, cookie?: string) =>
    Promise.resolve(
      server.app.request(
        path,
        { headers: { host: LOCAL_HOST, ...(cookie ? { cookie } : {}) } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );

  let dir: string;

  beforeEach(() => {
    // A built UI of its own: the page is served only when `index.html` exists, and CI runs the
    // tests before `build:ui` (a 503 «not built» there, a 200 on a machine that has built it).
    dir = mkdtempSync(join(tmpdir(), 'otea-first-load-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Otea</title>');
    project = { ...memoryProject(), identity: { id: ID, name: 'alpha' } };
    server = createServer(openProjects(project), { token: TOKEN, uiDir: dir });
  });
  afterEach(() => {
    server.close();
    project.db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  // What a browser would send back for a path on this (plain http) origin: a cookie is kept only
  // when its Path covers the path, it is not expired and it is not Secure.
  const cookieFor = (setCookies: string[], path: string) =>
    setCookies
      .map((line) => {
        const [pair = '', ...attrs] = line.split(';').map((part) => part.trim());
        const attr = (name: string) =>
          attrs.find((a) => a.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1);
        const cookiePath = attr('path') ?? '/';
        const maxAge = attr('max-age');
        const covers = path === cookiePath || path.startsWith(cookiePath.replace(/\/?$/, '/'));
        const expired = maxAge !== undefined && Number(maxAge) <= 0;
        const secure = attrs.some((a) => a.toLowerCase() === 'secure');
        return covers && !expired && !secure ? pair : '';
      })
      .filter(Boolean)
      .join('; ');

  it('answers every desk boot read with 200, sent only the cookie a browser would send back', async () => {
    const link = await call(`/auth?token=${TOKEN}&next=${encodeURIComponent(`/p/${ID}/`)}`);
    expect(link.status).toBe(302);
    const setCookies = link.headers.getSetCookie();
    const location = link.headers.get('location') ?? '';
    const page = await call(location, cookieFor(setCookies, location.split('?')[0] ?? ''));
    expect(`${location} ${page.status}`).toBe(`${location} 200`);

    const notOk: string[] = [];
    for (const read of BOOT) {
      const path = `/p/${ID}/api/${read}`;
      const response = await call(path, cookieFor(setCookies, path.split('?')[0] ?? ''));
      if (response.status !== 200) notOk.push(`${read} ${response.status}`);
    }
    expect(notOk).toEqual([]);
  });
});
