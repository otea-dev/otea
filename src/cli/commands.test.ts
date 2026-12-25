import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Cli,
  cliAt,
  dropItemDirectly,
  presetCollection,
  seedOnce,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

describe('commands', () => {
  let repo: TempRepo;
  let otea: Cli;

  const json = async (...argv: string[]) => JSON.parse((await otea(...argv, '--json')).out);

  beforeEach(() => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
  });

  afterEach(() => repo.remove());

  it('fails with not_found before init', async () => {
    const { code, err } = await otea('list');

    expect(code).toBe(3);
    expect(err).toContain('run otea init first');
  });

  describe('with a project in a folder above the repo', () => {
    let product: string;
    let api: string;

    beforeEach(async () => {
      product = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-product-')));
      await cliAt(product)('init', '--local');
      api = join(product, 'api');
      mkdirSync(join(api, 'src'), { recursive: true });
      execFileSync('git', ['init', '--quiet'], { cwd: api, stdio: 'ignore' });
      otea = cliAt(join(api, 'src'), { OTEA_AGENT: 'claude' });
    });

    afterEach(() => rmSync(product, { recursive: true, force: true, maxRetries: 10 }));

    it('works with it from inside the repo', async () => {
      expect((await cliAt(join(api, 'src'))('board', 'add', 'Tareas web')).code).toBe(0);

      expect((await otea('list', '--json')).code).toBe(0);
    });

    it('refuses init in the repo unless --here', async () => {
      const refused = await otea('init', '--local');

      expect(refused.code).toBe(5);
      expect(refused.err).toContain(`The Otea project at ${product} already covers`);
      expect(refused.err).toContain('--here');

      const here = await json('init', '--local', '--here');
      expect(here.root).toBe(api);
    });
  });

  describe('with a project', () => {
    beforeEach(async () => {
      await otea('init', '--local');
    });

    describe('collection icon', () => {
      beforeEach(async () => {
        presetCollection(repo.dir, 'tasks');
      });

      it("changes a collection's icon, and goes back to its preset's with default", async () => {
        const changed = await otea('collection', 'icon', 'tasks', 'rocket');
        expect(changed.out).toBe('Collection "tasks" shows icon rocket\n');
        expect(await json('collection', 'icon', 'tasks', 'map')).toMatchObject({ icon: 'map' });

        const reset = await otea('collection', 'icon', 'tasks', 'default');

        expect(reset.out).toBe(`Collection "tasks" shows icon checklist (its preset's)\n`);
      });

      it('refuses an unknown icon and an unknown collection', async () => {
        expect((await otea('collection', 'icon', 'tasks', 'rockte')).code).toBe(6);
        expect((await otea('collection', 'icon', 'nope', 'rocket')).code).toBe(3);
      });
    });

    describe('init --icon', () => {
      it('gives the project an icon, also when init runs again', async () => {
        expect(await json('init', '--local')).toMatchObject({ icon: null });

        expect(await json('init', '--local', '--icon', 'rocket')).toMatchObject({ icon: 'rocket' });
        expect(await json('init', '--local')).toMatchObject({ icon: 'rocket' });
      });

      it('refuses an unknown icon before touching anything', async () => {
        const { code, err } = await otea('init', '--local', '--icon', 'rokcet');

        expect(code).toBe(6);
        expect(err).toContain('Unknown icon "rokcet" (did you mean rocket?)');
      });
    });

    describe('create', () => {
      beforeEach(async () => {
        presetCollection(repo.dir, 'tasks');
      });

      it('prints the new id', async () => {
        const create = (title: string) =>
          otea('create', '--collection', 'tasks', '--title', title, '--description', 'D');

        expect(await create('First')).toMatchObject({ code: 0 });
        // On a board it says where the item starts.
        expect((await create('Second')).out).toMatch(/^Created TASKS-2 in \S+/);
      });

      it('prints the item with --json', async () => {
        const item = await json(
          'create',
          '--collection',
          'tasks',
          '--title',
          'First',
          '--description',
          'Why',
          '--field',
          'priority=high',
        );

        expect(item).toMatchObject({
          id: 'TASKS-1',
          title: 'First',
          fields: [
            { id: 'description', name: 'Descripción', value: 'Why' },
            { id: 'priority', name: 'Prioridad', value: 'high', label: 'Alta' },
          ],
          boardVersion: 1,
          state: 'todo',
          turn: 'agent',
          createdBy: { kind: 'agent', name: 'claude' },
        });
        // The version of its board it was written under, as boards are called now (ONB-28).
        expect(item).not.toHaveProperty('presetVersion');
      });

      it('records that the item was created through the cli', async () => {
        await otea('create', '--collection', 'tasks', '--title', 'X');

        expect((await json('show', 'TASKS-1')).events[0].data).toEqual({
          state: 'incomplete',
          stateName: 'Completar',
          channel: 'cli',
        });
        expect((await otea('show', 'TASKS-1')).out).toContain(
          'created by agent:claude via cli at ',
        );
      });

      it('creates an item in Completar when it lacks what Completar asks, with its start values', async () => {
        const item = await json('create', '--collection', 'tasks', '--title', 'Vague');

        expect(item).toMatchObject({
          state: 'incomplete',
          fields: [{ id: 'priority', name: 'Prioridad', value: 'medium', label: 'Media' }],
        });
      });

      it('accepts every field through repeated --field', async () => {
        const item = await json(
          'create',
          '--collection',
          'tasks',
          '--title',
          'T',
          '--field',
          'description=a=b',
          '--field',
          'priority=low',
        );

        expect(item.fields).toEqual([
          { id: 'description', name: 'Descripción', value: 'a=b' },
          { id: 'priority', name: 'Prioridad', value: 'low', label: 'Baja' },
        ]);
      });

      it.each([
        [['--field', 'priority=urgent'], 'Prioridad must be one of Baja, Media, Alta'],
        [['--field', 'owner=ana'], 'has no field "owner"'],
      ])('fails with invalid_fields for %j', async (extra, message) => {
        const { code, err } = await otea(
          'create',
          '--collection',
          'tasks',
          '--title',
          'T',
          ...extra,
        );

        expect(code).toBe(8);
        expect(err).toContain(message);
      });

      it.each([
        [['--field', 'priority'], '--field expects key=value'],
        [['--field', 'title=Other'], 'Use --title for the title'],
        [['--description', 'a', '--field', 'description=b'], 'Field "description" given twice'],
      ])('rejects %j as usage', async (extra, message) => {
        const { code, err } = await otea(
          'create',
          '--collection',
          'tasks',
          '--title',
          'T',
          ...extra,
        );

        expect(code).toBe(2);
        expect(err).toContain(message);
      });

      it('requires --title with the command usage', async () => {
        const { code, err } = await otea('create', '--collection', 'tasks');

        expect(code).toBe(2);
        expect(err).toContain('Missing --title');
        expect(err).toContain(
          'Usage: otea create --collection <collection> [--type <type>] --title <title> [--description <description>] [--field <key=value>...]',
        );
      });
    });

    describe('with items', () => {
      // Seeded once and copied for each of its 25 tests: seeding through the CLI before every one
      // of them cost a loaded Windows runner seconds a test.
      const seeded = seedOnce(async (seed, dir) => {
        presetCollection(dir, 'tasks');
        presetCollection(dir, 'bugs');
        await seed(
          'create',
          '--collection',
          'tasks',
          '--title',
          'Write docs',
          '--description',
          'For v1',
        );
        await seed(
          'create',
          '--collection',
          'bugs',
          '--title',
          'Fix login',
          '--description',
          'Steps',
        );
        await seed('update', 'TASKS-1', '--field', 'priority=high');
        await seed('update', 'BUGS-1', '--field', 'priority=high');
        await seed('handoff', 'BUGS-1');
      });

      // The project the hooks above made gives way to a copy of the seeded one.
      beforeEach(() => {
        repo.remove();
        ({ repo, otea } = seeded.fresh());
      });

      describe('list', () => {
        it('prints aligned columns: id, state, turn, title', async () => {
          expect(await otea('list')).toMatchObject({
            code: 0,
            out: 'TASKS-1  Hacerlo                agent  Write docs\nBUGS-1   Hacerlo (en revisión)  human  Fix login\n',
          });
        });

        it.each([
          [['--turn', 'human'], ['BUGS-1']],
          [['--state', 'todo'], ['TASKS-1']],
          [['--collection', 'tasks'], ['TASKS-1']],
          [['--collection', 'tasks', '--turn', 'human'], []],
          [
            ['--field', 'priority=high'],
            ['TASKS-1', 'BUGS-1'],
          ],
          [['--field', 'priority=high', '--field', 'title=Fix login'], ['BUGS-1']],
          [['--field', 'priority=low', '--field', 'title=Fix login'], []],
        ])('filters with %j', async (filters, ids) => {
          const items: Array<{ id: string }> = await json('list', ...filters);

          expect(items.map((item) => item.id)).toEqual(ids);
        });

        it('says so when nothing matches', async () => {
          expect((await otea('list', '--state', 'done')).out).toBe('No items.\n');
        });

        it('rejects an unknown turn', async () => {
          const { code, err } = await otea('list', '--turn', 'robot');

          expect(code).toBe(2);
          expect(err).toContain('--turn must be one of human, agent, none');
        });

        it('rejects a --field that is not key=value or names a field twice', async () => {
          expect((await otea('list', '--field', 'priority')).err).toContain(
            '--field expects key=value, got "priority"',
          );
          const twice = await otea('list', '--field', 'priority=low', '--field', 'priority=high');
          expect(twice.code).toBe(2);
          expect(twice.err).toContain('Field "priority" given twice');
        });
      });

      describe('show', () => {
        it('prints the item and its events timeline', async () => {
          const { code, out } = await otea('show', 'TASKS-1');

          expect(code).toBe(0);
          expect(out).toContain('TASKS-1  Write docs');
          // A board item reads by names: its step, its fields and their choices.
          expect(out).toContain('state: Hacerlo  turn: agent  collection: tasks');
          expect(out).toContain('Descripción: For v1\nPrioridad: Alta');
          expect(out).toMatch(/agent:claude {2}created {2}Hacerlo/);
        });

        it('prints transitions in order', async () => {
          const lines = (await otea('show', 'BUGS-1')).out.split('\n');
          const events = lines.slice(lines.indexOf('Events:') + 1).filter(Boolean);

          expect(events).toHaveLength(4);
          expect(events[0]).toMatch(/^ {2}\d{4}-\d\d-\d\d UTC$/);
          expect(events[2]).toMatch(/updated +Prioridad: "Media" -> "Alta"$/);
          expect(events[3]).toMatch(/transitioned {2}Hacerlo -> Hacerlo \(en revisión\)$/);
        });

        it('prints the item with events with --json', async () => {
          const item = await json('show', 'BUGS-1');

          expect(item).toMatchObject({ id: 'BUGS-1', state: 'todo__review', turn: 'human' });
          expect(item.transitions).toEqual([]);
          expect(item.events.map((event: { type: string }) => event.type)).toEqual([
            'created',
            'updated',
            'transitioned',
          ]);
        });

        it('says which gated actions the item allows, in text and --json', async () => {
          presetCollection(repo.dir, 'changes', 'change');
          await otea('create', '--collection', 'changes', '--title', 'Keys');
          const task = await json(
            'create',
            '--collection',
            'Tareas de repo',
            '--parent',
            'CHANGES-1',
            '--title',
            'Keys in api',
            '--field',
            'repo=api',
            '--field',
            'branch=chg-1/keys',
          );

          expect((await otea('show', task.id)).out).toContain('Gates: push blocked, merge blocked');
          expect((await json('show', task.id)).gates).toEqual({ push: false, merge: false });
          expect((await otea('show', 'CHANGES-1')).out).not.toContain('Gates:');
        });

        it('lists the moves available to the agent', async () => {
          // On a board, Next: says how to finish the step instead.
          expect((await otea('show', 'TASKS-1')).out).not.toContain('Agent can move to');
          expect((await otea('show', 'TASKS-1')).out).toContain('otea handoff TASKS-1');
          expect((await json('show', 'TASKS-1')).transitions).toEqual([
            {
              to: 'todo__review',
              toName: 'Hacerlo (en revisión)',
              by: 'agent',
              reasonRequired: false,
              turn: 'human',
            },
          ]);
        });

        it('lists the human decisions the agent may relay', async () => {
          // Never a drop: that is the person's tap.
          expect((await otea('show', 'BUGS-1')).out).toContain(
            'Agent can relay to: Hacerlo (reason required)',
          );
          expect((await otea('show', 'BUGS-1')).out).not.toContain('Dropped (reason required)');
          expect((await json('show', 'BUGS-1')).relayable).toEqual([
            { to: 'todo', toName: 'Hacerlo', by: 'human', reasonRequired: true, turn: 'agent' },
          ]);
        });

        it('fails with not_found for an unknown id', async () => {
          expect((await otea('show', 'TASKS-9')).code).toBe(3);
        });
      });

      describe('update', () => {
        beforeEach(async () => {
          await otea('create', '--collection', 'tasks', '--title', 'Vague');
        });

        it('prints the updated item as a list row', async () => {
          expect(await otea('update', 'TASKS-2', '--title', 'Clear')).toMatchObject({
            code: 0,
            out: 'TASKS-2  Completar  agent  Clear\n',
          });
        });

        it('updates fields and shows the change in the timeline', async () => {
          const item = await json(
            'update',
            'TASKS-2',
            '--description',
            'Steps',
            '--field',
            'priority=high',
          );

          // In the order the item holds them: priority came with the item, description now.
          expect(item.fields).toEqual([
            { id: 'priority', name: 'Prioridad', value: 'high', label: 'Alta' },
            { id: 'description', name: 'Descripción', value: 'Steps' },
          ]);
          expect((await otea('show', 'TASKS-2')).out).toMatch(
            /updated {2}Descripción: \(none\) -> "Steps"; Prioridad: "Media" -> "Alta"$/m,
          );
        });

        it('clears an optional field with a blank value', async () => {
          await otea('update', 'TASKS-2', '--field', 'priority=low');
          expect((await json('update', 'TASKS-2', '--field', 'priority=')).fields).toEqual([]);
        });

        it('rejects clearing a create-required field', async () => {
          const { code, err } = await otea('update', 'TASKS-2', '--title', ' ');

          expect(code).toBe(8);
          expect(err).toContain('field "Título" is required and cannot be cleared');
        });

        it('rejects updating a closed item', async () => {
          dropItemDirectly(repo.dir, 'TASKS-2');

          const { code, err } = await otea('update', 'TASKS-2', '--description', 'Late');

          expect(code).toBe(4);
          expect(err).toContain('can no longer be updated');
        });

        it('requires something to update', async () => {
          const { code, err } = await otea('update', 'TASKS-2');

          expect(code).toBe(2);
          expect(err).toContain(
            'Usage: otea update <id> [--title <title>] [--description <description>] [--field <key=value>...]',
          );
        });
      });

      describe('move', () => {
        it('prints the moved item as a list row', async () => {
          expect(await otea('move', 'TASKS-1', 'todo__review')).toMatchObject({
            code: 0,
            out: 'TASKS-1  Hacerlo (en revisión)  human  Write docs\n',
          });
        });

        it('records the acting agent', async () => {
          await otea('move', 'TASKS-1', 'todo__review', '--as', 'codex');

          expect((await json('show', 'TASKS-1')).events[2].actor).toEqual({
            kind: 'agent',
            name: 'codex',
          });
        });

        it('fails with invalid_transition and a JSON error', async () => {
          const { code, out, err } = await otea('move', 'TASKS-1', 'done', '--json');

          expect(code).toBe(4);
          expect(out).toBe('');
          // On a board, the step engine words it with the board's names.
          expect(JSON.parse(err)).toEqual({
            error: {
              code: 'invalid_transition',
              message:
                'TASKS-1 cannot go to Done: a handoff from Hacerlo goes to Hacerlo (en revisión); use otea handoff TASKS-1',
            },
          });
        });

        it('rejects an agent approving work with forbidden', async () => {
          const { code, err } = await otea('move', 'BUGS-1', 'done');

          expect(code).toBe(7);
          expect(err).toContain('Not your turn: the person reviews Hacerlo on BUGS-1');
          expect((await json('show', 'BUGS-1')).state).toBe('todo__review');
        });

        it('records an optional --reason and shows it in the timeline', async () => {
          await otea('move', 'TASKS-1', 'todo__review', '--reason', 'Ready');

          expect((await json('show', 'TASKS-1')).events[2].data).toEqual({
            from: 'todo',
            fromName: 'Hacerlo',
            to: 'todo__review',
            toName: 'Hacerlo (en revisión)',
            reason: 'Ready',
            channel: 'cli',
          });
          expect((await otea('show', 'TASKS-1')).out).toMatch(
            /transitioned {2}Hacerlo -> Hacerlo \(en revisión\) \(Ready\)$/m,
          );
        });

        it('requires a reason when the transition does, with the usage', async () => {
          const { code, err } = await otea('relay', 'BUGS-1', 'todo', '--quote', 'redo it');

          expect(code).toBe(2);
          expect(err).toContain(
            'Moving from "Hacerlo (en revisión)" to "Hacerlo" requires a reason',
          );
          expect(
            (
              await otea(
                'relay',
                'BUGS-1',
                'todo',
                '--quote',
                'redo it',
                '--reason',
                'R',
                '--as',
                'codex',
              )
            ).code,
          ).toBe(0);
        });

        it('requires the target state', async () => {
          const { code, err } = await otea('move', 'TASKS-1');

          expect(code).toBe(2);
          expect(err).toContain('Usage: otea move <id> <state> [--reason <reason>]');
        });
      });
    });
  });
});
