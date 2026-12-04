import { describe, expect, it } from 'vitest';
import { askOnBandeja, captureToBandeja, takeBandeja } from '../app/bandeja.ts';
import { addCollection } from '../app/collections.ts';
import { createItem, moveItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { pendingOf } from '../app/pending.ts';
import { seeAgent } from '../app/presence.ts';
import { publishAs } from '../app/testing.ts';
import { addTopic, answerTopic, setTopicsOn } from '../app/topics.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import type { Actor } from '../core/item.ts';
import { countsOf } from './projects.ts';
import { memoryProject } from './testing.ts';

const bot: Actor = { kind: 'agent', name: 'claude' };

// The projects page's «Te espera» and the count beside the switcher say the same as Te toca: an
// item whose agent went quiet (its lease ran out) waits for you to restart or reassign it. It was
// counted with the agents' and missing from «Te espera» (ONB3-5).
describe('what waits for you in a project', () => {
  it('lists an item whose agent went quiet with what waits for you, not with the agents', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const made = (title: string) =>
      createItem(project, { collection: 'tasks', title, fields: { description: 'x' }, actor: bot })
        .id;
    const review = made('To review');
    const quiet = made('Gone quiet');
    made('Queued for an agent');
    moveItem(project, { id: review, to: 'in_progress', actor: bot, channel: 'cli' });
    moveItem(project, { id: review, to: 'review', actor: bot, channel: 'cli' });
    claimItem(project, { id: quiet, actor: bot, ttlMs: 1 }, () => '2020-01-01T00:00:00.000Z');

    const counts = countsOf(project);
    expect(counts.waiting.map((item) => item.title)).toEqual(['To review', 'Gone quiet']);
    expect(counts.withAgents).toBe(1);
    expect(counts.open).toBe(3);
  });

  // «Todos los proyectos» lists the topics an agent answered: your turn too, though never work.
  it('lists the topics an agent answered, the oldest first, and leaves them out of the items', () => {
    const project = memoryProject();
    setTopicsOn(project, true);
    addTopic(
      project,
      { question: '¿ESM o CommonJS?', actor: bot },
      () => '2026-11-17T10:00:00.000Z',
    );
    addTopic(project, { question: '¿Qué licencia?', actor: bot }, () => '2026-11-17T10:01:00.000Z');
    addTopic(project, { question: 'Sin responder', actor: bot }, () => '2026-11-17T10:02:00.000Z');
    answerTopic(
      project,
      { id: 'TEM-2', summary: 'MIT.', actor: bot },
      () => '2026-11-17T11:00:00.000Z',
    );
    answerTopic(
      project,
      { id: 'TEM-1', summary: 'ESM.', actor: bot },
      () => '2026-11-17T12:00:00.000Z',
    );

    const counts = countsOf(project);
    expect(counts.topics).toEqual([
      {
        id: 'TEM-2',
        title: '¿Qué licencia?',
        summary: 'MIT.',
        agent: 'claude',
        updatedAt: '2026-11-17T11:00:00.000Z',
      },
      {
        id: 'TEM-1',
        title: '¿ESM o CommonJS?',
        summary: 'ESM.',
        agent: 'claude',
        updatedAt: '2026-11-17T12:00:00.000Z',
      },
    ]);
    expect(counts.waiting).toEqual([]);
  });
});

// F4 review round: «Todos los proyectos» and the switcher counted items only, so a refiner's question
// in another project waited unseen while the person was in this one.
describe('what waits for you that is no item, in a project', () => {
  it('lists the question a refiner asked on a Bandeja note, though no item waits', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    captureToBandeja(project, { text: 'the Aprobar button is hidden' });
    takeBandeja(project, { id: 1, agent: 'lia' });
    askOnBandeja(project, { id: 1, agent: 'lia', text: 'Which screen?', options: ['A', 'B'] });

    const counts = countsOf(project);

    expect(counts.waiting).toEqual([]);
    expect(counts.asking).toEqual([
      expect.objectContaining({ kind: 'note', ref: 'B-1', text: 'Which screen?' }),
    ]);
  });

  // D-ea0146 (confirm-rc17): the bar counted 2 (a question of the assistant and a board nobody
  // worked) while «Todos los proyectos» read «Nada te espera aquí»: the overview left the board
  // nobody works out. One list says what waits for the person, here and in every other project.
  it('lists a board with work and nobody on it, as the bar counts it', () => {
    const project = memoryProject();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    const long = () => '2026-11-27T09:00:00.000Z';
    publishAs(project, def, 'bcam', long);
    createItem(
      project,
      {
        collection: def.name,
        title: 'regar',
        fields: { want: 'x', branch: 'cambio/regar' },
        actor: { kind: 'human', name: 'fede' },
      },
      long,
    );

    const counts = countsOf(project);

    expect(counts.asking).toEqual([expect.objectContaining({ kind: 'worker', ref: def.name })]);
    expect(counts.asking.length).toBe(pendingOf(project).count);
  });

  it('has none when nothing asks', () => {
    expect(countsOf(memoryProject()).asking).toEqual([]);
  });
});

// P6-F7: the switcher says what each project has going on: which agents are there and what each
// is doing, in the server's own words (status), never derived by the page.
describe('the agents of a project, as the switcher says them', () => {
  it('lists the agents that are not away with the server’s status, and none for a quiet project', () => {
    const project = memoryProject();
    expect(countsOf(project).agents).toEqual([]);

    addCollection(project, { name: 'tasks' });
    const { id } = createItem(project, {
      collection: 'tasks',
      title: 'Work',
      fields: { description: 'x' },
      actor: bot,
    });
    seeAgent(project.db, { agent: 'claude', channel: 'cli', call: true });
    claimItem(project, { id, actor: bot });

    expect(countsOf(project).agents).toEqual([{ name: 'claude', status: 'working', holding: 1 }]);
  });

  // P6-F1: an agent whose lease ran out is `away` in the API and was dropped here, so «Todos los
  // proyectos» lost it while its own project listed it. It stays, with the same status, while it
  // has an item stuck; an away agent that left nothing behind is still left out.
  it('keeps an away agent that left an item stuck, and leaves out one that left nothing', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const { id } = createItem(project, {
      collection: 'tasks',
      title: 'Stuck',
      fields: { description: 'x' },
      actor: bot,
    });
    const past = () => '2020-01-01T00:00:00.000Z';
    seeAgent(project.db, { agent: 'claude', channel: 'cli', call: true }, past);
    seeAgent(project.db, { agent: 'ghost', channel: 'cli', call: true }, past);
    claimItem(project, { id, actor: bot, ttlMs: 1 }, past);

    expect(countsOf(project).agents).toEqual([{ name: 'claude', status: 'away', holding: 0 }]);
  });
});
