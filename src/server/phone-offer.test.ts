import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listDevices, pairDevice } from '../app/devices.ts';
import { choosePhoneTransport } from '../app/phone.ts';
import type { Project } from '../app/project.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// The desk reads what decides whether to tell the person there is a phone from the assistant's
// answer (`phone`), and that answer follows what pairs, revokes and changes the transport: an open
// desk is told to read it again, so it never keeps offering a phone that is paired or promising
// notices over a network that cannot send them.
describe('the phone offer on the desk’s assistant route', () => {
  let project: Project;
  let server: OteaServer;

  beforeEach(() => {
    project = memoryProject();
    server = createServer(project, { token: TOKEN, pollIntervalMs: 20 });
  });
  afterEach(() => {
    server.close();
    project.db.close();
  });

  const desk = (path: string, method = 'GET', body?: unknown) =>
    Promise.resolve(
      server.app.request(path, {
        method,
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          origin: `http://${LOCAL_HOST}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const offer = async () =>
    ((await (await desk('/p/memory-aaaaaa/api/assistant')).json()) as { phone: unknown }).phone;

  it('says no phone is paired, then paired once one is, then not paired once it is revoked', async () => {
    expect(await offer()).toEqual({ paired: false, taken: false, notices: false });

    const { device } = pairDevice(server.machine, 'Pixel · Chrome');
    // Paired: nothing else is said (and none of it is read).
    expect(await offer()).toEqual({ paired: true });

    const revoked = await desk(`/p/memory-aaaaaa/api/devices/${device.id}/revoke`, 'POST', {});
    expect(revoked.status).toBe(200);
    expect(listDevices(server.machine)).toHaveLength(0);
    expect(await offer()).toEqual({ paired: false, taken: false, notices: false });
  });

  it('tells an open desk to read it again when the transport changes', async () => {
    choosePhoneTransport(server.machine, { transport: 'tailscale', tailscaleHost: 'pc.ts.net' });
    expect(await offer()).toMatchObject({ notices: true });

    const stream = await desk('/p/memory-aaaaaa/api/stream');
    const reader = stream.body?.getReader();
    let received = '';
    const pump = (async () => {
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
        if (done) return;
        received += decoder.decode(value, { stream: true });
      }
    })();
    const until = async (text: string) => {
      for (let waited = 0; waited < 3_000 && !received.includes(text); waited += 20)
        await new Promise((resolve) => setTimeout(resolve, 20));
    };
    await until('event: ready');
    const before = received.split('event: change').length;

    const changed = await desk('/p/memory-aaaaaa/api/phone', 'POST', { transport: 'lan' });
    expect(changed.status).toBe(200);
    await until('event: change');

    expect(received.split('event: change').length).toBeGreaterThan(before);
    expect(await offer()).toMatchObject({ notices: false });
    await reader?.cancel();
    await pump.catch(() => undefined);
  });
});
