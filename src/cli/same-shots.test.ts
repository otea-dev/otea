import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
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
  // The design board has two parts that take pictures: the captures name theirs.
  const image = (name: string, width: number, height: number, round: number) =>
    `Imágenes=${shot(name, width, height, round)}`;
  const attach = (name: string, width: number, height: number) =>
    ok('attach', id, shot(name, width, height, 2), '--module', 'Imágenes');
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

  it('are asked for by name and real size in what next prints', async () => {
    const text = await ok('show', id);
    const next = await ok('next', '--collection', 'Diseño');
    for (const said of [text, next])
      expect(said).toContain('carrito-1280.png (1280×800), carrito-390.png (390×844)');
  });

  it('are compared as they are attached: said at once, with both sizes and how to redo it', async () => {
    const wide = await attach('carrito-1280.png', 1440, 800);
    expect(wide).toContain(
      'Not taken alike: carrito-1280.png is 1440×800, and carrito-1280.png of the last round',
    );
    expect(wide).toContain('Take it again 1280 wide');
    expect(wide).toContain(`otea detach ${id} `);
    const alike = await attach('carrito-390.png', 390, 900);
    expect(alike).not.toContain('Not taken alike');
    expect(alike).not.toContain('compared with no capture');
  });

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
    expect(out).toContain('It is handed in as it is; if it is sent back, take it again 390 wide');
    expect(out).toContain('tienda.png (1280×800) is compared with no capture of the last round');
    expect(out).toContain('carrito-1280.png (1280×800)');
    expect(out).not.toContain('otea detach');
  });
});
