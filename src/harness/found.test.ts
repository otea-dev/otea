import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isPlainCall } from './allowed.ts';
import { bare } from './codex.ts';
import { harnessEnv } from './env.ts';
import { findHarness, locate, locateCustom, type Place, splitCommand, versionOf } from './found.ts';

// Not in the temporary folder: a program there is never taken.
const root = mkdtempSync(join(process.cwd(), '.found-test-'));
const temporary = mkdtempSync(join(tmpdir(), 'otea-found-'));
afterAll(() => {
  for (const each of [root, temporary])
    rmSync(each, { recursive: true, force: true, maxRetries: 10 });
});

const win = process.platform === 'win32';
const exe = win ? '.exe' : '';

function file(path: string, text = '') {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o755 });
  return path;
}

// What `npm i -g` leaves on this system: the package, and a shim or a link on the PATH.
function npmFolder(name: string): { bin: string; modules: string; place: Place } {
  const prefix = join(root, name);
  const bin = win ? prefix : join(prefix, 'bin');
  const modules = win ? join(prefix, 'node_modules') : join(prefix, 'lib', 'node_modules');
  mkdirSync(bin, { recursive: true });
  const env = { PATH: bin, HOME: join(root, 'nobody') };
  return { bin, modules, place: { env, platform: process.platform, arch: 'x64' } };
}

describe('finding the agents of this computer', () => {
  it("runs Codex's own program, not npm's shim or the launcher that starts it", () => {
    const { bin, modules, place } = npmFolder('codex-npm');
    const pkg = join(modules, '@openai', 'codex');
    file(join(pkg, 'package.json'), JSON.stringify({ name: '@openai/codex' }));
    const script = file(join(pkg, 'bin', 'codex.js'), '#!/usr/bin/env node\n');
    const system = `${process.platform}-x64`;
    const triple = {
      'win32-x64': 'x86_64-pc-windows-msvc',
      'darwin-x64': 'x86_64-apple-darwin',
      'linux-x64': 'x86_64-unknown-linux-musl',
    }[system] as string;
    const program = file(
      join(
        pkg,
        'node_modules',
        '@openai',
        `codex-${system}`,
        'vendor',
        triple,
        'bin',
        `codex${exe}`,
      ),
    );
    // npm's shim on Windows; elsewhere the script itself is on the PATH (a link, in a real one).
    if (win)
      file(
        join(bin, 'codex.cmd'),
        '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n',
      );
    else
      file(
        join(bin, 'codex'),
        `#!/bin/sh\nexec node "$basedir/../lib/node_modules/@openai/codex/bin/codex.js" "$@"\n`,
      );

    expect(script).toBeTruthy();
    expect(locate('codex', place)).toEqual({ command: program, prefix: [] });
  });

  it('runs a script with node, and a program as it is', () => {
    const { bin, modules, place } = npmFolder('claude-npm');
    const pkg = join(modules, '@anthropic-ai', 'claude-code');
    file(join(pkg, 'package.json'), JSON.stringify({ name: '@anthropic-ai/claude-code' }));
    const script = file(join(pkg, 'cli.js'), '#!/usr/bin/env node\n');
    const node = file(join(bin, `node${exe}`));
    if (win)
      file(join(bin, 'claude.cmd'), '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*');
    else
      file(
        join(bin, 'claude'),
        '#!/bin/sh\nexec node "$basedir/../lib/node_modules/@anthropic-ai/claude-code/cli.js" "$@"\n',
      );
    expect(locate('claude', place)).toEqual({ command: node, prefix: [script] });

    const own = file(join(root, 'own', `agy${exe}`), 'MZ');
    expect(locate('agy', { ...place, env: { PATH: dirname(own) } })).toEqual({
      command: own,
      prefix: [],
    });
    expect(locate('opencode', place)).toBeUndefined();
  });

  it('looks in the usual folders when the PATH is poor', async () => {
    const home = join(root, 'home');
    const own = file(join(home, '.local', 'bin', `claude${exe}`), 'MZ');
    const place = { env: { PATH: '', HOME: home }, platform: process.platform, arch: 'x64' };
    expect(locate('claude', place)?.command).toBe(own);
    // One that is not here says where to get it.
    expect(
      await findHarness('opencode', { ...place, env: { PATH: '', HOME: join(root, 'no') } }),
    ).toMatchObject({ installed: false, site: expect.stringContaining('opencode') });
  });

  it("runs another agent's command without a shell, and reads its version", async () => {
    const { bin, place } = npmFolder('versioned');
    const script = file(join(bin, 'fake.mjs'), "console.log('agy 7.8.9 (fake)');\n");
    const own = locateCustom(`"${process.execPath}" "${script}" acp --flag`, place);
    expect(own).toEqual({ command: process.execPath, prefix: [], args: [script, 'acp', '--flag'] });
    expect(await versionOf({ command: process.execPath, prefix: [script] })).toBe('7.8.9');
  });

  it("splits the person's command, and refuses a quote left open or a program that is not there", () => {
    expect(splitCommand(`  "C:\\Program Files\\a\\b.exe" acp --name 'my agent' `)).toEqual([
      'C:\\Program Files\\a\\b.exe',
      'acp',
      '--name',
      'my agent',
    ]);
    expect(splitCommand('a "b')).toBeUndefined();
    const { place } = npmFolder('none');
    expect(locateCustom('no-such-agent acp', place)).toBeUndefined();
    expect(locateCustom('', place)).toBeUndefined();
  });
});

