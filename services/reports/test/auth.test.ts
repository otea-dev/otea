// Who gets into the panel: a passkey, registered with a one-use code, and the session it opens.

import { describe, expect, it, vi } from 'vitest';
import { admin } from '../admin.ts';
import { authenticator } from './authenticator.ts';
import { HOST, ORIGIN, service } from './owner.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type World = ReturnType<typeof service>;

const count = (world: World, table: 'passkeys' | 'sessions') =>
  (world.sqlite.prepare(`SELECT COUNT(*) AS many FROM ${table}`).get() as { many: number }).many;

// What only the signed-in owner is given.
const PRIVATE = [
  '/admin/app.js',
  '/admin/dom.js',
  '/admin/logic.js',
  '/admin/list.js',
  '/admin/report.js',
  '/admin/invitations.js',
  '/admin/access.js',
  '/admin/api/reports',
  '/admin/api/reports/1',
  '/admin/api/invitations',
  '/admin/api/pictures/2026/x.png',
  '/admin/auth/passkeys',
  '/admin/index.html',
  '/admin/signin.html',
  '/admin/nothing',
];
const PAGES = ['/admin', '/admin/', '/admin/invitaciones', '/admin/comentarios/1'];
const WRITES = [
  '/admin/api/invitations',
  '/admin/api/invitations/1/revoke',
  '/admin/api/reports/1',
  '/admin/api/preview',
  '/admin/auth/check/options',
  '/admin/auth/check/verify',
  '/admin/auth/add/options',
  '/admin/auth/add/verify',
  '/admin/auth/remove',
];

// Every address of the panel, asked with this cookie: nothing of the owner's comes out.
async function assertShut(world: World, cookie: string | null) {
  for (const path of PRIVATE) {
    const response = await world.raw(path, { cookie });
    expect([path, response.status]).toEqual([path, 401]);
  }
  for (const path of PAGES) {
    const page = await (await world.raw(path, { cookie })).text();
    expect([path, page.includes('/admin/signin.js')]).toEqual([path, true]);
    expect(page).not.toContain('app.js');
  }
  for (const path of WRITES) {
    const response = await world.raw(path, { cookie, body: { name: 'Eva' } });
    expect([path, response.status]).toEqual([path, 401]);
  }
}

