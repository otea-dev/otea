import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processCommand } from './daemon.ts';
import { type readListing, readPs, readRaw } from './listing.ts';

// `ps` cuts its lines to the width COLUMNS says, and a cut command line hides what a program runs.
describe('asking ps', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('asks for whole lines, without the caller’s width', async () => {
    vi.stubEnv('COLUMNS', '25');
    const asked: { args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
    const read: typeof readListing = async (_ps, args, _signal, _warn, env) => {
      asked.push({ args, env });
      return 'out';
    };

    await readPs('/bin/ps', ['-A'], new AbortController().signal, () => {}, {}, read);

    expect(asked).toHaveLength(1);
    expect(asked[0]?.args).toEqual(['-ww', '-A']);
    expect(asked[0]?.env).toBeDefined();
    expect(asked[0]?.env?.COLUMNS).toBeUndefined();
  });

  // busybox built without wide output knows no -ww.
  it('asks without -ww where ps does not know it', async () => {
    const asked: (readonly string[])[] = [];
    const read: typeof readListing = async (_ps, args) => {
      asked.push(args);
      return args.includes('-ww') ? undefined : 'out';
    };

    const out = await readPs('/bin/ps', ['-A'], new AbortController().signal, () => {}, {}, read);

    expect(out).toBe('out');
    expect(asked).toEqual([['-ww', '-A'], ['-A']]);
  });

  it.skipIf(process.platform === 'win32')(
    'reads a long command line whole with COLUMNS=25',
    async () => {
      const tail = `end-of-the-line-${'x'.repeat(200)}`;
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', tail]);
      try {
        await new Promise((resolve) => child.once('spawn', resolve));
        vi.stubEnv('COLUMNS', '25');

        const read = await readRaw(AbortSignal.timeout(30_000));

        expect(read?.kind === 'posix' ? read.commands : '').toContain(tail);
        expect(processCommand(child.pid ?? 0)).toContain(tail);
      } finally {
        child.kill();
      }
    },
  );
});
