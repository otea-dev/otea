import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { postPersonMessage } from '../app/conversation.ts';
import { openMachine } from '../app/machine.ts';
import { initProject, openProject, type Project } from '../app/project.ts';
import { addAssistantRule, proposeRule } from '../app/rules.ts';
import { tempGitRepo } from '../cli/testing.ts';
import { openProjects } from './hub.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// An open page is told of a rule that changed with no reload: the list of all projects reaches the
// pages of every project, also when another process wrote it, and the assistant's own rule reaches
// its project's page.
describe('what an open desk is told about the rules', () => {
  let home: string;
  let env: { OTEA_HOME: string };
  let repos: { dir: string; remove: () => void }[];
  let projects: Project[];
  let server: OteaServer;
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-rules-stream-'));
    env = { OTEA_HOME: home };
    repos = [tempGitRepo(), tempGitRepo()];
    projects = repos.map(({ dir }) => initProject(dir, {}, env));
    const [alpha, beta] = projects as [Project, Project];
    server = createServer(openProjects(alpha, beta), {
      token: TOKEN,
      env,
      machine: openMachine(env),
      pollIntervalMs: 50,
      livenessEveryMs: 100,
    });
  });

  afterEach(async () => {
    for (const reader of readers.splice(0)) await reader.cancel().catch(() => undefined);
    server.close();
    server.machine.close();
    for (const project of projects) project.db.close();
    for (const repo of repos) repo.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  const request = (project: Project, path: string, method = 'GET', body?: unknown) =>
    Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}/api${path}`,
        {
          method,
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            cookie: SESSION_COOKIE,
            'content-type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );

  // The live stream of a project's page: how many changes it has been told of.
  async function listen(project: Project) {
    const response = await request(project, '/stream');
    const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    readers.push(reader);
    let received = '';
    const decoder = new TextDecoder();
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        received += decoder.decode(value, { stream: true });
      }
    })().catch(() => undefined);
    const changes = () => received.split('event: change').length - 1;
    await expect.poll(() => received).toContain('event: ready');
    // What opening it set off has passed.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const before = changes();
    return () => changes() - before;
  }

  const told = (count: () => number) => expect.poll(count, { timeout: 8000 }).toBeGreaterThan(0);

  it('tells every project’s page of a change to the list of all projects made here', async () => {
    const [alpha, beta] = projects as [Project, Project];
    const other = await listen(beta);

    expect((await request(alpha, '/rules', 'POST', { list: 'general', text: 'x' })).status).toBe(
      201,
    );

    await told(other);
  });

  it('tells every project’s page of a change another process made to it', async () => {
    const [, beta] = projects as [Project, Project];
    const page = await listen(beta);
    const machineModule = new URL('../app/machine.ts', import.meta.url).href;
    const rulesModule = new URL('../app/rules.ts', import.meta.url).href;

    // Another desk server: it shares nothing with this one but the computer's file.
    await promisify(execFile)(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--input-type=module',
        '-e',
        `const { openMachine } = await import(${JSON.stringify(machineModule)});
         const { addRule } = await import(${JSON.stringify(rulesModule)});
         const machine = openMachine();
         addRule({ identity: { id: 'x' } }, machine, { list: 'general', text: 'Desde otro' });
         machine.close();`,
      ],
      {
        env: { ...process.env, OTEA_HOME: home },
        cwd: fileURLToPath(new URL('.', import.meta.url)),
      },
    );

    await told(page);
  }, 60_000);

  it('tells the project’s open page when the assistant adds a rule or proposes one', async () => {
    const [alpha] = projects as [Project, Project];
    const page = await listen(alpha);
    // The assistant's command runs in a process of its own: a connection of its own.
    const own = openProject(alpha.root, env);
    const machine = openMachine(env);
    declareAssistant(own.db, 'sol');
    const said = postPersonMessage(own, { text: 'Siempre en español' }).message.id;
    await new Promise((resolve) => setTimeout(resolve, 600));
    let seen = page();

    addAssistantRule(own, machine, { agent: 'sol', text: 'En español', from: [String(said)] });
    await expect.poll(page, { timeout: 8000 }).toBeGreaterThan(seen);
    await new Promise((resolve) => setTimeout(resolve, 600));
    seen = page();
    proposeRule(own, machine, { agent: 'sol', text: 'Corto', from: [String(said)] });
    await expect.poll(page, { timeout: 8000 }).toBeGreaterThan(seen);

    machine.close();
    own.db.close();
  });

  it('tells every page of a tap that saves a rule for all projects', async () => {
    const [alpha, beta] = projects as [Project, Project];
    declareAssistant(alpha.db, 'sol');
    const machine = openMachine(env);
    const said = postPersonMessage(alpha, { text: 'Siempre en español' }).message.id;
    const card = proposeRule(alpha, machine, {
      agent: 'sol',
      text: 'En español',
      from: [`${said}`],
    });
    machine.close();
    const other = await listen(beta);

    const tap = await request(alpha, `/conversation/messages/${card.message.id}/answer`, 'POST', {
      option: 2,
    });

    expect(tap.status).toBeLessThan(300);
    await told(other);
  });
});
