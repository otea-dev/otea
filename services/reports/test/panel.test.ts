import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { HOST, service } from './owner.ts';

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 7)]);

type Json = Record<string, never>;

// The panel with its owner signed in.
async function panel() {
  const world = service();
  await world.enter();
  const { github, worker, raw } = world;
  const call = async (path: string, body?: unknown) => {
    const response = await raw(`/admin/api/${path}`, { body });
    return { status: response.status, body: (await response.json()) as Json };
  };

  const invite = async (name: string) =>
    (await call('invitations', { name })).body as unknown as { id: number; code: string };
  // The person's side of the service, on any host.
  const person = async (code: string, body?: unknown, path = '/v1/reports') => {
    const response = await worker.fetch(
      new Request(`https://reports.example${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${code}`,
          'idempotency-key': `key-of-the-client-${github.issues.length}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      world.env,
    );
    return { status: response.status, body: (await response.json()) as Json };
  };
  const seenBy = async (code: string) =>
    ((await person(code)).body as unknown as { reports: Record<string, unknown>[] }).reports;

  // One report of Ana's, number 1.
  const reported = async (body: Record<string, unknown> = { kind: 'comment', text: 'Hola' }) => {
    const { code } = await invite('Ana');
    expect((await person(code, body)).status).toBe(201);
    return code;
  };
  const open = async (number = 1) =>
    (await call(`reports/${number}`)).body as unknown as {
      report: {
        seen: string;
        standing: unknown;
        facts: unknown;
        pictures: { path: string; marks: string }[];
      };
      versions: string[];
    };
  const save = async (state: string, version = '', reply = '', seen?: string) =>
    call('reports/1', { state, version, reply, seen: seen ?? (await open()).report.seen });

  return { ...world, call, invite, person, seenBy, reported, open, save };
}

describe('what the panel answers', () => {
  it('writes only from its own page, as JSON, by POST', async () => {
    const { raw, sqlite, github } = await panel();
    const body = { name: 'Eva' };
    const tries: [Record<string, unknown>, number][] = [
      [{ headers: { origin: 'https://evil.example' } }, 403],
      [{ headers: { origin: 'null' } }, 403],
      [{ headers: { origin: `http://${HOST}` } }, 403],
      [{ headers: { 'content-type': 'text/plain' } }, 415],
      [{ headers: { 'content-type': 'application/x-www-form-urlencoded' } }, 415],
      [{ method: 'PUT' }, 405],
      [{ method: 'DELETE' }, 405],
      [{ method: 'OPTIONS' }, 405],
    ];
    for (const [how, status] of tries) {
      // Refused before the session is looked at: the same without one, and on the auth routes.
      for (const path of ['/admin/api/invitations', '/admin/auth/sign-in/options']) {
        for (const without of [{}, { cookie: null }]) {
          const response = await raw(path, { body, ...how, ...without });
          expect([path, how, response.status]).toEqual([path, how, status]);
          expect(response.headers.get('access-control-allow-origin')).toBeNull();
        }
      }
    }
    // No origin at all.
    const bare = await raw('/admin/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    expect(bare.status).toBe(403);
    expect(sqlite.prepare('SELECT * FROM invitations').all()).toEqual([]);
    expect(github.calls).toEqual([]);
  });

  it('sends its headers with the page, the files, the API and the refusals', async () => {
    const { raw } = await panel();
    for (const path of ['/admin', '/admin/app.css', '/admin/api/invitations', '/admin/nothing']) {
      for (const without of [{}, { cookie: null }]) {
        const response = await raw(path, without);
        const csp = response.headers.get('content-security-policy') ?? '';
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("default-src 'none'");
        expect(csp).not.toContain('unsafe');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        if (path.includes('/api/')) expect(response.headers.get('cache-control')).toBe('no-store');
      }
    }
  });

  it('serves pages that load only their own files, each of which is there', async () => {
    const { raw } = await panel();
    const page =
      (await (await raw('/admin/comentarios/7')).text()) +
      (await (await raw('/admin', { cookie: null })).text());
    expect(page).not.toMatch(/<script(?![^>]*src=)|<style|\son\w+=|\sstyle=/);
    const css = await (await raw('/admin/app.css')).text();
    // Every module, and what each one brings in.
    let js = '';
    for (const file of readdirSync(new URL('../admin-ui/', import.meta.url))) {
      if (file.endsWith('.js')) js += await (await raw(`/admin/${file}`)).text();
    }
    const referred = [
      ...page.matchAll(/(?:href|src)="(\/admin\/[^"]+\.\w+)"/g),
      ...css.matchAll(/url\("([^"]+)"\)/g),
      ...js.matchAll(/from '\.\/([^']+)'/g),
    ].map(([, name]) => (name?.startsWith('/') ? name : `/admin/${name}`));
    expect(referred.length).toBeGreaterThan(8);
    for (const path of referred) {
      expect(existsSync(new URL(`../admin-ui/${path.slice(7)}`, import.meta.url))).toBe(true);
      expect([path, (await raw(path)).status]).toEqual([path, 200]);
    }
  });

  it('sends the root of its host to the site, and of no other', async () => {
    const { raw } = await panel();
    const response = await raw('/', { cookie: null });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://otea.lartweib.com/');
    expect((await raw('/', { cookie: null, host: 'reports.example' })).status).toBe(404);
  });

  it('logs a failure by its kind, never with what its message carries', async () => {
    const { reported, call, sqlite, github, env, owner } = await panel();
    const code = await reported();
    const hash = (
      sqlite.prepare('SELECT code_hash FROM invitations').get() as { code_hash: string }
    ).code_hash;
    const token = owner.cookie?.split('=')[1] as string;
    const message = `MARKER ${code} ${hash} ${token}`;
    const spies = (['log', 'error', 'warn', 'info'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const said = () => spies.flatMap((spy) => spy.mock.calls.flat()).join('\n');

    github.broken.message = message;
    expect((await call('reports')).status).toBe(503);
    expect(said()).toContain('github_failed');

    env.DB.prepare = () => {
      throw new Error(message);
    };
    expect((await call('reports')).status).toBe(500);
    expect((await call('invitations', { name: 'Eva' })).status).toBe(500);
    expect(said()).toContain('"event":"failed"');

    const all = said();
    for (const spy of spies) spy.mockRestore();
    for (const secret of ['MARKER', code, code.replaceAll('-', ''), hash, token, HOST]) {
      expect(all).not.toContain(secret);
    }
  });
});

