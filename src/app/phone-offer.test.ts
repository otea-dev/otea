import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliAt, tempGitRepo } from '../cli/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { listBoards } from '../store/boards.ts';
import { pairDevice } from './devices.ts';
import { judgeHistory, setGuideOn } from './guide-state.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { memoryMachine } from './machine.ts';
import { choosePhoneTransport } from './phone.ts';
import { phoneHint, phoneOffer } from './phone-offer.ts';
import { openProject, type Project } from './project.ts';
import { publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const worker = { kind: 'agent' as const, name: 'motorw' };

// What decides whether Otea may tell the person there is a phone is one reading, so the desk's note,
// its fixed way in, the assistant's one sentence and the pairing never disagree.
describe('the phone offer', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let project: Project;
  const machine = memoryMachine();

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    project = openProject(repo.dir);
    for (const { id } of machine.prepare('SELECT id FROM devices').all() as { id: string }[])
      machine.prepare('DELETE FROM devices WHERE id = ?').run(id);
    machine.prepare('DELETE FROM phone').run();
  });
  afterEach(async () => {
    project.db.close();
    await repo.remove();
  });

  const board = () => {
    const def = creatures();
    def.name = 'Motor';
    def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
    def.form = [{ ref: 'fdesc', required: true }];
    return def;
  };
  const make = (title = 'Camera') =>
    createItem(
      project,
      { collection: 'Motor', title, fields: { fdesc: 'x' }, actor: you },
      undefined,
    ).id;
  // Not paired: the facts that decide whether to tell.
  const unpaired = () => {
    const offer = phoneOffer(project, machine);
    if (offer.paired) throw new Error('a phone is paired');
    return offer;
  };

  it('turns on only when an agent took a task of the person’s own boards', () => {
    expect(unpaired().taken).toBe(false);
    publishAs(project, board(), 'bmot');
    const id = make();
    // A task nobody took is nothing a phone would answer yet.
    expect(unpaired().taken).toBe(false);
    claimItem(project, { id, actor: worker });
    expect(unpaired().taken).toBe(true);
  });

  // The built-in Requests board is where a board an agent drafts waits: an agent that takes that
  // task has taken nothing of the person's own boards.
  it('never counts what an agent took on the built-in Requests board', () => {
    const requests = listBoards(project.db).find((row) => row.builtin)?.collection;
    expect(requests).toBeTruthy();
    const { id } = createItem(
      project,
      {
        collection: requests ?? '',
        title: 'Draft a board',
        fields: { 'Qué necesitas': 'a board' },
        actor: you,
      },
      undefined,
    );
    claimItem(project, { id, actor: worker });
    expect(unpaired().taken).toBe(false);
  });

  it('is said paired as soon as a phone is, and then says nothing else', () => {
    expect(unpaired().notices).toBe(false);
    pairDevice(machine, 'Phone');
    // Nothing else is read once a phone is paired: no query of the project's, no transport.
    expect(phoneOffer(project, machine)).toEqual({ paired: true });
  });

  it('says a phone can be sent notices only over the Tailscale transport', () => {
    expect(unpaired().notices).toBe(false);
    // Notices need HTTPS: only the Tailscale transport can send them.
    choosePhoneTransport(machine, { transport: 'tailscale', tailscaleHost: 'pc.example.ts.net' });
    expect(unpaired().notices).toBe(true);
    choosePhoneTransport(machine, { transport: 'lan', tailscaleHost: null });
    expect(unpaired().notices).toBe(false);
  });

  it('gives the assistant its one sentence on the first request only, and only with no phone', () => {
    expect(phoneHint(project, machine)).toBeUndefined();
    publishAs(project, board(), 'bmot');
    make('First');
    const hint = phoneHint(project, machine);
    expect(hint).toContain('Settings › Phone');
    // Over the home network the phone is told to promise no notices.
    expect(hint).toContain('never promise');
    make('Second');
    expect(phoneHint(project, machine)).toBeUndefined();
  });

  // The phone is told once: the screen says it (the first task's moment, or the card where the guide is
  // off or already told it), so the assistant keeps its sentence only where no desk has been to the
  // project to say it. A desk that has looked and has the guide off, or the card put away, is a
  // person's choice: it does not bring the sentence back.
  it('leaves the sentence to the screen once a desk has looked at the project', () => {
    publishAs(project, board(), 'bmot');
    make('First');
    // Nobody has opened a desk on this project: the assistant's sentence is all there is.
    expect(phoneHint(project, machine)).toContain('Settings › Phone');
    // A desk looked (the guide read the project's history), and then nothing brings it back.
    judgeHistory(machine, () => [project]);
    expect(phoneHint(project, machine)).toBeUndefined();
    setGuideOn(machine, false);
    expect(phoneHint(project, machine)).toBeUndefined();
  });

  it('promises notices only over HTTPS and only once the person turns them on, nothing once paired', () => {
    publishAs(project, board(), 'bmot');
    make();
    choosePhoneTransport(machine, { transport: 'tailscale', tailscaleHost: 'pc.example.ts.net' });
    const hint = phoneHint(project, machine) ?? '';
    expect(hint).toContain('can send them notices once they turn them on in it');
    expect(hint).not.toContain('never promise');
    pairDevice(machine, 'Phone');
    expect(phoneHint(project, machine)).toBeUndefined();
  });
});
