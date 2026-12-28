import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ComputerView } from '../app/computer-view.ts';
import { pairDevice } from '../app/devices.ts';
import { createMeter, type MeterSystem, readMeter } from '../app/meter.ts';
import { initProject, type Project } from '../app/project.ts';
import {
  lookTurn,
  newTicket,
  noteChild,
  setTurns,
  type TurnRequest,
  type TurnsSystem,
  turnsPath,
  turnsSettings,
} from '../app/turns.ts';
import { tempGitRepo, until } from '../cli/testing.ts';
import type { GuideView } from '../core/guide.ts';
import { markListening, saveHarness } from '../store/queries.ts';
import { insertSample, openTurns } from '../store/turns.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

// The computer's routes: what the desk and a paired phone read and may change, and what nobody else
// can. The processes and the clock are passed in; no test starts one.

const DESK = '192.168.1.24';
const LAN_HOST = `${DESK}:4400`;
const PHONE = '192.168.1.50';

type From = 'desk' | 'phone' | 'nobody';

// A computer for the sampler where one process runs: an agent's harness, started at `born`.
const computerRunning = (born: number): MeterSystem => ({
  now: Date.now,
  computer: { cores: 16, ramGb: 32 },
  cpuTimes: () => {
    const passed = Date.now() - born;
    return { total: 16 * passed, idle: 8 * passed };
  },
  freeGb: async () => 24,
  collector: () => ({
    read: async () => ({
      processes: {
        at: Date.now(),
        list: [
          {
            pid: 100,
            parent: 1,
            name: 'node',
            started: born,
            ramGb: 4,
            cpuMs: 4 * (Date.now() - born),
          },
        ],
      },
    }),
    close: () => {},
  }),
  lock: {
    pid: 77,
    now: Date.now,
    alive: () => true,
    startOf: async () => born,
    staleMs: 60_000,
  },
});

let home: string;
let env: { OTEA_HOME: string };
let project: Project;
let server: OteaServer;
let phoneCookie: string;
let repo: { dir: string; remove: () => void };
let now: number;
let running: Map<number, number>;
const opened: Array<{ close(): void }> = [];

function processNamed(pid: number): TurnsSystem {
  running.set(pid, now);
  const started = now;
  return {
    now: () => now,
    alive: (other) => running.has(other),
    startOf: async (other) => running.get(other),
    self: async () => ({ pid, start: started }),
    computer: () => ({ cores: 16, ramGb: 64 }),
    load: async () => ({ cpuBusy: 0, ramFreeGb: 48 }),
    committable: async () => undefined,
  };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'otea-computer-home-'));
  env = { OTEA_HOME: home };
  now = Date.now();
  running = new Map();
  repo = tempGitRepo();
  project = initProject(repo.dir, {}, env);
  server = createServer(project, {
    token: TOKEN,
    lan: { addresses: [DESK] },
    env,
    turns: processNamed(9),
  });
  phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
});

afterEach(() => {
  server.close();
  project.db.close();
  for (const db of opened.splice(0)) db.close();
  repo.remove();
  rmSync(home, { recursive: true, force: true, maxRetries: 10 });
});

function request(path: string, from: From, body?: unknown, origin?: string) {
  const host = from === 'phone' ? LAN_HOST : LOCAL_HOST;
  const headers: Record<string, string> = { host };
  if (from === 'desk') headers.cookie = SESSION_COOKIE;
  if (from === 'phone') headers.cookie = phoneCookie;
  if (body !== undefined) {
    headers.origin = origin ?? `http://${host}`;
    headers['content-type'] = 'application/json';
  }
  return Promise.resolve(
    server.app.request(
      `/p/${project.identity.id}${path}`,
      body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) },
      { incoming: { socket: { remoteAddress: from === 'phone' ? PHONE : '127.0.0.1' } } },
    ),
  );
}

const read = async (from: From = 'desk') => {
  const response = await request('/api/computer', from);
  expect(response.status).toBe(200);
  return (await response.json()) as ComputerView;
};
const on = async () => {
  const view = await read();
  expect(view.state).toBe('on');
  return view as Extract<ComputerView, { state: 'on' }>;
};
const refusal = async (response: Response) =>
  [response.status, ((await response.json()) as { error: { code: string } }).error.code] as const;

const turnOn = async () => {
  expect((await request('/api/computer/switch', 'desk', { on: true })).status).toBe(200);
};

