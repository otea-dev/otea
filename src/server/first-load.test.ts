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
  'topics',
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

  beforeEach(() => {
    project = { ...memoryProject(), identity: { id: ID, name: 'alpha' } };
    server = createServer(openProjects(project), { token: TOKEN });
  });
  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('answers none of the desk boot reads with 401', async () => {
    const link = await call(`/auth?token=${TOKEN}&next=${encodeURIComponent(`/p/${ID}/`)}`);
    expect(link.status).toBe(302);
    const cookie = (link.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const page = await call(link.headers.get('location') ?? '', cookie);
    expect(page.status).toBe(200);

    const refused: string[] = [];
    for (const read of BOOT) {
      const response = await call(`/p/${ID}/api/${read}`, cookie);
      if (response.status === 401) refused.push(read);
    }
    expect(refused).toEqual([]);
  });
});
