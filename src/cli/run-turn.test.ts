import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from '../app/presence.ts';
import { setTurns, turnsPath } from '../app/turns.ts';
import { until } from './testing.ts';

// otea run as real processes: what passes through it, one holder of the card among many, and what is
// left when something is killed. Every command is a script of this test's own.

const WORKER = fileURLToPath(new URL('./turns-worker.ts', import.meta.url));

// Writes what it was given, what it read and how it runs, then ends with the code asked.
const ECHO = `
const { writeFileSync } = require('node:fs');
const [out, code, ...args] = process.argv.slice(2);
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  writeFileSync(out, JSON.stringify({ args, input, cwd: process.cwd(), turn: process.env.OTEA_TURN ?? null, priority: require('node:os').getPriority() }));
  process.stdout.write('said on stdout');
  process.exit(Number(code));
});
`;

// Says when it has the card and when it lets go.
const CARD = `
const { appendFileSync } = require('node:fs');
const out = process.argv[2];
appendFileSync(out, 'in ' + process.pid + '\\n');
setTimeout(() => appendFileSync(out, 'out ' + process.pid + '\\n'), 50);
`;

// Starts a child of its own, writes both ids and stays.
const STAYS = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
writeFileSync(process.argv[2], JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);
`;

let home: string;
let dir: string;
let started: ChildProcess[];
let noted: number[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'otea-run-home-'));
  dir = mkdtempSync(join(tmpdir(), 'otea run '));
  for (const [name, source] of Object.entries({ echo: ECHO, card: CARD, stays: STAYS })) {
    writeFileSync(join(dir, `${name}.cjs`), source);
  }
  started = [];
  noted = [];
});

afterEach(async () => {
  for (const child of started) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  // Only the ids the test's own scripts wrote.
  for (const pid of noted) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ended, which is what most tests want.
    }
  }
  await until(() => noted.every((pid) => !processAlive(pid)), 10_000);
  for (const folder of [home, dir]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  }
});

function environment(over: Record<string, string> = {}): NodeJS.ProcessEnv {
  const { OTEA_AGENT: _agent, OTEA_TURN: _turn, ...env } = process.env;
  return { ...env, OTEA_HOME: home, ...over };
}

type Ran = { code: number | null; stdout: string; stderr: string };

// `otea <args>` in a process of its own.
function otea(args: string[], options: { env?: Record<string, string>; input?: string } = {}) {
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', WORKER, ...args],
    { cwd: dir, env: environment(options.env), stdio: ['pipe', 'pipe', 'pipe'] },
  );
  started.push(child);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.stdin.end(options.input ?? '');
  const ended = new Promise<Ran>((resolve) => {
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
  return { child, ended, stderr: () => stderr };
}

const script = (name: string) => join(dir, `${name}.cjs`);
const node = process.execPath;

const rows = () => {
  const db = new DatabaseSync(turnsPath({ OTEA_HOME: home }), { readOnly: true });
  try {
    return db.prepare('SELECT * FROM requests ORDER BY id').all();
  } finally {
    db.close();
  }
};
const on = () => setTurns({ OTEA_HOME: home }, { enabled: true, mode: 'all' });

// The ids a STAYS script wrote, once it has.
async function idsIn(file: string): Promise<number[]> {
  let ids: number[] = [];
  await until(() => {
    try {
      ids = JSON.parse(readFileSync(file, 'utf8'));
      return true;
    } catch {
      return false;
    }
  }, 40_000);
  noted.push(...ids);
  return ids;
}

const ARGS = [
  'two words',
  '"quoted"',
  "o'clock",
  'a&b|c>d',
  '%PATH%',
  '^caret^',
  '!bang!',
  '',
  '--json',
  '-h',
  '--',
  '--branch',
];

async function passesThrough() {
  const out = join(dir, 'out put.json');
  const run = await otea(['run', '--', node, script('echo'), out, '7', ...ARGS], {
    input: 'typed in',
  }).ended;
  expect(run).toEqual({ code: 7, stdout: 'said on stdout', stderr: '' });
  return JSON.parse(readFileSync(out, 'utf8')) as {
    args: string[];
    input: string;
    turn: string | null;
    priority: number;
  };
}

describe('with the switch off', () => {
  it('only runs the command: arguments, input, output and exit code as they are, and makes no file', async () => {
    const seen = await passesThrough();
    expect(seen).toMatchObject({ args: ARGS, input: 'typed in', turn: null, priority: 0 });
    expect(existsSync(turnsPath({ OTEA_HOME: home }))).toBe(false);
  });

  it('runs a command whose turn would be more than this computer can give', async () => {
    const run = await otea(['run', '--cpu', '500', '--', node, '-e', '']).ended;
    expect(run.code).toBe(0);
  });
});

describe('with the switch on', () => {
  beforeEach(() => {
    on();
  });

  it('passes all through as well, inside a turn and below normal priority', async () => {
    const seen = await passesThrough();
    expect(seen).toMatchObject({ args: ARGS, input: 'typed in' });
    expect(seen.turn).toMatch(/^[0-9a-f]{24}$/);
    expect(seen.priority).toBeGreaterThan(0);
    expect(rows()).toMatchObject([{ state: 'ended', program: 'node', cpu: 4, ram: 4, gpu: 0 }]);
  });

  it('keeps the program and the label, and nothing of the arguments', async () => {
    await otea(['run', '--label', 'nightly', '--', node, '-e', '', '--token=hunter2-secret']).ended;
    expect(rows()).toMatchObject([{ program: 'node', label: 'nightly' }]);
    const files = ['', '-wal']
      .map((suffix) => `${turnsPath({ OTEA_HOME: home })}${suffix}`)
      .filter(existsSync);
    expect(files.map((file) => readFileSync(file).includes('hunter2'))).not.toContain(true);
  });

  it('gives the card to one of 20 at a time, and to all of them in the end', async () => {
    const log = join(dir, 'card.log');
    const asked = Array.from({ length: 20 }, () =>
      otea(['run', '--gpu', '--size', 'small', '--', node, script('card'), log]),
    );
    const ran = await Promise.all(asked.map(({ ended }) => ended));
    expect(ran.map(({ code }) => code)).toEqual(Array(20).fill(0));
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(40);
    // In, out, in, out: never two in at once, and each the one that went in.
    for (let at = 0; at < lines.length; at += 2) {
      expect(lines[at]).toMatch(/^in /);
      expect(lines[at + 1]).toBe(lines[at]?.replace('in', 'out'));
    }
    expect(rows().map(({ state }) => state)).toEqual(Array(20).fill('ended'));
  });

  it('gives the card of a killed holder to the next one', async () => {
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
    const ids = await idsIn(join(dir, 'ids'));
    const out = join(dir, 'next.log');
    const next = otea(['run', '--gpu', '--', node, script('card'), out]);
    await until(() => next.stderr().includes('waiting for a turn'), 40_000);
    expect(next.stderr()).toContain('another turn has the card');
    expect(existsSync(out)).toBe(false);
    // The holder and its command, both killed with no chance to say anything.
    holder.child.kill('SIGKILL');
    for (const pid of ids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Windows ended the command with the process that started it.
      }
    }
    expect((await next.ended).code).toBe(0);
    expect(rows().map(({ state }) => state)).toEqual(['ended', 'ended']);
  });

  // Elsewhere than Windows the command survives the process that started it: Windows ends it with it.
  it.runIf(process.platform !== 'win32')(
    'holds the room while the command of a killed holder still runs',
    async () => {
      const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
      const ids = await idsIn(join(dir, 'ids'));
      holder.child.kill('SIGKILL');
      const next = otea(['run', '--gpu', '--', node, '-e', '']);
      await until(() => next.stderr().includes('another turn has the card'), 40_000);
      process.kill(ids[0] as number, 'SIGKILL');
      expect((await next.ended).code).toBe(0);
    },
  );

  it('ends the command and all it started when it is stopped, and gives the turn back', async () => {
    const trigger = join(dir, 'stop');
    const running = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')], {
      env: { TURNS_TEST_STOP_WHEN: trigger },
    });
    const ids = await idsIn(join(dir, 'ids'));
    writeFileSync(trigger, '');
    expect((await running.ended).code).toBe(130);
    await until(() => ids.every((pid) => !processAlive(pid)), 20_000);
    expect(rows()).toMatchObject([{ state: 'ended' }]);
  });

  it('leaves the queue when it is stopped while it waits, running nothing', async () => {
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
    await idsIn(join(dir, 'ids'));
    const trigger = join(dir, 'stop');
    const out = join(dir, 'never.log');
    const next = otea(['run', '--gpu', '--', node, script('card'), out], {
      env: { TURNS_TEST_STOP_WHEN: trigger },
    });
    await until(() => next.stderr().includes('waiting for a turn'), 40_000);
    writeFileSync(trigger, '');
    expect((await next.ended).code).toBe(130);
    expect(existsSync(out)).toBe(false);
    expect(rows()).toHaveLength(1);
    holder.child.kill('SIGKILL');
  });

  it('ends the command and all it started when whoever called it is gone', async () => {
    const ids = join(dir, 'ids');
    const args = [WORKER, 'run', '--', node, script('stays'), ids];
    // A caller that starts otea apart from itself, as a shell does, so that killing it does not take
    // otea with it.
    const caller = spawn(
      node,
      [
        '-e',
        `require('node:child_process').spawn(process.execPath, ${JSON.stringify(args)}, { detached: true, stdio: 'ignore', windowsHide: true }).unref(); setInterval(() => {}, 1000);`,
      ],
      { cwd: dir, env: environment({ OTEA_OWNER_CHECK_MS: '200' }), stdio: 'ignore' },
    );
    started.push(caller);
    const running = await idsIn(ids);
    noted.push(Number(rows()[0]?.pid));
    caller.kill('SIGKILL');
    await until(() => running.every((pid) => !processAlive(pid)), 30_000);
    await until(() => rows()[0]?.state === 'ended', 20_000);
  });

  it('starts at once inside a turn, and refuses to ask there for a card the outer one has not', async () => {
    // The inner run of the same worker, from inside the outer one's command.
    const inner = (extra: string[]) =>
      `const { status, stderr } = require('node:child_process').spawnSync(process.execPath, ${JSON.stringify([WORKER, 'run', ...extra, '--', node, '-e', ''])}, { encoding: 'utf8' }); process.stderr.write(stderr); process.exit(status);`;
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
    await idsIn(join(dir, 'ids'));
    // Everything the holder left: 3 of 8 cores. An inner one asking for more than that starts at once.
    const outer = await otea(['run', '--cpu', '3', '--', node, '-e', inner(['--cpu', '6'])]).ended;
    expect(outer).toMatchObject({ code: 0, stderr: '' });
    holder.child.kill('SIGKILL');
    const refused = await otea(['run', '--', node, '-e', inner(['--gpu'])]).ended;
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('inside a turn without the card');
  });

  it('refuses at once what this computer can never give, with the numbers', async () => {
    const out = join(dir, 'never.log');
    const run = await otea(['run', '--cpu', '30', '--', node, script('card'), out]).ended;
    expect(run.code).toBe(2);
    expect(run.stderr).toContain('7 cores at most (it has 8), and 30 were asked for');
    expect(existsSync(out)).toBe(false);
  });

  it('waits while the turns file is busy, and never runs without a turn', async () => {
    const db = new DatabaseSync(turnsPath({ OTEA_HOME: home }));
    db.exec('BEGIN IMMEDIATE');
    const out = join(dir, 'late.log');
    const run = otea(['run', '--', node, script('card'), out]);
    try {
      await until(() => run.stderr().includes('the turns file is busy'), 40_000);
      expect(existsSync(out)).toBe(false);
    } finally {
      db.exec('ROLLBACK');
      db.close();
    }
    expect((await run.ended).code).toBe(0);
    expect(existsSync(out)).toBe(true);
  });

  it('fails saying why when the turns file cannot be read, and runs nothing', async () => {
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${turnsPath({ OTEA_HOME: home })}${suffix}`, { force: true });
    }
    writeFileSync(turnsPath({ OTEA_HOME: home }), 'no database at all, and long enough'.repeat(20));
    const out = join(dir, 'never.log');
    const run = await otea(['run', '--', node, script('card'), out]).ended;
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain('did not run the command');
    expect(existsSync(out)).toBe(false);
  });

  it.runIf(process.platform === 'win32')(
    'runs npm and a batch file in a folder with spaces',
    async () => {
      mkdirSync(join(dir, 'my tools'));
      // %1 keeps the quotes it was given, so the batch file itself reads nothing again.
      writeFileSync(
        join(dir, 'my tools', 'say it.cmd'),
        '@echo off\r\necho %1 %2\r\nexit /b 5\r\n',
      );
      const batch = await otea(['run', '--', '.\\my tools\\say it', 'a b', 'x&y^z']).ended;
      expect(batch).toMatchObject({ code: 5, stdout: '"a b" "x&y^z"\r\n' });
      const npm = await otea(['run', '--', 'npm', '--version']).ended;
      expect(npm.code).toBe(0);
      expect(npm.stdout).toMatch(/^\d+\.\d+\.\d+/);
    },
  );
});
