import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../app/project.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, request, SESSION_COOKIE, TOKEN } from './testing.ts';

describe('auth', () => {
  let project: Project;
  let server: OteaServer;

  const session = async (headers: Record<string, string> = {}) =>
    (
      await server.app.request('/p/memory-aaaaaa/api/session', {
        headers: { host: LOCAL_HOST, ...headers },
      })
    ).json();

  beforeEach(() => {
    project = memoryProject();
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  describe('GET /auth', () => {
    it('sets a strict http-only session cookie and redirects to the ui', async () => {
      const response = await request(server, `/auth?token=${TOKEN}`);

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/');
      expect(response.headers.get('set-cookie')).toBe(
        `otea_session_4400=${TOKEN}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict`,
      );
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    });

    // Closing the browser used to sign the person out (D-d6ea71): the cookie lives 30 days. The key
    // stays what decides: a cookie holding a key the server no longer has is refused however young.
    it('keeps the person signed in for 30 days, and still refuses a key it no longer has', async () => {
      const response = await request(server, `/auth?token=${TOKEN}`);
      expect(response.headers.get('set-cookie')).toMatch(/; Max-Age=2592000;/);

      const rotated = createServer(project, { token: 'r'.repeat(43) });
      expect(
        await (
          await rotated.app.request('/p/memory-aaaaaa/api/session', {
            headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
          })
        ).json(),
      ).toEqual({ canWrite: false, canManageDevices: false, canConfigure: false });
      rotated.close();
    });

    it.each(['/auth?token=wrong', '/auth', `/auth?token=${TOKEN}x`])(
      'rejects %s with 401 and sets no cookie',
      async (path) => {
        const response = await request(server, path);

        expect(response.status).toBe(401);
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(await response.text()).toContain('otea open');
      },
    );

    it('rejects every token when the server has none', async () => {
      const readOnly = createServer(project);

      expect((await request(readOnly, '/auth?token=')).status).toBe(401);
      readOnly.close();
    });
  });

  describe('GET /api/session', () => {
    it.each([
      ['no cookie', undefined, false],
      ['the session cookie', SESSION_COOKIE, true],
      ['a wrong cookie', 'otea_session_4400=wrong', false],
    ])('with %s: canWrite, canManageDevices and canConfigure are %s', async (_, cookie, can) => {
      expect(await session(cookie === undefined ? undefined : { cookie })).toEqual({
        canWrite: can,
        canManageDevices: can,
        canConfigure: can,
      });
    });
  });
});
