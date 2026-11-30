import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureToBandeja } from '../app/bandeja.ts';
import { postPersonMessage } from '../app/conversation.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  presetCollection,
  seedOnce,
  type TempRepo,
} from './testing.ts';

// Setting an item aside for later is the person's call: an agent that does it (otea release --later,
// otea create --later) says whose words asked for it, and with an assistant they are a message the
// person wrote in Talk, which Otea reads back. Without them an agent asks the person; it never decides
// that something can wait. A phone-held decision goes unnoticed when an agent makes it for them.
describe('an agent sets an item aside only with the person’s words', () => {
  let repo: TempRepo;
  let sol: Cli;
  let kiln: Cli;
  let lia: Cli;

  const seeded = seedOnce(async (_cli, dir) => {
    declareProfiles(dir, 'sol', 'kiln', 'lia');
    presetCollection(dir, 'tasks');
  });

  beforeEach(async () => {
    let owner: Cli;
    ({ repo, otea: owner } = seeded.fresh());
    sol = cliAt(repo.dir, { OTEA_AGENT: 'sol' });
    kiln = cliAt(repo.dir, { OTEA_AGENT: 'kiln' });
    lia = cliAt(repo.dir, { OTEA_AGENT: 'lia' });
    expect((await owner('profile', '--role', 'assistant', '--as', 'sol')).code).toBe(0);
    const made = await item(kiln, 'Water the plants');
    expect(made.code, made.err).toBe(0);
  });

  afterEach(() => repo.remove());

  const inProject = <T>(use: (project: Project) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const said = (text: string) =>
    inProject((project) => postPersonMessage(project, { text, files: [] }).message);

  const item = (cli: Cli, title: string, ...more: string[]) =>
    cli(
      'create',
      '--collection',
      'tasks',
      '--title',
      title,
      '--description',
      'What I want: it done. How I check it: by eye.',
      ...more,
    );
  const asideBy = async (id: string) =>
    (JSON.parse((await sol('show', id, '--json')).out) as { setAside?: { by: string } }).setAside
      ?.by;
  const offered = async () =>
    (await kiln('wait', '--turn', 'agent', '--unclaimed', '--timeout', '1s')).code === 0;

  describe('otea release --later', () => {
    it('is refused with no words, tells the agent to ask the person, and leaves the item offered', async () => {
      const refused = await kiln('release', 'TASKS-1', '--later');

      expect(refused.code).toBe(2);
      expect(refused.err).toContain('otea ask TASKS-1');
      expect(refused.err).toContain('--quote');
      expect(await asideBy('TASKS-1')).toBeUndefined();
      expect(await offered()).toBe(true);
    });

    it('is refused to any agent but the assistant, whatever it quotes, naming the assistant', async () => {
      const sent = said('leave the plants for later, please');

      const refused = await kiln(
        'release',
        'TASKS-1',
        '--later',
        '--quote',
        'leave the plants for later',
        '--from-message',
        String(sent.id),
      );

      expect(refused.code).toBe(7);
      expect(refused.err).toContain('only the assistant (sol)');
      expect(await asideBy('TASKS-1')).toBeUndefined();
    });

    it('is refused to the assistant with no message of the person’s, or one that does not say it', async () => {
      const sent = said('leave the plants for later, please');

      const none = await sol(
        'release',
        'TASKS-1',
        '--later',
        '--quote',
        'leave the plants for later',
      );
      const wrong = await sol(
        'release',
        'TASKS-1',
        '--later',
        '--quote',
        'drop everything now',
        '--from-message',
        String(sent.id),
      );

      expect(none.code).toBe(2);
      expect(none.err).toContain('--from-message');
      expect(wrong.code).toBe(2);
      expect(wrong.err).toContain('does not contain that quote');
      expect(await asideBy('TASKS-1')).toBeUndefined();
    });

    it('sets the item aside for the assistant that quotes the person’s own message', async () => {
      const sent = said('leave the plants for later, please');

      const done = await sol(
        'release',
        'TASKS-1',
        '--later',
        '--quote',
        'leave the plants for later',
        '--from-message',
        String(sent.id),
      );

      expect(done.code, done.err).toBe(0);
      expect(await asideBy('TASKS-1')).toBe('sol');
      expect(await offered()).toBe(false);
    });
  });

  describe('otea create --later', () => {
    it('makes nothing when no words come with it', async () => {
      const refused = await item(lia, 'Fertilise', '--later');

      expect(refused.code).toBe(2);
      expect(refused.err).toContain('--quote');
      expect(JSON.parse((await sol('list', '--json')).out)).toHaveLength(1);
    });

    it('makes the item already set aside for the assistant, from the person’s message', async () => {
      const sent = said('fertilise the plants, but not urgent');

      const made = await item(
        sol,
        'Fertilise',
        '--later',
        '--quote',
        'but not urgent',
        '--from-message',
        String(sent.id),
      );

      expect(made.code, made.err).toBe(0);
      expect(await asideBy('TASKS-2')).toBe('sol');
    });

    it('is refused to the assistant when the message does not say it', async () => {
      const sent = said('fertilise the plants');

      const refused = await item(
        sol,
        'Fertilise',
        '--later',
        '--quote',
        'but not urgent',
        '--from-message',
        String(sent.id),
      );

      expect(refused.code).toBe(2);
      expect(JSON.parse((await sol('list', '--json')).out)).toHaveLength(1);
    });

    it('lets the refiner quote the note it refines, and nothing else', async () => {
      inProject((project) =>
        captureToBandeja(project, { text: 'water them, no rush at all', files: [] }),
      );
      expect((await lia('notes', 'take', 'B-1')).code).toBe(0);

      const invented = await item(
        lia,
        'Water',
        '--later',
        '--quote',
        'whenever',
        '--from-note',
        'B-1',
      );
      const made = await item(lia, 'Water', '--later', '--quote', 'no rush', '--from-note', 'B-1');

      expect(invented.code).toBe(2);
      expect(made.code, made.err).toBe(0);
      expect(await asideBy('TASKS-2')).toBe('lia');
    });
  });
});
