// A real Otea server on a throwaway home, for the captures of the scenes (scripts/capture-*.mjs).
//
// It runs as its own process (node scripts/throwaway-desk.mjs <port> [<fake lan address>]) and writes one
// JSON line when it serves: { port, token }. It starts the same server `otea serve` does (the server's
// own modules, over the throwaway OTEA_HOME in its environment, never the person's own), but not through
// the command: `otea serve` prints a sign-in link, which is the person's and which Otea refuses to any
// process that stands below an agent's harness, so a capture run by an agent could not start one. Here the
// capture owns its server and its own key, and nothing of the person's is behind it.
//
// With a fake LAN address the local network is open on it, so the desk's «Pair a phone» shows a real
// pairing code and a real QR of `http://<that address>:<port>/pair#code=…`: an address of nobody's, so
// the film never carries this computer's own.
import { randomBytes } from 'node:crypto';
import { setGuideOn } from '../../src/app/guide-state.ts';
import { openMachine } from '../../src/app/machine.ts';
import { machineProjects } from '../../src/server/hub.ts';
import { listen } from '../../src/server/listen.ts';
import { createServer } from '../../src/server/server.ts';
import { assertOwnHome } from '../../test/own-home.ts';

const port = Number(process.argv[2] ?? 0);
const address = process.argv[3];
const PHONE_ADDRESS = '192.168.1.50';
assertOwnHome();

const token = randomBytes(24).toString('hex');
const machine = openMachine();
// No box of the on-screen guide, nor its veil, over what is captured.
setGuideOn(machine, false);
const source = machineProjects(process.env, machine);
const server = createServer(source, {
  token,
  machine,
  computer: 'harbor-pc',
  ...(address ? { lan: { addresses: [address] } } : {}),
});
// The phone and the computer meet on a network that is not there: a request that names the fake address
// is seen by the server as coming from a phone at another address of the same private network (a
// connection from this computer to itself would arrive as loopback, which the local network's door never
// admits). Everything after that is the server's own: it admits the host, asks for the pairing code,
// issues the device's token and serves what a paired device may read.
if (address) {
  const real = server.app.fetch.bind(server.app);
  server.app.fetch = (request, env, ctx) =>
    real(
      request,
      (request.headers.get('host') ?? '').startsWith(`${address}:`)
        ? { ...env, incoming: { socket: { remoteAddress: PHONE_ADDRESS } } }
        : env,
      ctx,
    );
}
const listening = await listen(server, port);
const sync = setInterval(() => server.sync(), 2000);
process.stdout.write(
  `${JSON.stringify({ port: listening.port, token, code: address ? 'lan' : 'none' })}\n`,
);

const stop = () => {
  clearInterval(sync);
  listening.close().finally(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
// the capture closes its end: the server goes with it
process.stdin.on('end', stop);
process.stdin.resume();
