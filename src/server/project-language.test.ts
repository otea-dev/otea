import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pairDevice } from '../app/devices.ts';
import { projectLanguage, setProjectLanguage } from '../app/project-language.ts';
import type { Project } from '../app/project.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// Round rc13 (D-cd793f): the person switched the desk to English and the assistant kept answering in
// Spanish: the assistant speaks the project's language, which the desk's switch never touched and the
// desk never said. The desk reads it and may change it, as `otea projects lang` does.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';

describe("the project's language, from the desk", () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  const call = (from: 'desk' | 'phone', method: string, path: string, body?: unknown) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method,
          headers: {
            host,
            origin: `http://${host}`,
            cookie: from === 'desk' ? SESSION_COOKIE : phoneCookie,
            'content-type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };

  beforeEach(() => {
    project = memoryProject();
    insertProjectIdentity(project.db, project.identity);
    setProjectLanguage(project, 'es');
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });
  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('says which language the project and its assistant speak', async () => {
    const response = await call('desk', 'GET', '/project-language');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lang: 'es' });
  });

  it('changes it when the person says so, the same one the CLI reads', async () => {
    const response = await call('desk', 'POST', '/project-language', { lang: 'en' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lang: 'en' });
    expect(projectLanguage(project)).toBe('en');
  });

  it('refuses a language it does not have, and a phone, which never reconfigures the project', async () => {
    expect((await call('desk', 'POST', '/project-language', { lang: 'fr' })).status).toBe(400);
    expect((await call('phone', 'POST', '/project-language', { lang: 'en' })).status).toBe(403);
    expect(projectLanguage(project)).toBe('es');
  });
});
