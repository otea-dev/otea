import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// Otea outlines what changed between two rounds only when both captures were taken the same way:
// next names the earlier ones with their real sizes after a send-back, and attach and handoff say at
// once when a new one cannot be set beside the one it follows. Advice only: nothing is refused.

// The start of a PNG of this size, which is all Otea reads of one; `salt` tells two apart.
function png(width: number, height: number, salt: string): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', size),
    chunk('tEXt', Buffer.from(salt)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('the captures of a second round', () => {
  let repo: TempRepo;
  let otea: Cli;
  // The piece under way, as create named it.
  let id = '';

  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done.out;
  };
  const shot = (name: string, width: number, height: number, round: number) => {
    const file = join(repo.dir, '.otea', 'tmp', name);
    repo.write(join('.otea', 'tmp', 'keep'), '');
    writeFileSync(file, png(width, height, `${name} ${round}`));
    return file;
  };
  // The design board has several parts that take pictures: the captures name theirs.
  const image = (name: string, width: number, height: number, round: number) =>
    `Imágenes=${shot(name, width, height, round)}`;
  const attach = (name: string, width: number, height: number, ...more: string[]) =>
    ok('attach', id, shot(name, width, height, 2), '--module', 'Imágenes', ...more);
  // Attached to the part judged blind («A y B»).
  const blind = (name: string, width: number, round: number) =>
    ok('attach', id, shot(name, width, 800, round), '--module', 'A y B', '--role', 'after');
  const sendBack = () => {
    const project = openProject(repo.dir);
    try {
      sendBackItem(project, {
        id,
        actor: { kind: 'human', name: 'Ana' },
        channel: 'ui',
        reason: 'El total, más visible.',
      });
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const person = cliAt(repo.dir);
    await person('init', '--template', 'none');
    await person('board', 'add', 'Diseño', '--template', 'design');
    declareProfiles(repo.dir, 'quill');
    const created = await ok(
      'create',
      '--collection',
      'Diseño',
      '--title',
      'Carrito',
      '--field',
      'Qué tiene que transmitir=el total',
      '--json',
    );
    id = JSON.parse(created).id;
    await ok('claim', id);
    await blind('ciego-uno.png', 1280, 1);
    await ok(
      'handoff',
      id,
      '--note',
      'la primera',
      '--attach',
      image('carrito-1280.png', 1280, 800, 1),
      '--attach',
      image('carrito-390.png', 390, 844, 1),
    );
    sendBack();
    await ok('claim', id);
  });

  afterEach(() => repo.remove());

  it('are asked for by name and real size in what next prints, with their round and step', async () => {
    const text = await ok('show', id);
    const next = await ok('next', '--collection', 'Diseño');
    for (const said of [text, next]) {
      expect(said).toContain('las de la ronda 1 de «Crear»');
      expect(said).toContain('carrito-1280.png (1280×800), carrito-390.png (390×844)');
      expect(said).not.toContain('ciego-uno.png (');
    }
  });

  it('are compared as they are attached: said at once, with both sizes and how to redo it', async () => {
    const wide = await attach('carrito-1280.png', 1440, 800);
    expect(wide).toContain(
      'Different widths: carrito-1280.png is 1440×800, and carrito-1280.png of the last round',
    );
    expect(wide).toContain('take it again 1280 wide');
    expect(wide).toContain(`otea detach ${id} `);
    const alike = await attach('carrito-390.png', 390, 900);
    expect(alike).not.toContain('Different widths');
    expect(alike).not.toContain('compared with no capture');
  });

  // Whatever is said of a part judged blind must not tell which file is the old one.
  it('never name the earlier files of a part judged blind, when attached or handed in', async () => {
    const attached = await blind('ciego-dos.png', 1440, 2);
    const handed = await ok(
      'handoff',
      id,
      '--note',
      'la segunda',
      '--shot',
      `after=${shot('ciego-tres.png', 1600, 800, 2)}`,
      // The part the hand-off asks for, taken as before.
      '--attach',
      image('carrito-390.png', 390, 844, 2),
    );
    for (const said of [attached, handed]) {
      expect(said).not.toContain('ciego-uno');
      expect(said).not.toContain('Different widths');
      expect(said).not.toContain('compared with no capture');
    }
  });

  it('carry the advice in --json, of attach and of handoff', async () => {
    const attached = JSON.parse(await attach('carrito-1280.png', 1440, 800, '--json'));
    expect(attached.advice).toEqual([expect.stringContaining('Different widths')]);
    const handed = JSON.parse(
      await ok(
        'handoff',
        id,
        '--note',
        'la segunda',
        '--attach',
        image('carrito-390.png', 780, 1688, 2),
        '--json',
      ),
    );
    expect(handed.advice).toEqual([expect.stringContaining('carrito-390.png is 780×1688')]);
  });

  // What a tool answers, as its one text.
  const overMcp = async (json: boolean, name: string, args: Record<string, unknown>) => {
    const server = createMcpServer(COMMANDS, {
      cwd: repo.dir,
      agent: 'quill',
      warn: () => {},
      json,
    });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const reply = (await client.callTool({ name, arguments: args })) as {
        content: { text: string }[];
        isError?: boolean;
      };
      const said = reply.content.map(({ text }) => text).join('\n');
      expect(reply.isError, said).toBeFalsy();
      return said;
    } finally {
      await client.close();
    }
  };
  const advised = (name: string, size: string, width: number) =>
    expect.stringMatching(
      new RegExp(`Different widths: ${name} is ${size}.*take it again ${width} wide`),
    );
  const overMcpBoth = (json: boolean) => async () => {
    const attached = await overMcp(json, 'attach', {
      id,
      file: shot('carrito-1280.png', 1440, 800, 2),
      module: 'Imágenes',
    });
    const handed = await overMcp(json, 'handoff', {
      id,
      note: 'la segunda',
      attach: [image('carrito-390.png', 780, 1688, 2)],
    });
    const first = advised('carrito-1280.png', '1440×800', 1280);
    const second = advised('carrito-390.png', '780×1688', 390);
    if (json) {
      expect(JSON.parse(attached).advice).toEqual([first]);
      expect(JSON.parse(handed).advice).toEqual(expect.arrayContaining([second]));
    } else {
      expect(attached.split('\n')).toEqual(expect.arrayContaining([first]));
      expect(handed.split('\n')).toEqual(expect.arrayContaining([second]));
    }
  };

  it('are compared over MCP too, in the text of attach and of handoff', overMcpBoth(false));

  it('are compared over MCP too, in the data of attach and of handoff', overMcpBoth(true));

  it('are compared when handed in with the one command, which is never refused for it', async () => {
    const out = await ok(
      'handoff',
      id,
      '--note',
      'la segunda',
      '--attach',
      image('tienda.png', 1280, 800, 2),
      '--attach',
      image('carrito-390.png', 780, 1688, 2),
    );
    expect(out).toContain('carrito-390.png is 780×1688');
    expect(out).toContain('It is handed in as it is.');
    expect(out).toContain('take it again 390 wide');
    expect(out).toContain('tienda.png (1280×800) is compared with no capture of the last round');
    expect(out).toContain('carrito-1280.png (1280×800)');
    expect(out).not.toContain('otea detach');
  });
});
