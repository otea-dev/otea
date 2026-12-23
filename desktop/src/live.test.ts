import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNotice, readSnapshot, sseEvents, sseMessages, watchItems } from './live.ts';
import { readServeFile, readUiToken } from './server.ts';

describe('sseEvents', () => {
  it('reads the event names of complete messages and keeps the unfinished rest', () => {
    expect(sseEvents('event: ready\ndata: \n\nevent: change\ndata: \n\nevent: cha')).toEqual({
      events: ['ready', 'change'],
      rest: 'event: cha',
    });
  });

  it('accepts CRLF line ends and skips messages without an event', () => {
    expect(sseEvents('data: x\r\n\r\nevent: change\r\n\r\n')).toEqual({
      events: ['change'],
      rest: '',
    });
  });
});

describe('sseMessages', () => {
  it('keeps each message’s data', () => {
    expect(sseMessages('event: notice\ndata: {"title":"Te toca"}\n\nevent: rea')).toEqual({
      messages: [{ event: 'notice', data: '{"title":"Te toca"}' }],
      rest: 'event: rea',
    });
  });
});

describe('parseNotice', () => {
  it('reads a notice the server sent the desktop app', () => {
    expect(
      parseNotice(
        '{"title":"Te toca","body":"T-1 · Ship","tag":"otea-item-T-1","url":"/#/i/T-1","item":"T-1"}',
      ),
    ).toEqual({ title: 'Te toca', body: 'T-1 · Ship', tag: 'otea-item-T-1', url: '/#/i/T-1' });
  });

  it("opens a project's place on this server", () => {
    expect(parseNotice('{"title":"x","body":"y","url":"/p/web-k3x7qa/#/i/T-1"}')?.url).toBe(
      '/p/web-k3x7qa/#/i/T-1',
    );
    expect(parseNotice('{"title":"x","body":"y","url":"/p/../#/"}')?.url).toBe('/#/');
  });

  it('opens only places in the app, and skips what does not read', () => {
    expect(parseNotice('{"title":"x","body":"y","url":"https://evil.example"}')?.url).toBe('/#/');
    expect(parseNotice('{"title":1}')).toBeUndefined();
    expect(parseNotice('nope')).toBeUndefined();
  });
});

describe('the serve files', () => {
  it('reads the port and the token otea serve leaves in the Otea home', () => {
    const dir = mkdtempSync(join(tmpdir(), 'otea-desktop-'));
    try {
      expect(readServeFile(dir)).toBeUndefined();
      expect(readUiToken(dir)).toBeUndefined();
      writeFileSync(join(dir, 'serve.json'), '{"port":4486,"pid":12}\n');
      writeFileSync(join(dir, 'ui-token'), `${'a'.repeat(43)}\n`);
      expect(readServeFile(dir)).toEqual({ port: 4486, pid: 12 });
      expect(readUiToken(dir)).toBe('a'.repeat(43));
      writeFileSync(join(dir, 'ui-token'), 'short\n');
      expect(readUiToken(dir)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  // The server answers its API to a signed-in browser only, so the tray and the notices read with
  // the app's session cookie: a stand-in server that checks it, as the real one does.
  it('reads the items with the session cookie the server expects', async () => {
    const cookie = 'otea_session_4486=b0123456789ab.secret';
    const server = createServer((request, response) => {
      const signedIn = request.headers.cookie === cookie;
      response.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
      response.end(signedIn ? '[]' : '{"error":{"code":"unauthorized"}}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/p/web-k3x7qa`;
    try {
      const signal = new AbortController().signal;
      await expect(readSnapshot(base, cookie, signal)).resolves.toEqual({
        items: [],
        collections: [],
      });
      await expect(readSnapshot(base, '', signal)).rejects.toThrow('401');
    } finally {
      server.close();
    }
  });
});

// Another program can have the server's port once the server is gone.
describe('the watch after the connection is lost', () => {
  const stand = async (status: number) => {
    let asked = 0;
    const server = createServer((_request, response) => {
      asked++;
      response.writeHead(status, { 'content-type': 'text/event-stream' });
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { base, asked: () => asked, close: () => server.close() };
  };

  it('sends nothing again until the server has shown it is this computer’s', async () => {
    const server = await stand(200);
    let ours = false;
    let tried = 0;
    const watch = watchItems(
      server.base,
      'otea_session_1=b0123456789ab.secret',
      { onSnapshot: () => {}, onConnection: () => {} },
      async () => {
        tried++;
        return ours;
      },
    );
    try {
      await expect.poll(() => tried, { timeout: 5000 }).toBeGreaterThan(1);
      expect(server.asked()).toBe(1);
      ours = true;
      await expect.poll(() => server.asked(), { timeout: 10_000 }).toBeGreaterThan(1);
    } finally {
      watch.close();
      server.close();
    }
  });

  it('says when the server no longer takes the session', async () => {
    const server = await stand(401);
    let refused = 0;
    const watch = watchItems(server.base, 'otea_session_1=b0123456789ab.secret', {
      onSnapshot: () => {},
      onConnection: () => {},
      onRefused: () => refused++,
    });
    try {
      await expect.poll(() => refused, { timeout: 5000 }).toBeGreaterThan(0);
    } finally {
      watch.close();
      server.close();
    }
  });
});
