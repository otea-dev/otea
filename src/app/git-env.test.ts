import { describe, expect, it } from 'vitest';
import { quietGitEnv } from './git-env.ts';

// Nothing Otea runs on its own opens a prompt: not on the terminal, not the credential manager's window,
// not ssh's passphrase or host question. What the person set for ssh stays theirs.
describe('the environment of the git Otea runs by itself', () => {
  const none = () => undefined;

  it('asks for no password anywhere and puts ssh in batch mode', () => {
    const env = quietGitEnv('/somewhere', {}, none);
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GCM_INTERACTIVE).toBe('never');
    expect(env.SSH_ASKPASS_REQUIRE).toBe('never');
    // No askpass program of any kind (the environment's, core.askPass, ssh's) is run.
    expect(env.GIT_ASKPASS).toBe('');
    expect(env.SSH_ASKPASS).toBe('');
    expect(
      quietGitEnv('/r', { GIT_ASKPASS: '/bin/ask', SSH_ASKPASS: '/bin/ask' }, none).GIT_ASKPASS,
    ).toBe('');
    expect(env.GIT_SSH_COMMAND).toBe('ssh -o BatchMode=yes');
  });

  it('leaves the ssh command the person set, in the environment or in the repository, as it is', () => {
    expect(quietGitEnv('/r', { GIT_SSH_COMMAND: 'ssh -i key' }, none).GIT_SSH_COMMAND).toBe(
      'ssh -i key',
    );
    expect(quietGitEnv('/r', { GIT_SSH: '/bin/plink' }, none).GIT_SSH_COMMAND).toBeUndefined();
    expect(quietGitEnv('/r', {}, () => 'ssh -i own').GIT_SSH_COMMAND).toBeUndefined();
  });
});

// On the real git of the machine: the push and the fetch of a landing, the fetch of a claim and the look
// at the remote all start ssh with BatchMode, whatever the person's terminal would have let it ask.
describe.skipIf(process.platform === 'win32')('git started by Otea over ssh', () => {
  it('starts ssh in batch mode from the landing, the claim and the look at the remote', async () => {
    const { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } =
      await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const { gitRun } = await import('./git-run.ts');
    const { makeCopy } = await import('./copy.ts');
    const dir = mkdtempSync(join(tmpdir(), 'otea-ssh-'));
    const keep = { ...process.env };
    try {
      const bin = join(dir, 'bin');
      execFileSync('mkdir', ['-p', bin]);
      const log = join(dir, 'ssh.log');
      writeFileSync(join(bin, 'ssh'), `#!/bin/sh\necho "$@" >> "${log}"\nexit 255\n`);
      chmodSync(join(bin, 'ssh'), 0o755);
      process.env.PATH = `${bin}:${process.env.PATH}`;
      delete process.env.GIT_SSH_COMMAND;
      delete process.env.GIT_SSH;
      const repo = join(dir, 'repo');
      execFileSync('git', ['init', '-q', '-b', 'main', repo]);
      execFileSync('git', ['-C', repo, 'config', 'user.name', 't']);
      execFileSync('git', ['-C', repo, 'config', 'user.email', 't@t']);
      execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'first']);
      execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'ssh://example.invalid/x.git']);
      const seen = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
      await gitRun(repo, ['fetch', '--quiet', 'origin', 'main'], { timeoutMs: 20_000 });
      expect(seen()).toContain('BatchMode=yes');
      rmSync(log, { force: true });
      await makeCopy({
        checkout: repo,
        id: 'CAM-1',
        title: 'x',
        base: 'main',
        prefix: 'cambio',
        slots: join(dir, 'slots'),
        alive: () => true,
      });
      expect(seen()).toContain('BatchMode=yes');
    } finally {
      process.env = keep;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
