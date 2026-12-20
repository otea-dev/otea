import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { postPersonMessage } from '../app/conversation.ts';
import { pairDevice } from '../app/devices.ts';
import { withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The assistant tells the person there is a phone once, in its answer to their first request, and
// the command that makes that item says so (the assistant's text does not carry it at every turn).
// It is told only while no phone is paired, and only the first time.
describe('the one sentence about the phone, in the assistant’s first request', () => {
  let repo: TempRepo;
  let sol: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    await cliAt(repo.dir)('init', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Changes', '--template', 'changes', '--lang', 'en');
    declareProfiles(repo.dir, 'sol');
    sol = cliAt(repo.dir, { OTEA_AGENT: 'sol' });
    await sol('profile', '--role', 'assistant', '--as', 'sol');
  });
  afterEach(() => repo.remove());

  const person = (text: string) => {
    const project = openProject(repo.dir);
    try {
      return postPersonMessage(project, { text, files: [] }).message.id;
    } finally {
      project.db.close();
    }
  };
  const make = (title: string) =>
    sol(
      ...['create', '--collection', 'Changes', '--title', title],
      ...['--field', 'What I want=x', '--from-message', String(person(title)), '--as', 'sol'],
    );

  it('says it on the first item, never on the second, and not to a person with a phone paired', async () => {
    const first = await make('Fix the footer');
    expect(first.code, first.err).toBe(0);
    expect(first.out).toContain('Settings › Phone');
    expect(first.out).toContain('never promise');

    const second = await make('Fix the header');
    expect(second.code, second.err).toBe(0);
    expect(second.out).not.toContain('Settings › Phone');
  });

  it('says nothing when a phone is already paired', async () => {
    withMachine(process.env, (machine) => pairDevice(machine, 'Phone'));
    const first = await make('Fix the footer');
    expect(first.code, first.err).toBe(0);
    expect(first.out).not.toContain('Settings › Phone');
    withMachine(process.env, (machine) => machine.prepare('DELETE FROM devices').run());
  });
});
