import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantName, declareAssistant } from '../app/assistant.ts';
import { pairDevice } from '../app/devices.ts';
import { seeAgent } from '../app/presence.ts';
import type { Project } from '../app/project.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// D-54862d (rc11, u8): the assistant's name stayed with a session that never listened, and the
// desk had no way to free it. Freeing the post is the person's act, on the desk.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';

describe('freeing the assistant post', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  const call = (from: 'desk' | 'phone', method: string, path: string) => {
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
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };
  const assistant = async () =>
    ((await (await call('desk', 'GET', '/assistant')).json()) as { assistant: unknown }).assistant;

  beforeEach(() => {
    project = memoryProject();
    insertProjectIdentity(project.db, project.identity);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
    // Its last sign is a quarter of an hour old: past the minutes in which a session that is out of
    // its wait counts as working (ASSISTANT_ACTING_MS, D-2aeeed), within the half hour it holds the
    // post. This is the one that holds the name and does not listen.
    const quiet = () => new Date(Date.now() - 15 * 60_000).toISOString();
    declareAssistant(project.db, 'sol', quiet);
    seeAgent(project.db, { agent: 'sol', channel: 'cli', call: true }, quiet);
  });
  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('says who holds the post and that it is not listening', async () => {
    expect(await assistant()).toMatchObject({ name: 'sol', state: 'connected', heardAt: null });
  });

  it('is freed from the desk, and the project has no assistant after', async () => {
    const freed = await call('desk', 'POST', '/assistant/free');

    expect(freed.status).toBe(200);
    expect(await freed.json()).toEqual({ freed: 'sol' });
    expect(assistantName(project.db)).toBeUndefined();
    expect(await assistant()).toBeNull();
  });

  it('is refused from a phone, and when there is no assistant to free', async () => {
    const fromPhone = await call('phone', 'POST', '/assistant/free');
    expect(fromPhone.status).toBe(403);
    expect(assistantName(project.db)).toBe('sol');

    await call('desk', 'POST', '/assistant/free');
    expect((await call('desk', 'POST', '/assistant/free')).status).toBe(404);
  });
});
