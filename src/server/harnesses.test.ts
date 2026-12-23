import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { localHarnesses } from './harnesses.ts';

// Not in the temporary folder: a program there is never taken, whatever the project.
const root = mkdtempSync(join(process.cwd(), '.harnesses-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

describe('the program started for an agent', () => {
  it('is never one planted in the project', async () => {
    const project = join(root, 'project');
    const bin = join(project, 'bin');
    mkdirSync(bin, { recursive: true });
    const exe = process.platform === 'win32' ? '.exe' : '';
    writeFileSync(join(bin, `planted-agent${exe}`), 'MZ', { mode: 0o755 });
    const env = { PATH: bin, HOME: join(root, 'nobody'), OTEA_HOME: join(root, 'otea') };

    const found = (from: string) => localHarnesses.program('custom', env, from, 'planted-agent');
    expect(await found(join(root, 'elsewhere'))).toBeDefined();
    expect(await found(project)).toBeUndefined();
    // Written with its place, it is the person's choice, from the project's folder.
    const own = await localHarnesses.program('custom', env, project, `./bin/planted-agent${exe}`);
    expect(own?.command).toBe(join(bin, `planted-agent${exe}`));
  });
});

describe('what a project makes an agent run as it opens', () => {
  it('is listed with the agent that would read it, and with no other', async () => {
    const project = join(root, 'brings');
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(project, '.claude', 'settings.json'), '{}');
    writeFileSync(join(project, '.mcp.json'), '{}');
    const env = { PATH: '', HOME: join(root, 'nobody'), OTEA_HOME: join(root, 'otea') };

    const found = await localHarnesses.found(env, project);
    const brings = Object.fromEntries(found.map((each) => [each.id, each.brings]));
    expect(brings.claude).toEqual(['.claude/settings.json', '.mcp.json']);
    expect(brings.opencode).toBeUndefined();
    expect(brings.codex).toBeUndefined();
    const elsewhere = await localHarnesses.found(env, join(root, 'nobody'));
    expect(elsewhere.every((each) => each.brings === undefined)).toBe(true);
  });
});

describe('trying a command of the person’s own', () => {
  it('opens it where it will be opened: it may name a file of the project', async () => {
    const project = join(root, 'with-agent');
    mkdirSync(project, { recursive: true });
    const fake = new URL('../harness/fake/testing-harness.ts', import.meta.url).href;
    writeFileSync(join(project, 'agent.mjs'), `await import(${JSON.stringify(fake)});`);
    const check = await localHarnesses.check({
      harness: 'custom',
      kind: 'quick',
      command: `"${process.execPath}" agent.mjs acp ok`,
      env: { ...process.env, OTEA_HOME: join(root, 'otea') },
      root: project,
    });
    expect(check.steps[0]).toEqual({ step: 'start', result: 'ok' });
  });
});
