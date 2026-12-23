import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../app/project.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, request, SESSION_COOKIE, TOKEN } from './testing.ts';

const OWN_SESSION =
  /^otea_session_4400=b[0-9a-f]{12}\.[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Strict$/;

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
      // A session of the browser's own, never the key.
      expect(response.headers.get('set-cookie')).toMatch(OWN_SESSION);
      expect(response.headers.get('set-cookie')).not.toContain(TOKEN);
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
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
