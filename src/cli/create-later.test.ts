import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// D-f2ee98 (batch rc10, u6): the person answered a note «not now, keep it as a later idea». The
// refiner made the card and, as a second command, set it aside; an idle worker claimed the card in
// between and built it. What the person said is part of the creation: the card is born set aside, in
// the same step, so no worker can ever see it as ordinary work.
describe('an item created for later', () => {
  let repo: TempRepo;
  let otea: Cli;
  let worker: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    worker = cliAt(repo.dir, { OTEA_AGENT: 'kiln' });
    const person = cliAt(repo.dir);
    await person('init', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    declareProfiles(repo.dir, 'kiln');
  });

  afterEach(() => repo.remove());

  const make = (...extra: string[]) =>
    otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Facturas',
      '--field',
      'Qué quiero=x',
      ...extra,
    );

  it('is set aside when it is made, so no worker is offered it', async () => {
    const made = await make('--later', '--quote', 'not now, keep it as a later idea');
    expect(made.code, made.err).toBe(0);
    const data = JSON.parse((await otea('show', 'CAM-1', '--json')).out) as {
      setAside?: { by: string };
    };
    expect(data.setAside?.by).toBe('quill');

    const offered = await worker('next');
    expect(offered.out).toContain('Nothing to do on Cambios');
    expect((await worker('claim', 'CAM-1')).code).toBe(0);
    // Claiming it is taking it up again: it is ordinary work from then on.
    expect((await worker('show', 'CAM-1')).out).not.toContain('set aside for later by');
  });

  it('is made as ordinary work without --later', async () => {
    expect((await make()).code).toBe(0);
    const data = JSON.parse((await otea('show', 'CAM-1', '--json')).out) as {
      setAside?: unknown;
    };
    expect(data.setAside).toBeUndefined();
  });

  it('refuses a quote without --later and makes nothing', async () => {
    const refused = await make('--quote', 'whatever');
    expect(refused.code).not.toBe(0);
    expect((await otea('list')).out).toContain('No items');
  });
});
