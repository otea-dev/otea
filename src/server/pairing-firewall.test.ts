import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { choosePhoneTransport } from '../app/phone.ts';
import type { Project } from '../app/project.ts';
import { TAILNET_HOST } from '../app/tailscale-testing.ts';
import type { FirewallView } from '../core/firewall.ts';
import type { LanNetwork } from './lan-access.ts';
import type { PairingView } from './pairing.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// What the pairing dialog says about a firewall on Linux: the real port, and only what is known.

const DESK = '192.168.1.24';
const network: LanNetwork = {
  hosts: async () => ({ addresses: [DESK], names: [] }),
  listen: async () => async () => undefined,
};

describe('the firewall beside the pairing QR', () => {
  let project: Project;
  let server: OteaServer;
  let asked: number[];

  const view = async () => {
    const response = await server.app.request(
      '/p/memory-aaaaaa/api/lan',
      { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
    return (await response.json()) as PairingView;
  };
  const open = () =>
    server.app.request(
      '/p/memory-aaaaaa/api/lan/open',
      {
        method: 'POST',
        headers: {
          host: LOCAL_HOST,
          cookie: SESSION_COOKIE,
          origin: `http://${LOCAL_HOST}`,
          'content-type': 'application/json',
        },
        body: '{}',
      },
      { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
    );
  const start = (firewall?: (port: number) => FirewallView | null) => {
    project = memoryProject();
    server = createServer(project, {
      token: TOKEN,
      network,
      probe: async () => false,
      ...(firewall ? { firewall } : {}),
    });
  };

  beforeEach(() => {
    asked = [];
  });
  afterEach(async () => {
    await server.lan.close();
    server.close();
    project.db.close();
  });

  it('carries what it knows, for the port the server listens on, once the network is open', async () => {
    start((port) => {
      asked.push(port);
      return { port, ufw: true, firewalld: false };
    });
    await open();
    const shown = await view();
    expect(shown.firewall).toEqual({ port: asked.at(-1), ufw: true, firewalld: false });
    expect(shown.firewall?.port).toBe(Number(new URL(shown.urls[0] as string).port));
  });

  it('says nothing while the network is closed, or without something to say', async () => {
    start((port) => ({ port, ufw: false, firewalld: false }));
    expect((await view()).firewall).toBeNull();
    server.close();
    project.db.close();
    start();
    await open();
    expect((await view()).firewall).toBeNull();
  });

  it('says nothing over Tailscale, which no firewall of this computer holds back', async () => {
    start((port) => ({ port, ufw: true, firewalld: false }));
    choosePhoneTransport(server.machine, { transport: 'tailscale', tailscaleHost: TAILNET_HOST });
    expect((await view()).firewall).toBeNull();
  });
});