describe('the setup code', () => {
  it('is closed by default: with no passkey and no code nothing opens', async () => {
    const world = service();
    await assertShut(world, null);
    await assertShut(world, `__Host-otea-panel=${'a'.repeat(43)}`);
    const passkey = world.device();
    const refused = await world.setup(passkey, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23');
    expect(refused.status).toBe(401);
    expect((await world.signIn(passkey)).status).toBe(401);
    expect(count(world, 'passkeys')).toBe(0);
    expect(world.sqlite.prepare('SELECT * FROM invitations').all()).toEqual([]);
  });

  it('registers one passkey and signs it in, however it is typed, and is then used up', async () => {
    const world = service();
    const code = await world.accessCode();
    expect(code.replaceAll('-', '')).toHaveLength(26);
    const kept = world.sqlite.prepare('SELECT * FROM access_code').get() as object;
    expect(JSON.stringify(kept)).not.toContain(code.replaceAll('-', ''));

    const passkey = world.device();
    const entered = await world.setup(passkey, ` ${code.toLowerCase().replaceAll('-', ' ')} `);
    expect(entered.status).toBe(200);
    expect(entered.set).toMatch(
      /^__Host-otea-panel=[\w-]{43}; Path=\/; Max-Age=7776000; Secure; HttpOnly; SameSite=Strict$/,
    );
    expect((await world.raw('/admin/app.js', { cookie: entered.cookie })).status).toBe(200);
    const token = entered.cookie?.split('=')[1] as string;
    expect(JSON.stringify(world.sqlite.prepare('SELECT * FROM sessions').all())).not.toContain(
      token,
    );

    expect((await world.setup(world.device(), code)).status).toBe(401);
    expect(count(world, 'passkeys')).toBe(1);
  });

  it('is refused when wrong, expired or replaced, and a failed registration leaves it', async () => {
    const world = service();
    const passkey = world.device();
    const first = await world.accessCode();
    const wrong = `${first.slice(0, -1)}${first.endsWith('0') ? '1' : '0'}`;
    expect((await world.setup(passkey, wrong)).status).toBe(401);
    const second = await world.accessCode();
    expect((await world.setup(passkey, first)).status).toBe(401);

    world.later(31 * MINUTE);
    expect((await world.setup(passkey, second)).status).toBe(401);
    expect(count(world, 'passkeys')).toBe(0);

    const third = await world.accessCode();
    world.later(-31 * MINUTE);
    const asked = await world.options('setup/options', { code: third });
    const elsewhere = passkey.register(asked, { origin: 'https://evil.example' });
    const failed = await world.auth('setup/verify', {
      body: { code: third, credential: elsewhere },
    });
    expect(failed.status).toBe(401);
    expect((await world.setup(passkey, third)).status).toBe(200);
  });

  it('expires between asking and answering', async () => {
    const world = service();
    const passkey = world.device();
    const code = await world.accessCode();
    world.later(29 * MINUTE);
    const asked = await world.options('setup/options', { code });
    world.later(2 * MINUTE);
    const late = await world.auth('setup/verify', {
      body: { code, credential: passkey.register(asked) },
    });
    expect([late.status, count(world, 'passkeys')]).toEqual([401, 0]);
  });

  it('lets one of two registrations at once through', async () => {
    const world = service();
    const code = await world.accessCode();
    const both = [world.device(), world.device()];
    const asked = await Promise.all(both.map(() => world.options('setup/options', { code })));
    const answers = await Promise.all(
      both.map((passkey, at) =>
        world.auth('setup/verify', {
          body: { code, credential: passkey.register(asked[at] as { challenge: string }) },
        }),
      ),
    );
    expect(answers.map((each) => each.status).sort()).toEqual([200, 401]);
    expect([count(world, 'passkeys'), count(world, 'sessions')]).toEqual([1, 1]);
  });

  it('is made by the command alone, and is the way back when every passkey is lost', async () => {
    const world = service();
    const lost = await world.enter();
    // As the README says for a panel that cannot be reached.
    world.sqlite.exec('DELETE FROM sessions; DELETE FROM passkeys');
    await assertShut(world, world.owner.cookie);
    expect((await world.signIn(lost)).status).toBe(401);

    const phone = world.device();
    const back = await world.setup(phone);
    expect(back.status).toBe(200);
    expect((await world.raw('/admin/app.js', { cookie: back.cookie })).status).toBe(200);
    expect((await world.signIn(phone)).status).toBe(200);
    expect((await world.signIn(lost)).status).toBe(401);
    await expect(
      admin(
        ['access-code', 'x'],
        async () => [],
        () => {},
      ),
    ).rejects.toThrow('Usage');
  });
});

describe('signing in', () => {
  it('opens a session for a registered passkey, and moves its counter', async () => {
    const world = service();
    const passkey = await world.enter();
    world.later(MINUTE);
    const entered = await world.signIn(passkey);
    expect(entered.status).toBe(200);
    expect((await world.raw('/admin/api/invitations', { cookie: entered.cookie })).status).toBe(
      200,
    );
    expect(
      world.sqlite.prepare('SELECT counter FROM passkeys WHERE id = ?').get(passkey.id),
    ).toEqual({ counter: 1 });
  });

  it('refuses every answer that is not the registered passkey’s to that question', async () => {
    const world = service();
    const passkey = await world.enter();
    expect((await world.signIn(passkey)).status).toBe(200);
    const stranger = world.device();
    const asked = () => world.options('sign-in/options');
    const refused = {
      'another origin': async () =>
        passkey.assert(await asked(), { origin: 'https://evil.example' }),
      'plain http': async () => passkey.assert(await asked(), { origin: `http://${HOST}` }),
      'another relying party': async () => passkey.assert(await asked(), { rpID: 'evil.example' }),
      'no user verification': async () => passkey.assert(await asked(), { userVerified: false }),
      'a counter gone back': async () => passkey.assert(await asked(), { count: 1 }),
      'an unknown passkey': async () => stranger.assert(await asked()),
      'another key under its id': async () => ({
        ...stranger.assert(await asked()),
        id: passkey.id,
        rawId: passkey.id,
      }),
      'no challenge of ours': async () => passkey.assert({ challenge: 'bWFkZS11cA' }),
      'a challenge to register': async () => {
        const code = await world.accessCode();
        return passkey.assert(await world.options('setup/options', { code }));
      },
      'a challenge to check again': async () =>
        passkey.assert(await world.options('check/options')),
      'a registration': async () => passkey.register(await asked()),
    };
    const before = count(world, 'sessions');
    for (const [why, credential] of Object.entries(refused)) {
      const response = await world.auth('sign-in/verify', {
        cookie: null,
        body: { credential: await credential() },
      });
      expect([why, response.status, response.set]).toEqual([why, 401, null]);
    }
    for (const credential of [undefined, 'x', {}, { response: { clientDataJSON: '!' } }]) {
      const response = await world.auth('sign-in/verify', { cookie: null, body: { credential } });
      expect(response.status).toBe(400);
    }
    expect(count(world, 'sessions')).toBe(before);
  });

  it('uses a challenge once, and for five minutes', async () => {
    const world = service();
    const passkey = await world.enter();
    // Many passkeys never count: only the challenge tells an answer sent twice.
    const credential = passkey.assert(await world.options('sign-in/options'), { count: 0 });
    const answer = () => world.auth('sign-in/verify', { cookie: null, body: { credential } });
    const both = await Promise.all([answer(), answer()]);
    expect(both.map((each) => each.status).sort()).toEqual([200, 401]);
    const again = await answer();
    expect([again.status, again.body, again.set]).toEqual([401, { error: 'bad_challenge' }, null]);
    expect(count(world, 'sessions')).toBe(2);

    const slow = passkey.assert(await world.options('sign-in/options'), { count: 0 });
    world.later(5 * MINUTE);
    const late = await world.auth('sign-in/verify', { cookie: null, body: { credential: slow } });
    expect([late.status, late.body]).toEqual([401, { error: 'bad_challenge' }]);
  });

  it('takes no challenge that was made up or changed', async () => {
    const world = service();
    const passkey = await world.enter();
    const { challenge } = await world.options('sign-in/options');
    const bytes = Buffer.from(challenge, 'base64url');
    // A later expiry, another nonce, another MAC.
    for (const at of [0, 23, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[at] = (changed[at] as number) ^ 1;
      const response = await world.auth('sign-in/verify', {
        cookie: null,
        body: { credential: passkey.assert({ challenge: changed.toString('base64url') }) },
      });
      expect([at, response.status, response.body]).toEqual([at, 401, { error: 'bad_challenge' }]);
    }
  });

  it('writes nothing for whoever proves nothing', async () => {
    const world = service();
    const passkey = await world.enter();
    const code = await world.accessCode();
    const rows = () =>
      (world.sqlite.prepare('SELECT total_changes() AS many').get() as { many: number }).many;
    const before = rows();
    const asked = await world.options('sign-in/options', {}, { cookie: null });
    const stranger = world.device();
    const junk = [stranger.assert(asked), { ...stranger.assert(asked), id: passkey.id }, {}];
    for (const credential of junk) {
      await world.auth('sign-in/verify', { cookie: null, body: { credential } });
    }
    await world.setup(stranger, 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23');
    const coded = await world.options('setup/options', { code }, { cookie: null });
    await world.auth('setup/verify', {
      cookie: null,
      body: { code, credential: stranger.register(coded, { origin: 'https://evil.example' }) },
    });
    await world.auth('sign-out', { cookie: `__Host-otea-panel=${'a'.repeat(43)}`, body: {} });
    expect(rows()).toBe(before);
  });

  it('counts each address before doing anything', async () => {
    const world = service();
    world.quota.signIn = 3;
    const from = (address: string) =>
      world.auth('sign-in/options', {
        body: {},
        headers: { 'cf-connecting-ip': address },
      });
    for (let n = 0; n < 3; n++) expect((await from('198.51.100.7')).status).toBe(200);
    expect((await from('198.51.100.7')).status).toBe(429);
    const guess = await world.auth('setup/options', {
      body: { code: await world.accessCode() },
      headers: { 'cf-connecting-ip': '198.51.100.7' },
    });
    expect(guess.status).toBe(429);
    expect((await from('198.51.100.8')).status).toBe(200);
  });
});

describe('a session', () => {
  it('shuts every address once it is ended on the server', async () => {
    const world = service();
    const passkey = await world.enter();
    const other = (await world.signIn(passkey)).cookie;
    const out = await world.auth('sign-out', { body: {} });
    expect(out.status).toBe(200);
    expect(out.set).toContain('Max-Age=0');
    await assertShut(world, world.owner.cookie);
    expect((await world.raw('/admin/api/invitations', { cookie: other })).status).toBe(200);
  });

  it('lasts 90 days from its last use, written at most once a day', async () => {
    const world = service();
    await world.enter();
    const use = async () => {
      const response = await world.raw('/admin/api/invitations');
      return [response.status, response.headers.has('set-cookie')];
    };
    const expiry = () => world.sqlite.prepare('SELECT expires_at FROM sessions').get();
    const first = expiry();
    world.later(DAY - MINUTE);
    expect(await use()).toEqual([200, false]);
    expect(expiry()).toEqual(first);
    world.later(2 * MINUTE);
    expect(await use()).toEqual([200, true]);
    expect(expiry()).not.toEqual(first);
    for (let n = 0; n < 3; n++) {
      world.later(89 * DAY);
      expect((await use())[0]).toBe(200);
    }
    world.later(90 * DAY);
    await assertShut(world, world.owner.cookie);
  });
});

describe('the passkeys', () => {
  it('takes another one only from a session that has just checked one', async () => {
    const world = service();
    const passkey = await world.enter();
    world.later(5 * MINUTE + 1);
    const phone = world.device();
    for (const path of ['add/options', 'add/verify', 'remove']) {
      const stale = await world.auth(path, { body: { id: passkey.id } });
      expect([path, stale.status, stale.body]).toEqual([path, 403, { error: 'check_required' }]);
    }
    expect((await world.check(world.device())).status).toBe(401);
    expect((await world.auth('add/options', { body: {} })).status).toBe(403);
    expect((await world.check(passkey)).status).toBe(200);
    expect((await world.add(phone)).status).toBe(200);

    const listed = (await world.auth('passkeys')).body as unknown as {
      passkeys: Record<string, unknown>[];
    };
    expect(listed.passkeys).toMatchObject([
      { id: passkey.id, name: 'Linux', current: true, lastUsedAt: expect.any(Number) },
      { id: phone.id, name: 'iPhone', current: false, lastUsedAt: null },
    ]);
    expect((await world.signIn(phone)).status).toBe(200);
  });

  it('registers with a challenge of the same session only', async () => {
    const world = service();
    const passkey = await world.enter();
    const other = (await world.signIn(passkey)).cookie;
    const phone = world.device();
    const theirs = await world.options('add/options', {}, { cookie: other });
    const crossed = await world.auth('add/verify', {
      body: { credential: phone.register(theirs) },
    });
    expect(crossed.status).toBe(401);
    const code = await world.accessCode();
    const setup = await world.options('setup/options', { code });
    const coded = await world.auth('add/verify', { body: { credential: phone.register(setup) } });
    expect(coded.status).toBe(401);
    expect(count(world, 'passkeys')).toBe(1);
  });

  it('checks again with a challenge of the same session only', async () => {
    const world = service();
    const passkey = await world.enter();
    const other = (await world.signIn(passkey)).cookie;
    world.later(6 * MINUTE);
    const theirs = await world.options('check/options', {}, { cookie: other });
    const crossed = await world.auth('check/verify', {
      body: { credential: passkey.assert(theirs) },
    });
    expect([crossed.status, crossed.body]).toEqual([401, { error: 'bad_challenge' }]);
    expect((await world.auth('add/options', { body: {} })).status).toBe(403);
  });

  it('adds nothing for a session that ended while it was adding', async () => {
    const world = service();
    await world.enter();
    const phone = world.device();
    const asked = await world.options('add/options');
    const [added] = await Promise.all([
      world.auth('add/verify', { body: { credential: phone.register(asked) } }),
      world.auth('sign-out', { body: {} }),
    ]);
    expect([added.status, added.body]).toEqual([401, { error: 'signed_out' }]);
    expect(count(world, 'passkeys')).toBe(1);
  });

  it('ends the sessions a removed passkey opened, and keeps the last one', async () => {
    const world = service();
    await world.enter();
    const phone = world.device();
    await world.add(phone);
    const theirs = (await world.signIn(phone)).cookie;

    const removed = await world.auth('remove', { body: { id: phone.id } });
    expect(removed.status).toBe(200);
    await assertShut(world, theirs);
    expect((await world.signIn(phone)).status).toBe(401);
    expect((await world.raw('/admin/api/invitations')).status).toBe(200);

    expect((await world.auth('remove', { body: { id: phone.id } })).status).toBe(404);
    const last = (await world.auth('passkeys')).body as unknown as { passkeys: { id: string }[] };
    const kept = await world.auth('remove', { body: { id: last.passkeys[0]?.id } });
    expect([kept.status, kept.body]).toEqual([409, { error: 'last_passkey' }]);
    expect([count(world, 'passkeys'), count(world, 'sessions')]).toEqual([1, 1]);
  });

  it('keeps one when two are removed at once', async () => {
    const world = service();
    const passkey = await world.enter();
    const phone = world.device();
    await world.add(phone);
    await Promise.all([passkey.id, phone.id].map((id) => world.auth('remove', { body: { id } })));
    expect(count(world, 'passkeys')).toBe(1);
  });
});

describe('where the panel is', () => {
  it('is nowhere without its host, and on no other', async () => {
    const world = service();
    await world.enter();
    const addresses = [...PAGES, ...PRIVATE, '/admin/signin.js', '/admin/passkey.js'];
    for (const path of addresses) {
      expect((await world.raw(path, { host: 'otea-reports.someone.workers.dev' })).status).toBe(
        404,
      );
    }
    const elsewhere = await world.raw('/admin/auth/sign-in/options', {
      body: {},
      host: 'reports.example',
      headers: { origin: 'https://reports.example' },
    });
    expect(elsewhere.status).toBe(404);
    for (const missing of [undefined, '']) {
      Object.assign(world.env, { ADMIN_HOST: missing });
      for (const path of addresses) expect((await world.raw(path)).status).toBe(404);
    }
  });

  it('is closed without its key, or with a short one', async () => {
    const world = service();
    await world.enter();
    for (const key of [undefined, '', 'k'.repeat(31)]) {
      Object.assign(world.env, { CHALLENGE_KEY: key });
      for (const path of [...PAGES, ...PRIVATE, '/admin/signin.js']) {
        expect([key, path, (await world.raw(path)).status]).toEqual([key, path, 404]);
      }
      const asked = await world.raw('/admin/auth/sign-in/options', { body: {}, cookie: null });
      expect(asked.status).toBe(404);
    }
    Object.assign(world.env, { CHALLENGE_KEY: 'k'.repeat(32) });
    expect((await world.raw('/admin')).status).toBe(200);
  });

  it('asks for TLS from then on with every answer of its host, and of no other', async () => {
    const world = service();
    const header = async (path: string, host?: string) =>
      (await world.raw(path, host ? { host } : {})).headers.get('strict-transport-security');
    for (const path of ['/', '/admin', '/admin/app.js', '/admin/signin.js', '/v1/reports', '/x']) {
      expect([path, await header(path)]).toEqual([path, 'max-age=31536000']);
      expect([path, await header(path, 'reports.example')]).toEqual([path, null]);
    }
  });

  it('gives anyone the sign-in page and its files, and nothing else', async () => {
    const world = service();
    for (const path of [
      '/admin/signin.js',
      '/admin/passkey.js',
      '/admin/app.css',
      '/admin/icon.svg',
      '/admin/fonts/newsreader.woff2',
    ]) {
      expect([path, (await world.raw(path)).status]).toEqual([path, 200]);
    }
    expect(world.served).toEqual([
      '/signin.js',
      '/passkey.js',
      '/app.css',
      '/icon.svg',
      '/fonts/newsreader.woff2',
    ]);
  });

  it('logs nothing while somebody gets in or is turned away', async () => {
    const spies = (['log', 'error', 'warn', 'info'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const world = service();
    const passkey = await world.enter();
    await world.setup(world.device(), 'nonsense');
    await world.signIn(authenticator({ rpID: HOST, origin: ORIGIN }));
    await world.signIn(passkey);
    await assertShut(world, null);
    const said = spies.flatMap((spy) => spy.mock.calls.flat());
    for (const spy of spies) spy.mockRestore();
    expect(said).toEqual([]);
  });
});
