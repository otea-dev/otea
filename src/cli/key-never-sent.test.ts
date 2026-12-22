import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureUiToken } from '../server/token.ts';
import {
  agentsShell,
  type Cli,
  cliAt,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// The permanent key signs in as the person. A command that asks whether this home's server runs
// must not hand it to whatever holds the port: another program may be there.
describe('the key, with another program on the port', () => {
  let repo: TempRepo;
  let interrupt: AbortController;
  let person: Cli;
  let agent: Cli;
  let other: Server;
  let port: number;
  let got: string[];
  // Where the other program passes a request on, when it does.
  let relay: number | undefined;
  let recorded: ChildProcess;
  const home = () => process.env.OTEA_HOME as string;
  const key = () => readFileSync(join(home(), 'ui-token'), 'utf8').trim();

  const record = (more: Record<string, unknown> = {}) =>
    writeFileSync(
      join(home(), 'serve.json'),
      // A process of its own: `serve stop` ends the one the record names.
      JSON.stringify({ port, pid: recorded.pid, links: true, proves: true, ...more }),
    );

  beforeEach(async () => {
    recorded = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    repo = tempGitRepo();
    interrupt = new AbortController();
    person = cliAt(repo.dir, {}, interrupt.signal);
    agent = cliAt(repo.dir, {}, interrupt.signal, undefined, undefined, undefined, false, {
      listing: agentsShell,
    });
    mkdirSync(home(), { recursive: true });
    ensureUiToken(home());
    await person('init', '--local');
    got = [];
    relay = undefined;
    other = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      got.push(`${request.method} ${request.url} ${JSON.stringify(request.headers)} ${body}`);
      if (relay !== undefined) {
        const passed = await fetch(`http://127.0.0.1:${relay}${request.url}`, {
          redirect: 'manual',
        });
        response.writeHead(passed.status, { 'content-type': 'application/json' });
        response.end(await passed.text());
        return;
      }
      // What an Otea server answers a sign-in with: taken for one, it would be sent more.
      response.writeHead(302, { location: '/' });
      response.end();
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    port = (other.address() as AddressInfo).port;
  });

  afterEach(async () => {
    interrupt.abort();
    other.closeAllConnections();
    other.close();
    recorded.kill();
    rmSync(join(home(), 'serve.json'), { force: true });
    await removeOnceReleased(repo.dir);
  });

  const leaked = () => got.filter((request) => request.includes(key()));

  it.each([
    ['open'],
    ['open', '--no-open'],
    ['serve', 'status'],
    ['serve', 'stop'],
    ['serve', 'stop', '--force'],
    ['phone', 'lan', '--open'],
  ])('is never sent by %s %s %s', async (...argv) => {
    record();
    const words = argv.filter(Boolean);
    if (words[0] === 'open') words.push('--port', String(port));

    const ran = await person(...words);

    expect(leaked()).toEqual([]);
    expect(ran.out + ran.err).not.toContain(key());
  });

  it('is never sent to a record of an older server', async () => {
    record({ proves: undefined, links: undefined });

    await person('serve', 'status');
    await person('phone', 'lan', '--open');

    expect(leaked()).toEqual([]);
  });

  it('is never sent by a start that finds the record', async () => {
    record();

    const ran = await person('serve', 'start', '--port', '0');

    expect(leaked()).toEqual([]);
    await person('serve', 'stop');
    expect(ran.out + ran.err).not.toContain(key());
  }, 60_000);

  it('is not sent to one that passes the question on to the real server', async () => {
    const served = await person('serve', '--port', '0', '--no-open');
    relay = Number(new URL(/http:\/\/127\.0\.0\.1:\d+/.exec(served.out)?.[0] ?? '').port);
    record();

    const opened = await person('open', '--no-open', '--port', String(port));

    expect(got.length).toBeGreaterThan(0);
    expect(leaked()).toEqual([]);
    expect(opened.out).not.toContain('token=');
    expect(opened.code).not.toBe(0);
  });

  it('gets nothing at all from a command an agent runs', async () => {
    record();

    const ran = await agent('open', '--port', String(port));

    expect(ran.code).toBe(7);
    expect(got).toEqual([]);
  });
});
