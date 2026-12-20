import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliAt, tempGitRepo } from '../cli/testing.ts';
import { creatures, step } from '../core/board/testing.ts';
import { pairDevice } from './devices.ts';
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

  it('turns on only when an agent took a task of the person’s own boards', () => {
    expect(phoneOffer(project, machine).taken).toBe(false);
    publishAs(project, board(), 'bmot');
    const id = make();
    // A task nobody took is nothing a phone would answer yet.
    expect(phoneOffer(project, machine).taken).toBe(false);
    claimItem(project, { id, actor: worker });
    expect(phoneOffer(project, machine).taken).toBe(true);
  });

  it('is said paired as soon as a phone is, and says what a phone would be told', () => {
    expect(phoneOffer(project, machine)).toMatchObject({ paired: false, notices: false });
    pairDevice(machine, 'Phone');
    expect(phoneOffer(project, machine).paired).toBe(true);
    // Notices need HTTPS: only the Tailscale transport promises them.
    choosePhoneTransport(machine, { transport: 'tailscale', tailscaleHost: 'pc.example.ts.net' });
    expect(phoneOffer(project, machine).notices).toBe(true);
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

  it('promises notices only over HTTPS, and nothing once a phone is paired', () => {
    publishAs(project, board(), 'bmot');
    make();
    choosePhoneTransport(machine, { transport: 'tailscale', tailscaleHost: 'pc.example.ts.net' });
    const hint = phoneHint(project, machine) ?? '';
    expect(hint).toContain('tells them when something waits');
    expect(hint).not.toContain('never promise');
    pairDevice(machine, 'Phone');
    expect(phoneHint(project, machine)).toBeUndefined();
  });
});
