import { describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { askOnBandeja, captureToBandeja, takeBandeja } from '../app/bandeja.ts';
import { addCollection } from '../app/collections.ts';
import { sayAsAssistant } from '../app/conversation.ts';
import { escalateToAssistant } from '../app/escalate.ts';
import { createItem, moveItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { pendingOf } from '../app/pending.ts';
import { noteHarness, seeAgent } from '../app/presence.ts';
import { askQuestion } from '../app/questions.ts';
import { publishAs } from '../app/testing.ts';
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
    // What each waits as, so no page says «to review» of a stuck one (B69).
    expect(counts.waiting.map((item) => item.waitsAs)).toEqual(['review', 'stuck']);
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
    // With it, what says who starts the workers there: here nobody but the person.
    expect(counts.starting).toEqual({ assistant: null, agents: { mode: 'yes', max: null } });
    declareAssistant(project.db, 'sol');
    expect(countsOf(project).starting?.assistant).toMatchObject({ name: 'sol' });
  });

  it('has none when nothing asks', () => {
    expect(countsOf(memoryProject()).asking).toEqual([]);
  });
});

// 0.37: the page of all projects draws each project's rows without its boards or its history, so
// what a row says travels with it, read once by the rules `otea pending` reads it by.
describe('what a row of another project says of an item that waits', () => {
  it('carries what it asks, since when, who handed it over and its type’s words', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(project, def, 'bcam', () => '2026-01-01T09:00:00.000Z');
    const asked = createItem(
      project,
      {
        collection: def.name,
        title: 'Two charges',
        fields: { want: 'x', branch: 'cambio/charges' },
        actor: { kind: 'human', name: 'fede' },
      },
      () => '2026-01-01T10:00:00.000Z',
    ).id;
    claimItem(project, { id: asked, actor: bot }, () => '2026-01-01T10:01:00.000Z');
    askQuestion(
      project,
      { id: asked, text: 'Refund today?', options: ['Yes', 'No'], actor: bot, channel: 'cli' },
      () => '2026-01-01T10:05:00.000Z',
    );
    const review = createItem(
      project,
      { collection: 'tasks', title: 'Export', fields: { description: 'x' }, actor: bot },
      () => '2026-01-01T11:00:00.000Z',
    ).id;
    moveItem(
      project,
      { id: review, to: 'in_progress', actor: bot, channel: 'cli' },
      () => '2026-01-01T11:00:00.000Z',
    );
    moveItem(
      project,
      { id: review, to: 'review', actor: bot, channel: 'cli' },
      () => '2026-01-01T11:01:00.000Z',
    );

    const counts = countsOf(project);
    const pending = pendingOf(project);

    expect(counts.waiting.length + counts.asking.length).toBe(pending.count);
    const row = (id: string) => counts.waiting.find((item) => item.id === id);
    for (const entry of pending.entries) {
      expect([row(entry.ref)?.waitsAs, row(entry.ref)?.since]).toEqual([entry.kind, entry.since]);
    }
    expect(row(asked)?.asks).toMatchObject({ text: 'Refund today?', options: ['Yes', 'No'] });
    expect(row(review)?.typeView.states.map(({ name }) => name)).toContain('review');
    expect(row(review)?.moves.at(-1)).toMatchObject({
      type: 'transitioned',
      itemId: review,
      actor: bot,
    });
    expect(row(review)?.enteredAt).toBe('2026-01-01T11:01:00.000Z');
  });
});

// What an agent nobody started said is in no count, but a project holding only that is not one with
// nothing: how many travels apart.
describe('what agents you did not start said', () => {
  it('is counted apart and is in no number', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const past = () => '2026-01-01T09:00:00.000Z';
    declareAssistant(project.db, 'sol', past);
    const { id } = createItem(
      project,
      { collection: 'tasks', title: 'Work', fields: { description: 'x' }, actor: bot },
      past,
    );
    escalateToAssistant(project, { agent: 'intruder', about: id, text: 'a problem' }, past);

    const counts = countsOf(project);
    expect(counts.strangers).toBe(1);
    expect(counts.asking).toEqual([]);
    expect(counts.waiting).toEqual([]);
  });
});

// The page of all projects holds no items but the waiting ones: the title of the item a question
// is about travels with the question, so its row names it as the project's Te toca does.
describe('an assistant question about an item', () => {
  it('carries the title of the item, waiting or not', () => {
    const project = memoryProject();
    addCollection(project, { name: 'tasks' });
    const { id } = createItem(project, {
      collection: 'tasks',
      title: 'Turtle',
      fields: { description: 'x' },
      actor: bot,
    });
    declareAssistant(project.db, 'sol');
    sayAsAssistant(project, { agent: 'sol', text: `${id}: hand it on?`, options: ['Yes', 'No'] });

    expect(countsOf(project).asking).toMatchObject([
      { kind: 'assistant', about: id, aboutTitle: 'Turtle' },
    ]);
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
  // «Ausente» is only of a session known to have ended (0.37 review): with its session open or
  // unknown the agent is «sin noticias», as the item's row and the project's own menu say it.
  it.each([
    { session: 'unknown', says: 'silent' },
    { session: 'closed', says: 'away' },
  ])('keeps an agent that left an item stuck, session $session, as $says', ({ session, says }) => {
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
    if (session === 'closed') {
      // Its harness is a process that no longer runs (an id the system never hands out).
      noteHarness(project.db, 'claude', 999_999_999, past, true, Date.parse(past()));
    }

    // Only the one that left something stuck is listed.
    expect(countsOf(project).agents).toEqual([
      { name: 'claude', status: says, holding: 0, ...(says === 'silent' && { noNews: true }) },
    ]);
  });
});