describe('where a program is never taken from', () => {
  const script = '#!/usr/bin/env node\n';
  // A `claude` in a folder of the PATH, as a shim on Windows and as a program elsewhere.
  const agent = (folder: string) => file(join(folder, `claude${exe}`), 'MZ');
  const place = (path: string[], deny: string[] = []): Place => ({
    env: { PATH: path.join(delimiter), HOME: join(root, 'nobody') },
    platform: process.platform,
    arch: 'x64',
    deny,
  });

  it('skips the project, the Otea home, a temporary folder and relative entries of the PATH', () => {
    const project = join(root, 'project');
    const inProject = agent(join(project, 'bin'));
    const real = agent(join(root, 'installed'));
    const bad = [
      dirname(inProject),
      dirname(agent(join(root, 'nobody', '.otea', 'bin'))),
      dirname(agent(join(temporary, 'bin'))),
      dirname(agent(join(root, 'other', 'node_modules', '.bin'))),
      relative(process.cwd(), dirname(agent(join(root, 'relative')))),
      '.',
    ];
    expect(locate('claude', place(bad, [project]))).toBeUndefined();
    expect(locate('claude', place([...bad, dirname(real)], [project]))?.command).toBe(real);
  });

  it('skips a shim or a link that leads into the project, and a node from there', () => {
    const project = join(root, 'led');
    const bin = join(root, 'led-bin');
    const target = file(
      join(project, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'),
      script,
    );
    const there = relative(bin, target);
    if (win) file(join(bin, 'claude.cmd'), `"%dp0%\\${there}" %*`);
    else file(join(bin, 'claude'), `#!/bin/sh\nexec node "$basedir/${there}" "$@"\n`);
    file(join(bin, `node${exe}`));
    expect(locate('claude', place([bin], [project]))).toBeUndefined();

    const node = file(join(project, 'tools', `node${exe}`));
    const own = file(join(root, 'global', 'node_modules', '@anthropic-ai', 'cc', 'cli.js'), script);
    const shims = join(root, 'global');
    const to = relative(shims, own);
    if (win) file(join(shims, 'claude.cmd'), `"%dp0%\\${to}" %*`);
    else file(join(shims, 'claude'), `#!/bin/sh\nexec node "$basedir/${to}" "$@"\n`);
    // Installed for the whole computer: found, and run by any Node but the project's (one the
    // system has in its own folders, or this process').
    const found = locate('claude', place([dirname(node), shims], [project]));
    expect(found?.prefix).toEqual([own]);
    expect(found?.command).toMatch(/[\\/]node(\.exe)?$/);
    expect(found?.command).not.toBe(node);
  });
});

describe('a command that runs without asking', () => {
  const allowed = ['otea', '"C:/Program Files/nodejs/node.exe" C:/x/otea.mjs'];

  it.each([
    'otea',
    'otea show 3',
    'otea say "done (at last)"',
    'otea say \'{"a":1}\'',
    '"C:/Program Files/nodejs/node.exe" C:/x/otea.mjs pending',
    // Nothing is expanded between single quotes, and one percent is only a percent.
    "otea say 'it costs $5'",
    'otea say "100% sure"',
    'otea say "write to ana@example.com"',
  ])('%s', (command) => {
    expect(isPlainCall(command, allowed)).toBe(true);
  });

  it.each([
    'oteax show',
    // Even quoted: the two shells do not quote alike, and a no only asks.
    'otea say "a; b"',
    'rm -r . # otea',
    'otea show 3 ; rm -r .',
    'otea show 3 && rm -r .',
    'otea show 3 | sh',
    'otea show 3 > ~/.bashrc',
    'otea show 3\nrm -r .',
    'otea say `rm -r .`',
    'otea say "$(rm -r .)"',
    'otea say (rm -r .)',
    'otea say @{a=1}',
    'otea say "a\\" (rm -r .) "',
    'otea say “a” (rm -r .)',
    "otea say 'left open",
    // A value of the environment would go out in place of its name.
    'otea say $ANTHROPIC_API_KEY',
    'otea say "it is $HOME"',
    'otea say %USERPROFILE%',
    'otea say "%ProgramFiles(x86)%"',
    'otea say @env:ANTHROPIC_API_KEY',
  ])('never %j', (command) => {
    expect(isPlainCall(command, allowed)).toBe(false);
  });

  it.each([
    '"C:\\windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command \'otea show 3\'',
    '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command \'otea show 3\'',
    '/bin/bash -lc "otea show 3"',
    "/bin/zsh -lc 'otea show 3'",
    '/usr/bin/sh -c "otea show 3"',
  ])("is judged on what runs inside the system's own shell: %s", (command) => {
    expect(bare(command)).toBe('otea show 3');
  });

  // Only the system's own shell with one quoted word runs exactly what is inside; anything else is
  // shown, and judged, whole.
  it.each([
    './x.sh -c otea',
    '/tmp/bash -lc "otea show 3"',
    'bash -lc "otea show 3"',
    'C:\\work\\powershell.exe -Command otea',
    '"C:\\work\\bin\\powershell.exe" -Command \'otea show 3\'',
    '/bin/bash -c otea show 3',
    '/bin/bash -lc "otea" "x"',
    '/bin/bash -lc "otea say \\"a\\""',
    '/bin/bash -lc "otea say \\$HOME"',
  ])('leaves %j whole', (command) => {
    expect(bare(command)).toBe(command);
    expect(isPlainCall(bare(command), allowed)).toBe(false);
  });

  it('refuses a second command inside the shell', () => {
    expect(isPlainCall(bare('/bin/bash -lc "otea show 3; rm -r ."'), allowed)).toBe(false);
  });
});

describe('the environment a harness starts in', () => {
  it("has the person's settings and nothing of the session that started Otea", () => {
    const theirs = {
      PATH: 'p',
      CLAUDE_CONFIG_DIR: 'kept',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: '1',
      CLAUDE_CODE_CLIENT_CERT: 'cert.pem',
      CLAUDE_CODE_CLIENT_KEY: 'key.pem',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1000',
      CODEX_HOME: 'kept',
      ANTHROPIC_API_KEY: 'kept',
    };
    expect(
      harnessEnv({
        ...theirs,
        CLAUDECODE: '1',
        CLAUDE_CODE_SESSION_ID: 'x',
        CLAUDE_CODE_CHILD_SESSION: '1',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        CLAUDE_CODE_MESSAGING_TOKEN: 't',
        CLAUDE_PID: '7',
        CLAUDE_EFFORT: 'low',
        ELECTRON_RUN_AS_NODE: '1',
        OTEA_HOME: 'h',
        ORCA_PANE: 'p',
        AI_AGENT: 'a',
        CODEX_THREAD_ID: 't',
        CODEX_SANDBOX_NETWORK_DISABLED: '1',
      }),
    ).toEqual(theirs);
  });
});