async function ask(pid: number, over: Partial<TurnRequest> = {}) {
  const system = processNamed(pid);
  const ticket = await newTicket(
    { project: null, label: null, program: 'node', cpu: 1, ram: 1, gpu: false, ...over },
    system,
  );
  const db = openTurns(turnsPath(env));
  opened.push(db);
  await lookTurn(db, ticket, system);
  return { db, ticket };
}

describe('the guide', () => {
  const seenTurns = async () => {
    const view = (await (await request('/api/guide', 'desk')).json()) as GuideView;
    return view.seen.find(({ id }) => id === 'turns')?.how;
  };

  // Who has used the switch needs no telling that it exists, off again included.
  it('takes the switch as known once the person has used it', async () => {
    expect(await seenTurns()).toBeUndefined();
    await turnOn();
    expect((await request('/api/computer/switch', 'desk', { on: false })).status).toBe(200);
    expect(await seenTurns()).toBe('known');
  });
});

describe('with turns off', () => {
  it('says only that they are off, to the desk and a paired phone, and makes no file', async () => {
    expect(await read('desk')).toEqual({ state: 'off' });
    expect(await read('phone')).toEqual({ state: 'off' });
    expect(existsSync(turnsPath(env))).toBe(false);
  });

  it('takes no mode, so that nothing is made of a switch nobody turned on', async () => {
    const response = await request('/api/computer/mode', 'desk', { mode: 'all' });
    expect(await refusal(response)).toEqual([409, 'turns_off']);
    expect(existsSync(turnsPath(env))).toBe(false);
  });
});

describe('who may do what', () => {
  it('answers nobody without the sign-in, to read or to write', async () => {
    await turnOn();
    expect((await request('/api/computer', 'nobody')).status).toBe(401);
    for (const [path, body] of [
      ['/api/computer/switch', { on: false }],
      ['/api/computer/mode', { mode: 'all' }],
      ['/api/computer/turns/1/free', {}],
    ] as const) {
      expect((await request(path, 'nobody', body)).status).toBe(401);
    }
    expect(turnsSettings(env)).toEqual({ enabled: true, mode: 'present' });
  });

  it('keeps the switch for the signed-in desk, never a paired phone', async () => {
    const response = await request('/api/computer/switch', 'phone', { on: true });
    expect(await refusal(response)).toEqual([403, 'forbidden']);
    expect(existsSync(turnsPath(env))).toBe(false);
  });

  it('lets a paired phone change the mode', async () => {
    await turnOn();
    expect((await request('/api/computer/mode', 'phone', { mode: 'all' })).status).toBe(200);
    expect(turnsSettings(env)).toEqual({ enabled: true, mode: 'all' });
    expect(await on()).toMatchObject({ mode: 'all' });
  });

  it('takes a write only from its own page', async () => {
    await turnOn();
    const foreign = 'http://example.com';
    for (const [path, body] of [
      ['/api/computer/switch', { on: false }],
      ['/api/computer/mode', { mode: 'all' }],
      ['/api/computer/turns/1/free', {}],
    ] as const) {
      expect((await request(path, 'desk', body, foreign)).status).toBe(403);
    }
    expect(turnsSettings(env)).toEqual({ enabled: true, mode: 'present' });
  });

  it('refuses a body it does not know', async () => {
    await turnOn();
    expect((await request('/api/computer/switch', 'desk', { on: 'yes' })).status).toBe(400);
    expect((await request('/api/computer/mode', 'desk', { mode: 'mine' })).status).toBe(400);
    expect((await request('/api/computer/turns/x/free', 'desk', {})).status).toBe(400);
  });
});

