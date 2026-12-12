import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantWake, startAssistantWait } from '../app/assistant.ts';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { approveItem, handoffItem } from '../app/next.ts';
import { listAgents } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { selectPickups } from '../store/assistant.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo, until } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const motorw = { kind: 'agent' as const, name: 'motorw' };
const tienda = { kind: 'agent' as const, name: 'tienda' };

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Review of #693: the worker an approval wakes is on its way to claim it, but its wait RETURNED with
// the item (endWaiting), so it no longer counts as waiting. It is given a moment from then, until it
// claims the item or something else, or its session ends; only then is the assistant told to launch a
// worker. The real sequence: a worker waits, the person approves, its `otea wait` returns.
describe('the worker an approval woke', () => {
  let repo: TempRepo;
  let project: Project;
  let id: string;
  let tiendaCli: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'sol', 'tienda', 'motorw');
    await cliAt(repo.dir)('profile', '--role', 'assistant', '--as', 'sol');
    tiendaCli = cliAt(repo.dir, { OTEA_AGENT: 'tienda' });
    project = openProject(repo.dir);
    publishAs(project, board(), 'bmot');
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
    claimItem(project, { id, actor: motorw });
    handoffItem(project, { id, actor: motorw, channel: 'cli' });
  });

  afterEach(async () => {
    project.db.close();
    await repo.remove();
  });

  // The worker waits for the board, the person approves, and its wait returns with the item.
  const approvedWhileWaiting = async () => {
    const waiting = tiendaCli(
      'wait',
      '--turn',
      'agent',
      '--unclaimed',
      '--collection',
      'Motor',
      '--timeout',
      '60',
    );
    await until(
      () => listAgents(project.db).find(({ name }) => name === 'tienda')?.waiting === true,
      20_000,
    );
    approveItem(project, { id, actor: you, channel: 'ui' });
    const done = await waiting;
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(id);
    // Its wait ended: it no longer counts as waiting.
    expect(listAgents(project.db).find(({ name }) => name === 'tienda')?.waiting).toBe(false);
    const [pickup] = selectPickups(project.db);
    expect(pickup).toMatchObject({ item: id, agent: 'tienda' });
    return Date.parse(pickup?.at ?? '');
  };

  // The assistant's wait: looks every few seconds, the clock `ms` after the worker was woken.
  const watching = (base: number) => {
    const wait = startAssistantWait(() => new Date(base - 1000).toISOString());
    const at = (ms: number) => () => new Date(base + ms).toISOString();
    // What it was told first (a review is ready, a landing) is read and let go.
    for (let n = 0; n < 6; n++) assistantWake(project, wait, at(0), () => true);
    return (ms: number) => {
      const woke = assistantWake(project, wait, at(ms), () => true);
      return woke?.kind === 'unheard' ? woke : undefined;
    };
  };

  it('gives it the grace: no launch notice at 10 s or 60 s, one after 75 s if it did not claim', async () => {
    const base = await approvedWhileWaiting();
    const look = watching(base);

    expect(look(10_000)).toBeUndefined();
    expect(look(60_000)).toBeUndefined();
    expect(look(80_000)).toBeUndefined();
    const woke = look(86_000);
    expect(woke?.items).toEqual([id]);
    expect(woke?.text).toContain(`${id} (board Motor)`);
    // Once.
    expect(look(120_000)).toBeUndefined();
  }, 60_000);

  it('keeps the first moment when the same worker waits again and is given the same item', async () => {
    const base = await approvedWhileWaiting();
    // It waits again and the item, still unclaimed, wakes it once more at once.
    const again = await tiendaCli(
      'wait',
      '--turn',
      'agent',
      '--unclaimed',
      '--collection',
      'Motor',
      '--timeout',
      '60',
    );
    expect(again.code, again.err).toBe(0);
    expect(Date.parse(selectPickups(project.db)[0]?.at ?? '')).toBe(base);

    const look = watching(base);
    expect(look(60_000)).toBeUndefined();
    expect(look(80_000)).toBeUndefined();
    expect(look(86_000)?.items).toEqual([id]);
  }, 60_000);

  it('says nothing when it claims it in time', async () => {
    const base = await approvedWhileWaiting();
    const look = watching(base);
    expect(look(10_000)).toBeUndefined();

    claimItem(project, { id, actor: tienda }, () => new Date(base + 40_000).toISOString());

    for (const ms of [60_000, 80_000, 86_000, 120_000]) expect(look(ms)).toBeUndefined();
  }, 60_000);

  it('is told after one look when nobody was waiting', () => {
    approveItem(project, { id, actor: you, channel: 'ui' });
    const base = Date.now();
    const look = watching(base);

    expect(look(1000)).toBeUndefined();
    expect(look(6000)?.items).toEqual([id]);
  });
});
