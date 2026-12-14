import { connect, createServer as createNetServer, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../app/project.ts';
import { lanAddresses } from './lan.ts';
import { isUnsafePort, type Listening, listen, localNetwork } from './listen.ts';
import { createServer } from './server.ts';
import { sessionCookie } from './session.ts';
import { memoryProject, TOKEN } from './testing.ts';

// A read over the loopback socket as the signed-in browser makes it.
const signedIn = (port: number) => ({ headers: { cookie: `${sessionCookie(port)}=${TOKEN}` } });

function occupyPort(): Promise<{ port: number; server: Server }> {
  const server = createNetServer();
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, server });
    });
  });
}

function reopenStreamOnSameSocket(url: string, cookie: string): Promise<void> {
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  const request = `GET /p/memory-aaaaaa/api/stream HTTP/1.1\r\nHost: ${hostname}:${port}\r\nCookie: ${cookie}\r\n\r\n`;
  const { promise: ready, resolve } = Promise.withResolvers<void>();
  let received = '';
  let reopened = false;
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    received += chunk.toString();
    if (received.includes('event: ready')) resolve();
    if (!reopened && received.includes('\r\n0\r\n\r\n')) {
      reopened = true;
      socket.write(request);
    }
  });
  socket.write(request);
  return ready;
}

describe('listen', () => {
  let project: Project;
  let listening: Listening | undefined;

  beforeEach(() => {
    project = memoryProject();
  });

  afterEach(async () => {
    await listening?.close();
    listening = undefined;
    project.db.close();
  });

  it('knows the ports browsers refuse to connect to', () => {
    expect([6000, 6666, 10080].every(isUnsafePort)).toBe(true);
    expect([4400, 49152, 6001].some(isUnsafePort)).toBe(false);
  });

  it('serves on 127.0.0.1 only', async () => {
    listening = await listen(createServer(project, { token: TOKEN }), 0);
    const items = `${listening.url}/p/memory-aaaaaa/api/items`;

    expect(listening.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect((await fetch(items, signedIn(listening.port))).status).toBe(200);
    // Reaching the port is not enough: another program on this computer has no session.
    expect((await fetch(items)).status).toBe(401);
  });

  const lan = lanAddresses()[0];

  // A port free on the loopback and on the LAN address: the desk takes one port and opens the LAN on
  // the same, and a port the system hands out for the loopback may be in use on the LAN address (the
  // macOS runner failed twice in a row with «address already in use 192.168.64.7:49201»).
  const portFreeOnLan = async (): Promise<number> => {
    const tryBind = (host: string, port: number) =>
      new Promise<number | undefined>((resolve) => {
        const probe = createNetServer();
        probe.once('error', () => resolve(undefined));
        probe.listen(port, host, () => {
          const address = probe.address();
          const got = typeof address === 'object' && address ? address.port : undefined;
          probe.close(() => resolve(got));
        });
      });
    for (let attempt = 0; attempt < 50; attempt++) {
      const port = await tryBind('127.0.0.1', 0);
      if (port !== undefined && lan !== undefined && (await tryBind(lan, port)) === port) {
        return port;
      }
    }
    throw new Error(`no port free on 127.0.0.1 and ${lan} in 50 tries`);
  };

  it.skipIf(lan === undefined)('does not answer on the LAN unless it is opened', async () => {
    listening = await listen(createServer(project, { network: localNetwork }), 0);

    await expect(
      fetch(`http://${lan}:${listening.port}/p/memory-aaaaaa/api/items`),
    ).rejects.toThrow();
  });

  it.skipIf(lan === undefined)('opens the LAN while it runs, and closes it again', async () => {
    const server = createServer(project, { network: localNetwork, token: TOKEN });
    listening = await listen(server, await portFreeOnLan());
    const items = `http://${lan}:${listening.port}/p/memory-aaaaaa/api/items`;
    const desk = `${listening.url}/p/memory-aaaaaa/api/items`;

    await server.lan.open();
    const response = await fetch(items);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'unpaired' } });
    expect((await fetch(desk, signedIn(listening.port))).status).toBe(200);

    await server.lan.close();
    await expect(fetch(items)).rejects.toThrow();
    expect((await fetch(desk, signedIn(listening.port))).status).toBe(200);
  });

  it.skipIf(lan === undefined)('stops listening on the LAN when it stops', async () => {
    const server = createServer(project, { network: localNetwork });
    listening = await listen(server, await portFreeOnLan());
    const { port } = listening;
    await server.lan.open();

    await listening.close();
    listening = undefined;

    await expect(fetch(`http://${lan}:${port}/p/memory-aaaaaa/api/items`)).rejects.toThrow();
  });

  it('fails with a clear error when the port is busy', async () => {
    const busy = await occupyPort();

    await expect(listen(createServer(project), busy.port)).rejects.toThrow(
      `Port ${busy.port} is already in use`,
    );
    busy.server.close();
  });

  it('ends open streams and stops listening on close', async () => {
    listening = await listen(createServer(project, { token: TOKEN }), 0);
    const { url, port } = listening;
    const response = await fetch(`${url}/p/memory-aaaaaa/api/stream`, signedIn(port));
    const reader = response.body?.getReader();

    await listening.close();
    listening = undefined;

    let done = false;
    while (!done) done = (await reader?.read().catch(() => undefined))?.done ?? true;
    await expect(fetch(`${url}/p/memory-aaaaaa/api/items`)).rejects.toThrow();
  });

  it('closes promptly when a client reopens the stream on its kept-alive connection', async () => {
    listening = await listen(createServer(project, { token: TOKEN }), 0);
    await reopenStreamOnSameSocket(listening.url, `${sessionCookie(listening.port)}=${TOKEN}`);

    const closed = listening.close().then(() => 'closed');
    listening = undefined;
    const timeout = new Promise((resolve) => setTimeout(resolve, 1000, 'timed out'));

    await expect(Promise.race([closed, timeout])).resolves.toBe('closed');
  });
});
