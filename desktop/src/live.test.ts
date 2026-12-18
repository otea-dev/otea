import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseNotice, readSnapshot, sseEvents, sseMessages } from './live.ts';
import { readServeFile, readUiToken, sessionCookie, signInUrl } from './server.ts';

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
  // the session cookie the sign-in sets: a stand-in server that checks it, as the real one does.
  it('reads the items with the session cookie the server expects', async () => {
    const token = 'a'.repeat(43);
    let port = 0;
    const server = createServer((request, response) => {
      const signedIn = request.headers.cookie === `otea_session_${port}=${token}`;
      response.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
      response.end(signedIn ? '[]' : '{"error":{"code":"unauthorized"}}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    const base = `${origin}/p/web-k3x7qa`;
    try {
      const signal = new AbortController().signal;
      await expect(readSnapshot(base, sessionCookie(origin, token), signal)).resolves.toEqual({
        items: [],
        collections: [],
      });
      await expect(readSnapshot(base, '', signal)).rejects.toThrow('401');
    } finally {
      server.close();
    }
  });

  it("builds the sign-in link that lands on the project's page, as otea open does", () => {
    expect(signInUrl('http://127.0.0.1:4486', 'a+b', 'web-k3x7qa')).toBe(
      'http://127.0.0.1:4486/auth?token=a%2Bb&next=%2Fp%2Fweb-k3x7qa%2F',
    );
  });
});