describe('what it says', () => {
  it('says who works and who waits by project name and label, and nothing else of a command', async () => {
    await turnOn();
    await ask(1, { gpu: true, label: 'train the model', project: project.identity.id });
    await ask(2, { gpu: true, program: 'vitest' });
    const view = await on();
    expect(view).toMatchObject({
      mode: 'present',
      cores: 16,
      ramGb: 64,
      agentsMost: { cpu: 75, ram: 75 },
      kept: { cpu: 25, ram: 25 },
      working: [{ project: project.identity.name, label: 'train the model', gpu: true }],
      waiting: [{ project: null, label: 'vitest', why: 'card' }],
    });
    expect(JSON.stringify(view)).not.toMatch(/pid|token|program/i);
  });

  // A project kept in its folder is in no list here: the turn is another project's, not none's.
  it('tells a turn of a project it does not serve from one outside a project', async () => {
    await turnOn();
    await ask(1, { gpu: true, label: 'render', project: 'revista-9f2a11' });
    await ask(2, { gpu: true, label: 'vitest' });
    const view = await on();
    expect(view.working).toMatchObject([{ project: null, elsewhere: true }]);
    expect(view.waiting).toMatchObject([{ project: null }]);
    expect(view.waiting[0]).not.toHaveProperty('elsewhere');
    expect(JSON.stringify(view)).not.toContain('revista-9f2a11');
  });

  // The one that waits looks again within seconds; the page may be read before it does.
  it('says no number of a mode that no longer stands', async () => {
    await turnOn();
    await ask(2, { cpu: 14 });
    await ask(3, { cpu: 16 });
    const changed = await request('/api/computer/mode', 'desk', { mode: 'all' });
    const view = (await changed.json()) as Extract<ComputerView, { state: 'on' }>;
    const [fits, over] = view.waiting;
    // 14 of 16 cores are within what this mode gives: nothing is said until it looks.
    expect(fits).toMatchObject({ why: null });
    expect(fits?.needs ?? fits?.has ?? fits?.unit).toBeUndefined();
    expect(over).toMatchObject({ why: 'mode', unit: 'cpu', needs: 16, has: 15 });
  });

  it('counts what an agent’s session of a served project takes as the agents’', async () => {
    const born = Date.now();
    markListening(project.db, 'ana', new Date().toISOString());
    saveHarness(project.db, 'ana', 100, true, born);
    setTurns(env, { enabled: true });
    const measuring = createServer(project, {
      token: TOKEN,
      env,
      turns: processNamed(9),
      meter: (projects) =>
        createMeter({ env, projects, system: computerRunning(born), everyMs: 50 }),
    });
    try {
      await until(() => (readMeter(env).last?.ram?.agents ?? 0) > 0, 20_000);
    } finally {
      measuring.close();
    }
  });

  it('gives one reading for now and the last ten minutes, with a gap where nobody measured', async () => {
    await turnOn();
    const db = openTurns(turnsPath(env));
    opened.push(db);
    const sample = (at: number, cpu: number) => ({
      at,
      cpu,
      cpu_agents: cpu - 10,
      ram: 40,
      ram_agents: 30,
      gpu: null,
      gpu_agents: null,
    });
    insertSample(db, sample(now - 120_000, 50), 600_000);
    insertSample(db, sample(now - 1000, 60), 600_000);
    const view = await on();
    expect(view.now).toMatchObject({
      cpu: { total: 60, agents: 50, you: 10 },
      ram: { total: 40, agents: 30, you: 10 },
      gpu: null,
    });
    const gaps = view.series.filter((each) => each.cpu === null && each.ram === null);
    expect(gaps.length).toBeGreaterThan(0);
  });

  it('says there is no reading where the last one is old', async () => {
    await turnOn();
    const db = openTurns(turnsPath(env));
    opened.push(db);
    const old = { at: now - 120_000, cpu: 50, cpu_agents: 40, ram: 40, ram_agents: 30 };
    insertSample(db, { ...old, gpu: null, gpu_agents: null }, 600_000);
    expect((await on()).now).toBeNull();
  });

  it('frees a turn whose asker is gone, from a paired phone too, and never one that is there', async () => {
    await turnOn();
    const holder = await ask(1, { label: 'export' });
    running.set(100, now);
    noteChild(holder.db, holder.ticket, 100, now);
    const [turn] = (await on()).working;
    const free = `/api/computer/turns/${turn?.id}/free`;
    expect(await refusal(await request(free, 'phone', {}))).toEqual([409, 'turn_held']);
    running.delete(1);
    now += 30_000;
    expect((await on()).working).toMatchObject([{ label: 'export', left: true }]);
    expect((await request(free, 'phone', {})).status).toBe(200);
    expect((await on()).working).toEqual([]);
  });

  it('says it cannot read a damaged file, and breaks nothing else', async () => {
    writeFileSync(turnsPath(env), 'not a database, not at all, and long enough to be refused');
    expect(await read()).toEqual({ state: 'unreadable' });
    expect((await request('/api/project', 'desk')).status).toBe(200);
    const response = await request('/api/computer/switch', 'desk', { on: true });
    expect(await refusal(response)).toEqual([409, 'turns_unreadable']);
  });
});
