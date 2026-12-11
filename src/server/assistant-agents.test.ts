import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pairDevice } from '../app/devices.ts';
import type { Project } from '../app/project.ts';
import { setProjectLanguage } from '../app/project-language.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// D-83cf99 (n7, u6): the assistant started a refiner and workers without asking, and no desk choice
// kept the project to one session. The project's setting «the assistant may start agents: yes /
// ask me / no» is the desk's; the assistant's text, which is what agents read, says it.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';

describe('the assistant may start agents', () => {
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
  const text = async (lang: 'en' | 'es') => {
    setProjectLanguage(project, lang);
    const body = (await (await call('/agent-prompt?role=assistant')).json()) as { prompt: string };
    return body.prompt;
  };
  const mode = async () =>
    ((await (await call('/project/settings')).json()) as { assistantAgents: string })
      .assistantAgents;

  beforeEach(() => {
    project = memoryProject();
    insertProjectIdentity(project.db, project.identity);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });
  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('is yes as it always was, and the text then tells Talk each time it starts one', async () => {
    expect(await mode()).toBe('yes');
    const said = await text('en');
    expect(said).toContain('Launch each as a background subagent');
    expect(said).toContain('say so in the Assistant view in one line');
    expect(await text('es')).toContain('dilo en Asistente en una línea');
  });

  it('is changed from the desk only, and an unknown answer is refused', async () => {
    const fromPhone = await call(
      '/project/assistant-agents',
      { method: 'POST', body: { mode: 'no' } },
      'phone',
    );
    expect(fromPhone.status).toBe(403);
    expect(await mode()).toBe('yes');

    const bad = await call('/project/assistant-agents', {
      method: 'POST',
      body: { mode: 'maybe' },
    });
    expect(bad.status).toBe(422);
    expect(await mode()).toBe('yes');
  });

  it('says ask: the assistant asks with one tap before it launches anything, in both languages', async () => {
    const set = await call('/project/assistant-agents', { method: 'POST', body: { mode: 'ask' } });
    expect(set.status).toBe(200);
    expect(await mode()).toBe('ask');

    const en = await text('en');
    expect(en).toContain('start none without my yes');
    expect(en).toContain('--option "Start it"');
    expect(en).not.toContain('Launch each as a background subagent with the output of');
    expect(en).not.toContain('without asking me. A worker that is still going');
    const es = await text('es');
    expect(es).toContain('no inicies ninguno sin mi sí');
    expect(es).toContain('--option "Iniciarlo"');
  });

  it('says no: the assistant never starts one and hands over the text of each session', async () => {
    await call('/project/assistant-agents', { method: 'POST', body: { mode: 'no' } });
    expect(await mode()).toBe('no');

    const en = await text('en');
    expect(en).toContain('you start no agent session yourself');
    expect(en).toContain('I do not let you start agent sessions');
    expect(en).not.toContain('If your harness cannot launch background subagents');
    expect(en).not.toContain('Launch each as a background subagent with the output of');
    const es = await text('es');
    expect(es).toContain('no inicies ninguna sesión de agente tú mismo');
    expect(es).toContain('No te dejo iniciar sesiones de agente');
  });
});
