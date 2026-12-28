// The panel on this computer, to look at it: `node dev/serve.ts [port]`. GitHub and the database
// are stand-ins in memory, and what it shows is invented. It is the deployed Worker, checks and
// all, told that its passkeys are for `localhost`: it prints a setup code, and the browser's own
// passkeys do the rest. It is not part of the Worker (wrangler builds src/index.ts alone), and
// listens on this computer only.

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';
import { admin } from '../admin.ts';
import { createWorker } from '../src/app.ts';
import { createInvitation, revokeInvitation } from '../src/panel/invitations.ts';
import { environment, fakeGitHub } from '../test/stand-ins.ts';

const port = Number(process.argv[2] ?? 8799);
const ORIGIN = `http://localhost:${port}`;
const DAY = 24 * 60;

// Time is set back while the invented reports are made.
let back = 0;
const now = () => Date.now() - back * 60_000;

const world = environment();
const github = fakeGitHub();
const worker = createWorker({ send: github.send, now, panelOrigin: ORIGIN });
Object.assign(world.env, {
  ADMIN_HOST: 'localhost',
  CHALLENGE_KEY: randomBytes(32).toString('base64'),
  ASSETS: {
    fetch: async (request: Request) => {
      const file = new URL(`../admin-ui${new URL(request.url).pathname}`, import.meta.url);
      return new Response(new Uint8Array(await readFile(file)));
    },
  },
});

// A drawing that stands for a screenshot: a title, two lines and a button.
function drawing(): string {
  const [width, height] = [360, 200];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const paint = (x: number, y: number, w: number, h: number, colour: number[]) => {
    for (let row = y; row < y + h; row++) {
      for (let column = x; column < x + w; column++) {
        raw.set(colour, row * (width * 3 + 1) + 1 + column * 3);
      }
    }
  };
  paint(0, 0, width, height, [27, 30, 37]);
  paint(24, 28, 190, 16, [70, 75, 88]);
  paint(24, 66, 280, 10, [48, 52, 63]);
  paint(24, 90, 245, 10, [48, 52, 63]);
  paint(24, 130, 92, 32, [124, 155, 255]);
  const chunk = (type: string, data: Buffer) => {
    const all = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let crc = 0xffffffff;
    for (const byte of all) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const edges = Buffer.alloc(8);
    edges.writeUInt32BE(data.length, 0);
    edges.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 4);
    return Buffer.concat([edges.subarray(0, 4), all, edges.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

async function send(path: string, init: RequestInit, headers: Record<string, string>) {
  const request = new Request(`http://127.0.0.1:${port}${path}`, { ...init, headers });
  return worker.fetch(request, world.env);
}

async function invent() {
  const people: Record<string, { id: number; code: string }> = {};
  for (const name of ['Ana', 'Bruno', 'Carla', 'Dario', 'Elías']) {
    const made = await createInvitation(world.env, { name }, now());
    people[name] = (await made.json()) as { id: number; code: string };
  }
  await revokeInvitation(world.env, people.Elías?.id as number, now());
  const shots = (count: number, note?: string) =>
    Array.from({ length: count }, (_, at) => ({
      data: drawing(),
      ...(note && at === 0 ? { marks: [{ number: 1, text: note }] } : {}),
    }));
  // Oldest first, so the numbers grow with time.
  const reports: [string, number, Record<string, unknown>, Partial<(typeof github.issues)[0]>?][] =
    [
      [
        'Ana',
        9 * DAY,
        { kind: 'comment', text: 'Me gustó el recorrido de bienvenida.', platform: 'windows' },
        {
          state: 'CLOSED',
          stateReason: 'COMPLETED',
          comments: ['Respuesta: Gracias por contarlo.'],
        },
      ],
      [
        'Carla',
        3 * DAY,
        {
          kind: 'bug',
          text: 'La letra se corta en la pantalla chica\nPasa en la lista de tareas.',
          from: 'app',
          platform: 'linux',
          pictures: shots(1),
          data: { version: '0.36.0', system: 'Ubuntu 24.04', window: '800 x 600', page: '#/toca' },
        },
        { labels: ['en curso', 'para:0.37.0'] },
      ],
      [
        'Ana',
        2 * DAY,
        {
          kind: 'suggestion',
          text: 'Buscar dentro de la conversación\nMe gustaría encontrar una respuesta vieja sin subir a mano.',
          from: 'phone',
          platform: 'ios',
          pictures: shots(1),
        },
        { labels: ['para:0.38.0'], comments: ['Respuesta: Buena idea, ya la estamos armando.'] },
      ],
      [
        'Bruno',
        180,
        { kind: 'question', text: '¿Cómo sumo un segundo proyecto?', platform: 'mac' },
      ],
      [
        'Ana',
        20,
        {
          kind: 'bug',
          text: 'El aviso tapa el botón de aprobar\nCuando llega un aviso mientras reviso, no puedo tocar Aprobar hasta que se va.',
          from: 'app',
          platform: 'windows',
          pictures: shots(2, 'Este botón queda debajo del aviso'),
          data: {
            version: '0.36.0',
            system: 'Windows 11',
            window: '1280 x 800',
            errors: ['TypeError: Cannot read properties of undefined (reading "id")'],
          },
        },
      ],
    ];
  for (const [name, minutes, body, changes] of reports) {
    back = minutes;
    const response = await send(
      '/v1/reports',
      { method: 'POST', body: JSON.stringify(body) },
      {
        authorization: `Bearer ${people[name]?.code}`,
        'idempotency-key': `invented-report-${github.issues.length}`,
      },
    );
    if (response.status !== 201) {
      throw new Error(`invented report: ${response.status} ${await response.text()}`);
    }
    const issue = github.issues.at(-1);
    if (issue && changes) {
      Object.assign(issue, changes, { labels: [...issue.labels, ...(changes.labels ?? [])] });
    }
  }
  back = 0;
}

await invent();

// `node admin.ts access-code`, over this database.
const setupCode = () =>
  admin(
    ['access-code'],
    async (sql) => world.sqlite.prepare(sql).all() as Record<string, unknown>[],
    (line) => console.log(line),
  );

createServer(async (incoming, outgoing) => {
  const pieces: Buffer[] = [];
  for await (const piece of incoming) pieces.push(piece as Buffer);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === 'string') headers[name] = value;
  }
  // The address asked for, not the one listened on: a page of another name is refused.
  const url = `http://${incoming.headers.host}${incoming.url}`;
  const response = await worker.fetch(
    new Request(url, {
      method: incoming.method ?? 'GET',
      headers,
      ...(pieces.length ? { body: new Uint8Array(Buffer.concat(pieces)) } : {}),
    }),
    world.env,
  );
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', async () => {
  console.log(`${ORIGIN}/admin`);
  await setupCode();
});
