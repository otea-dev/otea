// A server as an Otea before this one ran it, for the tests of an upgrade with it still running: it
// takes the key at /auth, has no way to prove it holds it, and records itself without saying it can.
// It is a real process, installed where a real one is, so its command line is what a real one shows.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assertOwnHome } from './own-home.ts';

// Plain JavaScript that runs as CommonJS, as a module and as a type-stripped script alike.
const SCRIPT = `const { createServer } = process.getBuiltinModule('node:http');
const { writeFileSync } = process.getBuiltinModule('node:fs');
const { join } = process.getBuiltinModule('node:path');
// One of another version that can prove itself: it answers the challenge and says its version.
const proving = process.env.OTHER_VERSION;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (proving && url.pathname === '/auth/proof') {
    const { createHmac } = process.getBuiltinModule('node:crypto');
    const key = process.getBuiltinModule('node:fs')
      .readFileSync(join(process.env.OTEA_HOME, 'ui-token'), 'utf8').trim();
    const said = 'otea-server:' + server.address().port + ':' + url.searchParams.get('nonce');
    response.end(JSON.stringify({ proof: createHmac('sha256', key).update(said).digest('base64url') }));
    return;
  }
  if (proving && url.pathname === '/api/version') {
    response.end(JSON.stringify({ version: proving }));
    return;
  }
  const signIn = url.pathname === '/auth';
  // As a server from before each browser had a session does: the cookie is the key itself.
  const cookie = () => 'otea_session_' + server.address().port + '=' + (process.env.OLDER_SESSIONS
    ? 'b000000000000.a-session'
    : process.getBuiltinModule('node:fs')
      .readFileSync(join(process.env.OTEA_HOME, 'ui-token'), 'utf8').trim());
  response.writeHead(signIn ? 302 : 404, signIn ? { location: '/', ...(proving ? { 'set-cookie': cookie() } : {}) } : {});
  response.end();
});
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  writeFileSync(join(process.env.OTEA_HOME, 'serve.json'), JSON.stringify({
    port, pid: process.pid, links: true, version: proving || '0.9.2',
    ...(proving ? { proves: true } : {}),
    ...(process.env.OLDER_OWNER ? { owner: process.env.OLDER_OWNER } : {}),
  }));
  console.log(port);
});
`;

// Where each way of installing Otea keeps the program that runs.
export const INSTALLS = {
  npm: 'node_modules/@otea/cli/bin/otea.mjs',
  pnpm: '.pnpm/@otea+cli@0.23.0/node_modules/@otea/cli/dist/cli/main.js',
  desktop: 'resources/otea/src/cli/main.ts',
  // A clone of the repository: only its package.json says it is Otea.
  checkout: 'bin/otea.mjs',
} as const;

export type OlderServer = {
  child: ChildProcess;
  pid: number;
  port: number;
  // Whether this very process still runs, from its own handle. Not by `pid`: Windows gives the id of
  // one that ended to the next process to start, seconds later.
  running: () => boolean;
  // Takes the install's files away, as an upgrade that replaces the folder does.
  uninstall: () => void;
  stop: () => void;
};

export async function startOlderServer(
  install: keyof typeof INSTALLS,
  owner: 'daemon' | 'desktop' | 'foreground' | undefined,
  // Run by a relative path, as from a checkout: nothing in the command line says which install.
  relative = false,
  // A version it can prove and answers: a server of another version that is no older Otea.
  version?: string,
  // It gives each sign-in a session, as a server of this version does.
  sessions = false,
): Promise<OlderServer> {
  assertOwnHome();
  const root = mkdtempSync(join(tmpdir(), 'otea-older-'));
  const entry = INSTALLS[install];
  const script = join(root, entry);
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, SCRIPT);
  if (install === 'checkout') writeFileSync(join(root, 'package.json'), '{"name":"@otea/cli"}');
  const flags = owner === 'desktop' ? ['--no-open', '--json', '--served-by', 'desktop'] : [];
  const child = spawn(process.execPath, [relative ? entry : script, 'serve', ...flags], {
    cwd: relative ? root : tmpdir(),
    env: {
      ...process.env,
      ...(owner ? { OLDER_OWNER: owner } : {}),
      ...(version ? { OTHER_VERSION: version } : {}),
      ...(sessions ? { OLDER_SESSIONS: '1' } : {}),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout?.once('data', (said) => resolve(Number(String(said).trim())));
    child.once('exit', () => reject(new Error('the older server ended before it served')));
  });
  const uninstall = () => rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  return {
    child,
    pid: child.pid ?? 0,
    port,
    running: () => child.exitCode === null && child.signalCode === null,
    uninstall,
    stop: () => {
      child.kill();
      try {
        uninstall();
      } catch {
        // Windows may hold the folder a moment after the process ends.
      }
    },
  };
}