describe('the comments', () => {
  it('reads back what a person sent, whatever it looks like', async () => {
    const { reported, call, open } = await panel();
    const text = [
      '<img src=x onerror=alert(1)> @someone closes #1',
      '```text',
      '## Imágenes',
      '![Imagen 1: toca para verla](https://github.com/a/b/blob/main/pictures/2026/x.png?raw=true)',
      '```',
      '| Sistema | `falso` |',
    ].join('\n');
    await reported({
      kind: 'bug',
      text,
      from: 'phone',
      platform: 'ios',
      data: { version: '0.36.0', system: 'iOS | 19', errors: ['TypeError: x'] },
      pictures: [{ data: PNG.toString('base64'), marks: [{ number: 1, text: 'Este botón' }] }],
    });

    const { report } = await open();
    expect(report).toMatchObject({
      title: '<img src=x onerror=alert(1)> @someone closes #1',
      kind: 'bug',
      person: 'Ana',
      platform: 'ios',
      from: 'phone',
      otea: '0.36.0',
      system: 'iOS ¦ 19',
      text,
      errors: 'TypeError: x',
      url: 'https://github.com/someone/inbox/issues/1',
      standing: { state: 'received' },
    });
    expect(report.pictures).toHaveLength(1);
    expect(report.pictures[0]).toMatchObject({
      marks: '1. Este botón',
      path: expect.stringMatching(/^pictures\/\d{4}\/[0-9a-f-]{36}-1\.png$/),
    });
    expect((await call('reports')).body).toMatchObject({
      reports: [{ number: 1, person: 'Ana', kind: 'bug', pictures: 1 }],
      more: false,
    });
  });

  it('lists every invitation’s, and reads and writes no other issue', async () => {
    const { reported, invite, person, call, github } = await panel();
    await reported();
    const bruno = await invite('Bruno');
    await person(bruno.code, { kind: 'question', text: '¿Y ahora?' });
    github.issues.push({
      number: 9,
      title: 'internal',
      body: 'not of the service',
      labels: [],
      state: 'OPEN',
      stateReason: null,
      milestone: null,
      comments: [],
    });

    const list = (await call('reports')).body as unknown as { reports: { person: string }[] };
    expect(list.reports.map((each) => each.person).sort()).toEqual(['Ana', 'Bruno']);
    expect((await call('reports/9')).status).toBe(404);
    expect((await call('reports/9', { state: 'done', seen: 'x' })).status).toBe(404);
    expect(github.issues.at(-1)?.state).toBe('OPEN');
  });

  it('saves each state so that the person reads the same, and keeps what is not its own', async () => {
    const { reported, save, seenBy, github } = await panel();
    const code = await reported();
    const issue = github.issues[0] as (typeof github.issues)[number];
    issue.labels.push('prioridad', 'para:soon');
    issue.comments.push('internal: look at this');
    const own = ['comentario', 'de:Ana', 'prioridad', 'para:soon'];

    const steps: [string, string, string, Record<string, string>][] = [
      ['in_progress', '', '', { state: 'in_progress' }],
      ['in_progress', 'v0.38.0', 'Ya la armo', { state: 'in_progress', version: '0.38.0' }],
      ['in_progress', '0.37.0', 'Ya la armo', { state: 'in_progress', version: '0.37.0' }],
      ['done', '0.37.0', 'Ya está', { state: 'done', version: '0.37.0' }],
      ['done', '0.36.1', 'Ya está', { state: 'done', version: '0.36.1' }],
      ['not_planned', '', 'No encaja', { state: 'not_planned' }],
      ['done', '', 'Al final sí', { state: 'done' }],
      ['received', '', '', { state: 'received' }],
      ['not_planned', '', 'No', { state: 'not_planned' }],
      ['in_progress', '', 'Otra vez', { state: 'in_progress' }],
    ];
    for (const [state, version, reply, expected] of steps) {
      const saved = await save(state, version, reply);
      expect(saved.status).toBe(200);
      const read = { ...expected, ...(reply ? { reply } : {}) };
      expect((saved.body as unknown as { report: { standing: unknown } }).report.standing).toEqual(
        read,
      );
      expect(await seenBy(code)).toEqual([{ number: 1, title: 'Hola', ...read }]);
      expect(issue.labels).toEqual(expect.arrayContaining(own));
    }
    expect(issue.comments[0]).toBe('internal: look at this');
  });

  it('posts an answer only when it changed', async () => {
    const { reported, save, github } = await panel();
    await reported();
    await save('received', '', 'Lo miro');
    await save('in_progress', '', 'Lo miro');
    await save('in_progress', '0.38.0', '  Lo miro  ');
    expect(github.issues[0]?.comments).toEqual(['Respuesta: Lo miro']);
  });

  it('wins over a milestone set in GitHub, and leaves one that says the same', async () => {
    const { reported, save, seenBy, github, open } = await panel();
    const code = await reported();
    const issue = github.issues[0] as (typeof github.issues)[number];
    issue.milestone = '0.40.0';
    expect((await open()).report.standing).toEqual({ state: 'in_progress', version: '0.40.0' });

    await save('in_progress', '0.40.0', 'Sí');
    expect(issue.milestone).toBe('0.40.0');
    await save('in_progress', '0.38.0', 'Sí');
    expect(await seenBy(code)).toMatchObject([{ state: 'in_progress', version: '0.38.0' }]);
    issue.milestone = 'v0.41.0';
    await save('received', '', 'Sí');
    expect(await seenBy(code)).toMatchObject([{ state: 'received' }]);
    issue.milestone = 'Ideas';
    await save('done', '0.39.0', 'Sí');
    expect(issue.milestone).toBe('Ideas');
    expect(await seenBy(code)).toMatchObject([{ state: 'done', version: '0.39.0' }]);
    expect((await open()).versions).toContain('0.39.0');
  });

  it('asks a reason for «No se hará», a whole version and an answer of 500 at most', async () => {
    const { reported, save, github } = await panel();
    await reported();
    for (const [state, version, reply, error] of [
      ['not_planned', '', '', 'reason_needed'],
      ['done', '0.38', '', 'bad_version'],
      ['in_progress', 'soon', '', 'bad_version'],
      ['received', '', 'a'.repeat(501), 'reply_too_long'],
    ] as const) {
      expect(await save(state, version, reply)).toEqual({ status: 400, body: { error } });
    }
    expect((await save('received', '', 'a'.repeat(500))).status).toBe(200);
    expect(github.issues[0]).toMatchObject({ state: 'OPEN', labels: ['comentario', 'de:Ana'] });
  });

  it('previews with the service’s own reading, without touching GitHub', async () => {
    const { reported, open, call, save, github } = await panel();
    await reported();
    await save('received', '', 'Antes');
    github.issues[0]?.comments.push('internal secret');
    const { report } = await open();
    expect(JSON.stringify(report)).not.toContain('internal secret');
    const before = github.calls.length;
    const draft = { state: 'done', version: '0.38.0', reply: 'Lista' };
    expect((await call('preview', { facts: report.facts, draft })).body).toEqual({
      standing: { state: 'done', version: '0.38.0', reply: 'Lista' },
    });
    expect(github.calls).toHaveLength(before);
    expect((await call('preview', { facts: null, draft })).status).toBe(400);
  });

  it('refuses a save over an issue that changed since it was read', async () => {
    const { reported, open, save, github } = await panel();
    await reported();
    const { seen } = (await open()).report;
    const issue = github.issues[0] as (typeof github.issues)[number];
    issue.labels.push('en curso');
    const writes = () => github.calls.filter((call) => /^(POST|PATCH|DELETE) \/repos/.test(call));
    const before = writes().length;

    const refused = await save('done', '0.38.0', 'Lista', seen);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      error: 'stale',
      report: { standing: { state: 'in_progress' } },
    });
    expect(writes()).toHaveLength(before);
    expect(issue.comments).toEqual([]);
  });

  it('says what was done when a step fails after another, and finishes on the next try', async () => {
    const { reported, save, seenBy, github } = await panel();
    const code = await reported();
    github.faults.push('update');
    const failed = await save('done', '0.38.0', 'Lista');
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({
      error: 'partial',
      done: [{ do: 'reply' }, { do: 'add_label', name: 'listo:0.38.0' }],
      failed: { do: 'patch' },
      uncertain: true,
      report: { standing: { state: 'received', reply: 'Lista' } },
    });
    expect((await save('done', '0.38.0', 'Lista')).status).toBe(200);
    expect(github.issues[0]?.comments).toEqual(['Respuesta: Lista']);
    expect(await seenBy(code)).toMatchObject([{ state: 'done', version: '0.38.0' }]);
  });

  it('says it could not read how it stands when the step and the reading back both fail', async () => {
    const { reported, open, save, github } = await panel();
    await reported();
    const { seen } = (await open()).report;
    // The first step goes unanswered, and so does everything after it.
    github.broken.from = '/comments';
    const failed = await save('received', '', 'Lo miro', seen);
    expect(failed.status).toBe(502);
    expect(failed.body).toEqual({
      error: 'partial',
      done: [],
      failed: { do: 'reply' },
      uncertain: true,
      unread: true,
    });
  });

  it('lists from the labels and the database alone, saying nothing of pictures not counted', async () => {
    const { reported, call, sqlite, github } = await panel();
    await reported({
      kind: 'question',
      text: 'Mira',
      pictures: [{ data: PNG.toString('base64') }],
    });
    const list = async () =>
      (await call('reports')).body as unknown as { reports: Record<string, unknown>[] };

    expect((await list()).reports).toMatchObject([
      { kind: 'question', person: 'Ana', pictures: 1 },
    ]);
    expect(github.queries.at(-1)).not.toContain(' body milestone ');
    // One made before the count was kept.
    sqlite.exec('UPDATE reports SET pictures = NULL');
    expect((await list()).reports).toMatchObject([{ kind: 'question', pictures: null }]);
  });

  it('tells a change GitHub made but did not answer as what it reads', async () => {
    const { reported, save, github } = await panel();
    await reported();
    github.faults.push('update-lost');
    expect((await save('done')).body).toMatchObject({
      error: 'partial',
      uncertain: true,
      report: { standing: { state: 'done' } },
    });
  });

  it('serves a picture of a report, and nothing else of the repository', async () => {
    const { reported, open, raw, github } = await panel();
    await reported({
      kind: 'comment',
      text: 'Mira',
      pictures: [{ data: PNG.toString('base64') }],
    });
    const path = (await open()).report.pictures[0]?.path as string;

    const shown = await raw(`/admin/api/${path}`);
    expect(shown.status).toBe(200);
    expect(shown.headers.get('content-type')).toBe('image/png');
    expect(shown.headers.get('x-content-type-options')).toBe('nosniff');
    expect(shown.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await shown.arrayBuffer())).toEqual(PNG);

    github.files.set('secrets.png', PNG);
    github.files.set('pictures/2026/other.png', PNG);
    const before = github.calls.length;
    for (const bad of [
      'pictures/2026/other.png',
      'pictures/2026/../../secrets.png',
      'pictures/%2e%2e/secrets.png',
      'pictures/2026/..%2f..%2fsecrets.png',
      path.replace('.png', '.svg'),
      `${path}/more`,
      path.replace('-1.png', '-4.png'),
    ]) {
      expect([bad, (await raw(`/admin/api/${bad}`)).status]).toEqual([bad, 404]);
    }
    expect(github.calls).toHaveLength(before);
    expect((await raw(`/admin/api/${path.replace('-1.png', '-2.png')}`)).status).toBe(404);
  });
});

