import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lanAddresses } from '../server/lan.ts';
import { signInByLink } from '../server/signin-links.ts';
import { type Cli, cliAt, removeOnceReleased, tempGitRepo } from './testing.ts';

describe('devices', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let interrupt: AbortController;
  let otea: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    otea = cliAt(repo.dir, {}, interrupt.signal);
    await otea('init', '--local');
  });

  afterEach(async () => {
    interrupt.abort();
    await removeOnceReleased(repo.dir);
  });

  it('lists none before any device pairs', async () => {
    expect((await otea('devices', 'list')).out).toBe('No paired devices\n');
    expect(JSON.parse((await otea('devices', 'list', '--json')).out)).toEqual([]);
  });

  it('refuses to revoke a device that is not paired', async () => {
    const { code, err } = await otea('devices', 'revoke', 'abcd1234');

    expect(code).toBe(3);
    expect(err).toContain('No paired device abcd1234');
  });

  it('lists the browsers signed in and closes one, while otea serve runs', async () => {
    const served = await otea('serve', '--port', '0', '--no-open', '--json');
    const page = new URL(JSON.parse(served.out).url);
    const cookie = await signInByLink(
      page.origin,
      process.env.OTEA_HOME as string,
      'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0',
    );
    const signedIn = async () => {
      const response = await fetch(`${page.origin}/api/session`, { headers: { cookie } });
      return ((await response.json()) as { canConfigure: boolean }).canConfigure;
    };
    const [session] = JSON.parse((await otea('devices', 'browsers', '--json')).out);

    expect(await signedIn()).toBe(true);
    expect((await otea('devices', 'browsers')).out).toMatch(
      new RegExp(`^${session.id} {2}Chrome · Windows {2}signed in \\d{4}-\\d\\d-\\d\\d `),
    );

    const closed = await otea('devices', 'revoke', session.id);

    expect(closed.out).toBe(`Closed ${session.id}: that browser is signed out\n`);
    expect(await signedIn()).toBe(false);
    expect((await otea('devices', 'browsers')).out).toBe('No browser is signed in\n');
    expect((await otea('devices', 'revoke', session.id)).code).toBe(3);
  });

  it("closes nothing when asked to revoke the desktop app's session", async () => {
    const served = await otea('serve', '--port', '0', '--no-open', '--json');
    const cookie = await signInByLink(
      new URL(JSON.parse(served.out).url).origin,
      process.env.OTEA_HOME as string,
      'OteaApp/1.0.0 (win32)',
      { as: 'app', instance: 'this-build' },
    );
    const listed = JSON.parse((await otea('devices', 'browsers', '--json')).out);
    const app = listed.find((one: { browser: string }) => one.browser === 'app');

    const asked = await otea('devices', 'revoke', app.id);

    expect(asked.code).not.toBe(0);
    expect(asked.err).toContain(
      'while it is in use here, or until 30 days unused; nothing was closed',
    );
    expect((await otea('devices', 'browsers')).out).toContain('Desktop app');
    expect(cookie).toContain(app.id);
  });

  const lan = lanAddresses()[0];

  it('prints the LAN address and a pairing code with --lan', async () => {
    const { code, out } = await otea('serve', '--port', '0', '--no-open', '--lan', '--json');
    const data = JSON.parse(out);

    expect(code).toBe(0);
    expect(data.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/p\/[a-z0-9-]+\/$/);
    if (lan === undefined) {
      expect(data.phone).toEqual({ transport: 'lan', urls: [] });
      return;
    }
    const byIp = `http://${lan}:${new URL(data.url).port}`;
    expect(data.phone.urls).toContain(byIp);
    expect(data.phone.pairingUrl).toBe(`${data.phone.urls[0]}/pair#code=${data.phone.code}`);
    // With a .local name first, the same link by IP comes along for phones that cannot resolve it.
    if (data.phone.urls[0] !== byIp) {
      expect(data.phone.urls[0]).toMatch(/^http:\/\/[a-z0-9-]+\.local:\d+$/);
      expect(data.phone.byAddress).toBe(`${byIp}/pair#code=${data.phone.code}`);
    }
  });

  it.skipIf(lan === undefined)('pairs a phone over the LAN, lists it and revokes it', async () => {
    const { out } = await otea('serve', '--port', '0', '--no-open', '--lan', '--json');
    const { phone: served } = JSON.parse(out);
    const base = `http://${lan}:${new URL(JSON.parse(out).url).port}`;
    const paired = await fetch(`${base}/api/pair`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ code: served.code, name: 'Pixel · Chrome' }),
    });
    const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    // One pairing opens every project: this one's page is under its own path.
    const page = new URL(JSON.parse(out).url).pathname;
    const items = () => fetch(`${base}${page}api/items`, { headers: { cookie } });

    expect(paired.status).toBe(201);
    expect((await items()).status).toBe(200);
    const [device] = JSON.parse((await otea('devices', 'list', '--json')).out);
    expect(device).toMatchObject({ name: 'Pixel · Chrome' });
    expect((await otea('devices', 'list')).out).toMatch(
      new RegExp(
        `^${device.id} {2}Pixel · Chrome {2}paired \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC {2}last seen \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC `,
      ),
    );

    const revoked = await otea('devices', 'revoke', device.id);

    expect(revoked.out).toBe(`Revoked ${device.id} (Pixel · Chrome)\n`);
    expect((await items()).status).toBe(401);
  });
});
