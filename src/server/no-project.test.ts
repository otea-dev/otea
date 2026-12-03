import { afterEach, describe, expect, it } from 'vitest';
import { openProjects } from './hub.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, TOKEN } from './testing.ts';

// Round rc13 (n2, n6, u2, u4, u8): the first page of a desk opened before `otea init` was a plain
// English line, unstyled. It is a page in the person's language that says what to do next.

describe('the desk before the first project', () => {
  let server: OteaServer;
  afterEach(() => server.close());

  const open = async (language?: string) => {
    server = createServer(openProjects(), { token: TOKEN });
    return server.app.request('/', {
      headers: {
        host: LOCAL_HOST,
        accept: 'text/html',
        ...(language === undefined ? {} : { 'accept-language': language }),
      },
    });
  };

  it('is a styled page in Spanish for a Spanish browser, with the command to run next', async () => {
    const response = await open('es-AR,es;q=0.9,en;q=0.5');
    const html = await response.text();

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(html).toContain('<html lang="es">');
    expect(html).toContain('<style>');
    expect(html).toContain('<code>otea start</code>');
    expect(html).toMatch(/todavía no tiene ningún proyecto/i);
  });

  it('says the same in English otherwise', async () => {
    const html = await (await open('en-US')).text();

    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<code>otea start</code>');
    expect(html).toMatch(/has no project yet/i);
  });

  it('keeps a plain answer for what does not ask for a page', async () => {
    server = createServer(openProjects(), { token: TOKEN });
    const response = await server.app.request('/', { headers: { host: LOCAL_HOST } });

    expect(response.status).toBe(404);
    expect(await response.text()).toContain('otea start');
  });
});