describe('invitations from the panel', () => {
  it('makes one whose code works, shows its use, and revokes it', async () => {
    const { call, invite, person, sqlite } = await panel();
    const made = await invite('Ana Pérez');
    const listed = async () =>
      ((await call('invitations')).body as unknown as { invitations: unknown[] }).invitations;
    expect(await listed()).toMatchObject([{ name: 'Ana Pérez', lastUsedAt: null, comments: 0 }]);

    expect((await person(made.code, undefined, '/v1/invitation')).body).toEqual({
      active: true,
      name: 'Ana Pérez',
    });
    await person(made.code, { kind: 'comment', text: 'Hola' });
    expect(await listed()).toMatchObject([{ lastUsedAt: expect.any(Number), comments: 1 }]);
    const everything = JSON.stringify(await listed());
    expect(everything).not.toContain(made.code.slice(0, 9));
    expect(everything).not.toContain('hash');

    expect(await call(`invitations/${made.id}/revoke`, {})).toEqual({
      status: 200,
      body: { name: 'Ana Pérez' },
    });
    expect((await person(made.code)).body).toEqual({ error: 'code_revoked' });
    expect((await call(`invitations/${made.id}/revoke`, {})).status).toBe(404);
    expect(sqlite.prepare('SELECT revoked_at FROM invitations').get()).toMatchObject({
      revoked_at: expect.any(Number),
    });
  });

  it('keeps the name rule of admin.ts', async () => {
    const { call, sqlite } = await panel();
    for (const name of ["x'); DROP TABLE invitations;--", '@someone', 'a,b', '', 7]) {
      expect(await call('invitations', { name })).toEqual({
        status: 400,
        body: { error: 'bad_name' },
      });
    }
    expect(sqlite.prepare('SELECT * FROM invitations').all()).toEqual([]);
  });
});
