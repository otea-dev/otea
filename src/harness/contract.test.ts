import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { acp } from './acp.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import { checkHarness, ownFolder } from './contract.ts';

// What the contract check says, against a program of the tests that behaves or does not.

const FAKE = fileURLToPath(new URL('./fake/testing-harness.ts', import.meta.url));

async function check(kind: 'quick' | 'full', broken = 'ok') {
  const sent: unknown[] = [];
  const result = await checkHarness({
    connect: claude,
    kind,
    command: process.execPath,
    prefix: ['--disable-warning=ExperimentalWarning', FAKE, 'claude', broken],
    env: process.env,
    quietMs: 4_000,
    onLine: (way, line) => {
      if (way === 'out' && (line as { type?: string }).type === 'user') sent.push(line);
    },
  });
  const of = (outcome: string) =>
    result.steps.filter((each) => each.result === outcome).map((each) => each.step);
  return { result, sent: sent.length, broken: of('broken'), ok: of('ok') };
}

describe.concurrent('the contract check', () => {
  it('passes a program that does everything, step by step', async ({ expect }) => {
    const { result, broken, ok } = await check('full');
    expect(broken).toEqual([]);
    expect(ok).toHaveLength(16);
    expect(result).toMatchObject({ kind: 'full', version: '9.9.9' });
  });

  it('sends no message when it is the quick one', async ({ expect }) => {
    const { result, sent, broken } = await check('quick');
    expect(sent).toBe(0);
    expect(broken).toEqual([]);
    expect(result.steps.map((each) => each.step)).toEqual([
      'start',
      'models',
      'model',
      'effort',
      'auto',
      'plan',
    ]);
  });

  // Each is judged by what happened, whatever the program says of itself.
  it.each([
    ['forgets', ['memory', 'after-stop', 'resume']],
    ['ignores-no', ['ask-no']],
    ['ignores-stop', ['stop']],
    ['does-not-start', ['start']],
  ])('says what is broken when it %s', async (how, steps) => {
    expect((await check('full', how)).broken).toEqual(steps);
  });

  it('calls broken what a version before it did and it no longer does', async ({ expect }) => {
    // An agent with no automatic mode, where the version on record had one.
    const run = (version: string) =>
      checkHarness({
        connect: acp,
        kind: 'full',
        command: process.execPath,
        prefix: ['--disable-warning=ExperimentalWarning', FAKE, 'acp', 'modes=default,yolo'],
        env: process.env,
        quietMs: 4_000,
        had: { version, steps: ['auto', 'plan'] },
      }).then((result) => Object.fromEntries(result.steps.map((each) => [each.step, each.result])));
    // The plan is the account's, not the program's.
    expect(await run('9.0.0')).toMatchObject({ auto: 'broken', plan: 'missing' });
    // An older program than the one on record never had it.
    expect(await run('10.0.0')).toMatchObject({ auto: 'missing' });
  });

  it('takes for good an agent that has an automatic mode and none that asks', async ({
    expect,
  }) => {
    const result = await checkHarness({
      connect: acp,
      kind: 'quick',
      command: process.execPath,
      prefix: ['--disable-warning=ExperimentalWarning', FAKE, 'acp', 'modes=auto,yolo'],
      env: process.env,
    });
    expect(result.steps).toContainEqual({ step: 'start', result: 'ok' });
  });

  it('leaves out of the quick check what the program was not asked', async ({ expect }) => {
    const result = await checkHarness({
      connect: codex,
      kind: 'quick',
      command: process.execPath,
      prefix: ['--disable-warning=ExperimentalWarning', FAKE, 'codex', 'ok'],
      env: process.env,
    });
    // Codex takes them with the next message: without one it has said nothing.
    expect(result.steps.map((each) => each.step)).toEqual(['start', 'models', 'plan']);
  });

  it('keeps what a failed start says', async ({ expect }) => {
    const { result } = await check('full', 'does-not-start');
    expect(result.steps).toEqual([
      { step: 'start', result: 'broken', said: expect.stringContaining('unknown option') },
    ]);
  });
});

// Claude Code refuses its folder's own files when the folder goes by another name than its own.
it('works in a folder told by its own name, whatever the temporary one is called', () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-own-folder-')));
  try {
    const real = join(base, 'temporary');
    const other = join(base, 'other');
    mkdirSync(real);
    symlinkSync(real, other, 'junction');
    expect(dirname(ownFolder(other))).toBe(real);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
