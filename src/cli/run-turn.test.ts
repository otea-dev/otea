import { type ChildProcess, spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { getPriority, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { setTurns, turnsPath } from '../app/turns.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { cliAt, until } from './testing.ts';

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

// Starts a child of its own, writes both ids and stays. On Windows the child is detached, so that
// the system does not end it with its parent: only ending the tree does.
const STAYS = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', detached: process.platform === 'win32', windowsHide: true });
writeFileSync(process.argv[2], JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);
`;

// Says which of the ids it was given run as it starts.
const PROBE = `
const { writeFileSync } = require('node:fs');
const [out, ...ids] = process.argv.slice(2);
const alive = (id) => { try { process.kill(Number(id), 0); return true; } catch { return false; } };
writeFileSync(out, JSON.stringify(ids.map(alive)));
`;

// Hears Ctrl+C and ends a little later, with the code asked.
const ANSWERS = `
const { writeFileSync } = require('node:fs');
process.on('SIGINT', () => {});
writeFileSync(process.argv[2], 'ready');
setTimeout(() => process.exit(Number(process.argv[3])), 1500);
`;

// Says what it was left of the variables about running as Node.
const VARIABLES = `
require('node:fs').writeFileSync(process.argv[2], JSON.stringify([process.env.ELECTRON_RUN_AS_NODE ?? null, process.env.OTEA_AS_NODE ?? null]));
`;

let home: string;
let dir: string;
let started: ChildProcess[];
let noted: number[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'otea-run-home-'));
  dir = mkdtempSync(join(tmpdir(), 'otea run '));
  const scripts = {
    echo: ECHO,
    card: CARD,
    stays: STAYS,
    probe: PROBE,
    answers: ANSWERS,
    variables: VARIABLES,
  };
  for (const [name, source] of Object.entries(scripts)) {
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
  // It waits for a writer to finish, as Otea's own reads do.
  const db = new DatabaseSync(turnsPath({ OTEA_HOME: home }), { readOnly: true, timeout: 5000 });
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

// Puts programs that do nothing under the names of the system's own first on the PATH, where a bare
// name would find them.
function planted(): Record<string, string> {
  if (process.platform === 'win32') {
    const other = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');
    copyFileSync(other, join(dir, 'taskkill.exe'));
  } else {
    writeFileSync(join(dir, 'ps'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(dir, 'ps'), 0o755);
  }
  const path = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  return { [path]: `${dir}${delimiter}${process.env[path] ?? ''}` };
}

// Stops otea, once the command is ready, as Ctrl+C does.
async function interrupted(script_: string, rest: string[], env: Record<string, string> = {}) {
  const ready = join(dir, 'ready');
  const trigger = join(dir, 'stop');
  const run = otea(['run', '--', node, script(script_), ready, ...rest], {
    env: { TURNS_TEST_STOP_WHEN: trigger, ...env },
  });
  await until(() => existsSync(ready), 40_000);
  writeFileSync(trigger, '');
  return run.ended;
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
    expect(seen).toMatchObject({ args: ARGS, input: 'typed in', turn: null });
    // As the caller runs, whatever that is: a runner's own is below normal.
    expect(seen.priority).toBe(getPriority());
    expect(existsSync(turnsPath({ OTEA_HOME: home }))).toBe(false);
  });

  // PowerShell takes the first -- out of what it gives a .ps1, which is how npm installs otea there.
  it('runs the command after its own options when the -- is missing, and takes none of them from it', async () => {
    const out = join(dir, 'out put.json');
    const run = await otea(
      ['run', '--label', 'a build', '--size=small', node, script('echo'), out, '3', ...ARGS],
      { input: 'typed in' },
    ).ended;
    expect(run).toEqual({ code: 3, stdout: 'said on stdout', stderr: '' });
    expect(JSON.parse(readFileSync(out, 'utf8')).args).toEqual(ARGS);
    // With nothing to run it still says how.
    const none = await otea(['run', '--size', 'small']).ended;
    expect(none.code).toBe(2);
    expect(none.stderr).toContain('after --');
  });

  it('runs a command whose turn would be more than this computer can give', async () => {
    const run = await otea(['run', '--cpu', '500', '--', node, '-e', '']).ended;
    expect(run.code).toBe(0);
  });

  it('leaves Ctrl+C to the command, and ends with its code', async () => {
    expect((await interrupted('answers', ['5'])).code).toBe(5);
  });
});

// The launchers that run Otea on Electron say when the variable that does it is theirs.
describe.each(['off', 'on'])('Electron\u2019s variable, with turns %s', (turns) => {
  beforeEach(() => {
    if (turns === 'on') on();
  });

  it.each([
    ['set by Otea\u2019s launcher does not reach the command', { OTEA_AS_NODE: '1' }, [null, null]],
    ['the person set reaches it', {}, ['1', null]],
  ])('%s', async (_what, launcher, seen) => {
    const out = join(dir, 'seen.json');
    const run = await otea(['run', '--', node, script('variables'), out], {
      env: { ELECTRON_RUN_AS_NODE: '1', ...launcher },
    }).ended;
    expect(run.code).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(seen);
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
    expect(rows()).toMatchObject([{ state: 'ended', program: 'node', cpu: 2, ram: 4, gpu: 0 }]);
  });

  // A project kept in its folder is in no list of the computer's, and the person still reads which
  // one a turn is of.
  it('says the project of a command run in a folder that keeps its own', async () => {
    expect((await otea(['init', '--local', '--template', 'none']).ended).code).toBe(0);
    await otea(['run', '--', node, '-e', '']).ended;
    const project = openProject(dir, { OTEA_HOME: home });
    const { id } = project.identity;
    project.db.close();
    expect(rows()).toMatchObject([{ project: id }]);
  });

  it('keeps the program and the label, and nothing of the arguments', async () => {
    await otea(['run', '--label', 'nightly', '--', node, '-e', '', '--token=hunter2-secret']).ended;
    expect(rows()).toMatchObject([{ program: 'node', label: 'nightly' }]);
    const files = ['', '-wal']
      .map((suffix) => `${turnsPath({ OTEA_HOME: home })}${suffix}`)
      .filter(existsSync);
    expect(files.map((file) => readFileSync(file).includes('hunter2'))).not.toContain(true);
  });

  it('ends a label it had to cut with \u2026, within 80 and never through a character', async () => {
    const whole = 'b'.repeat(80);
    // The 80th place falls in the middle of the face's pair.
    const long = `${'a'.repeat(78)}\u{1F600} and more`;
    await otea(['run', '--label', whole, '--', node, '-e', '']).ended;
    await otea(['run', '--label', long, '--', node, '-e', '']).ended;
    expect(rows().map(({ label }) => label)).toEqual([whole, `${'a'.repeat(78)}\u2026`]);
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

  it('ends all a killed holder started, and gives the card on only once it is gone', async () => {
    const env = planted();
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')], { env });
    const ids = await idsIn(join(dir, 'ids'));
    const out = join(dir, 'next.json');
    const next = otea(['run', '--gpu', '--', node, script('probe'), out, ...ids.map(String)]);
    await until(() => next.stderr().includes('waiting for a turn'), 40_000);
    expect(next.stderr()).toContain('another turn has the card');
    expect(existsSync(out)).toBe(false);
    // Only otea, with no chance to say anything: nothing here ends what it started.
    holder.child.kill('SIGKILL');
    expect((await next.ended).code).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual([false, false]);
    expect(rows().map(({ state }) => state)).toEqual(['ended', 'ended']);
  });

  it('gives a command that was stopped time to end, and keeps its code', async () => {
    expect((await interrupted('answers', ['7'])).code).toBe(7);
    expect(rows()).toMatchObject([{ state: 'ended' }]);
  });

  it('then ends it and all it started, by the system\u2019s own programs', async () => {
    const trigger = join(dir, 'stop');
    const running = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')], {
      env: { ...planted(), TURNS_TEST_STOP_WHEN: trigger, TURNS_TEST_GRACE_MS: '300' },
    });
    const ids = await idsIn(join(dir, 'ids'));
    writeFileSync(trigger, '');
    expect((await running.ended).code).toBe(130);
    await until(() => ids.every((pid) => !processAlive(pid)), 20_000);
    expect(rows()).toMatchObject([{ state: 'ended' }]);
  });

  it('takes a killed waiter out of the queue, and the same command asked again gets its place', async () => {
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
    await idsIn(join(dir, 'ids'));
    const log = join(dir, 'order.log');
    const same = ['run', '--gpu', '--', node, script('card'), log];
    const queued = async (args: string[]) => {
      const run = otea(args);
      await until(() => run.stderr().includes('waiting for a turn'), 40_000);
      return run;
    };
    const cut = await queued(same);
    expect(cut.stderr()).toContain('it keeps its place');
    const place = rows()[1]?.id;
    const other = await queued([
      'run',
      '--gpu',
      '--',
      node,
      '-e',
      "require('node:fs').appendFileSync(process.argv[1], 'other\\n')",
      log,
    ]);
    cut.child.kill('SIGKILL');
    await cut.ended;
    const back = await queued(same);
    await until(() => rows().filter(({ state }) => state === 'waiting').length === 2, 20_000);
    // The killed one's row is gone, and the same command has its order; the other keeps its own.
    expect(rows().map(({ id, state }) => [id, state])).toEqual([
      [1, 'running'],
      [place, 'waiting'],
      [Number(place) + 1, 'waiting'],
    ]);
    holder.child.kill('SIGKILL');
    expect((await back.ended).code).toBe(0);
    expect((await other.ended).code).toBe(0);
    expect(readFileSync(log, 'utf8').trim().split('\n').at(-1)).toBe('other');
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
      {
        cwd: dir,
        env: environment({ OTEA_OWNER_CHECK_MS: '200', TURNS_TEST_GRACE_MS: '300' }),
        stdio: 'ignore',
      },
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
      `const { status, stderr } = require('node:child_process').spawnSync(process.execPath, ${JSON.stringify(['--disable-warning=ExperimentalWarning', WORKER, 'run', ...extra, '--', node, '-e', ''])}, { encoding: 'utf8' }); process.stderr.write(stderr); process.exit(status);`;
    const holder = otea(['run', '--gpu', '--', node, script('stays'), join(dir, 'ids')]);
    await idsIn(join(dir, 'ids'));
    // Everything the holder left: 5 of 8 cores. An inner one asking for more than the rest starts at
    // once.
    const outer = await otea(['run', '--cpu', '5', '--', node, '-e', inner(['--cpu', '6'])]).ended;
    expect(outer).toMatchObject({ code: 0, stderr: '' });
    holder.child.kill('SIGKILL');
    const refused = await otea(['run', '--', node, '-e', inner(['--gpu'])]).ended;
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('inside a turn without the card');
  });

  it('says the numbers it got when a size of ours was cut to what is free', async () => {
    // In this process, so that the computer is the test's: 8 cores, 16 GB, 7 of them free.
    const turns = {
      ...systemTurns(),
      computer: () => ({ cores: 8, ramGb: 16 }),
      load: async () => ({ cpuBusy: 0, ramFreeGb: 7 }),
      committable: async () => undefined,
    };
    const cli = cliAt(
      dir,
      environment() as Record<string, string>,
      // Were it left waiting, the wait ends here and not with the tests' worker.
      AbortSignal.timeout(30_000),
      undefined,
      undefined,
      undefined,
      false,
      { turns },
    );
    const run = await cli('run', '--size', 'large', '--', node, '-e', '');
    expect(run.code, run.err).toBe(0);
    expect(run.err).toContain('starting with 4 cores, 5 GB');
    expect(run.err).toContain('asked for 4 cores, 8 GB');
    expect(rows()).toMatchObject([{ cpu: 4, ram: 5 }]);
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
