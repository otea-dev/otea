import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_GUIDE } from '../core/agent-guide.ts';
import { type Cli, cliAt, seedOnce, type TempRepo } from './testing.ts';

// A start reads only what changes for the agent that asks: the session Otea printed the guide to gets
// the boards and what it holds; anyone else gets the guide, and --full prints it to whoever asks.
const GUIDE = AGENT_GUIDE.split('\n')[1] as string;
const PRINTED = 'The guide was printed to this session at';
const PROFILE = ['--model', 'm', '--effort', 'high', '--harness', 'codex'];

describe('what otea board gives at a start', () => {
  let repo: TempRepo;
  let otea: Cli;
  const seed = seedOnce(async (_run, dir) => {
    const person = cliAt(dir);
    await person('init', '--local', '--template', 'none');
    await person('board', 'add', 'Changes', '--template', 'changes', '--lang', 'en');
    const made = await person(
      ...['create', '--collection', 'Changes', '--title', 'Bigger button'],
      ...['--field', 'What I want=A bigger save button', '--as', 'sol'],
    );
    if (made.code !== 0) throw new Error(made.err);
  });

  beforeEach(() => {
    ({ repo, otea } = seed.fresh());
  });
  afterEach(() => repo.remove());

  // The join text's own order: the profile first, then the board.
  it('gives the guide to an agent that declares itself and then reads the board, once', async () => {
    await otea('profile', ...PROFILE, '--as', 'quill');
    const first = await otea('board', '--as', 'quill');
    expect(first.out).toContain(GUIDE);
    const taken = await otea('next', '--claim', '--as', 'quill', '--json');
    const { item } = JSON.parse(taken.out) as { item: string | null };
    expect(item, taken.out + taken.err).not.toBeNull();

    const again = await otea('board', '--as', 'quill');
    expect(again.out).not.toContain(GUIDE);
    expect(again.out).toContain(PRINTED);
    expect(again.out).toContain('otea board Changes');
    expect(again.out).toContain(`You hold ${item}`);
    expect(again.out).toContain('otea board --full');
    expect(again.out.length).toBeLessThan(first.out.length / 3);

    const whole = await otea('board', '--full', '--as', 'quill');
    expect(whole.out).toContain(GUIDE);
  }, 60_000);

  // A new session or a subagent under a name used before declares itself first: it has read nothing.
  it('gives it whole again once the name declares itself again', async () => {
    await otea('profile', ...PROFILE, '--as', 'quill');
    expect((await otea('board', '--as', 'quill')).out).toContain(GUIDE);
    await otea('profile', ...PROFILE, '--as', 'quill');

    expect((await otea('board', '--as', 'quill')).out).toContain(GUIDE);
  }, 60_000);

  // Being the assistant by its role is no proof it was printed the guide.
  it('gives the assistant the guide the first time too', async () => {
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    const index = await otea('board', '--as', 'sol');
    expect(index.out).toContain(GUIDE);
    expect(index.out).toContain('otea board Changes');
  }, 60_000);
});
