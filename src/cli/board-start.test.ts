import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_GUIDE } from '../core/agent-guide.ts';
import { type Cli, cliAt, seedOnce, type TempRepo } from './testing.ts';

// A start reads only what changes for the agent that asks: one told already (the assistant by its own
// text, or one that declared its profile in this session) gets the boards and what it holds; anyone
// else gets Otea's guide, and --full prints it to whoever asks for it.
const GUIDE = AGENT_GUIDE.split('\n')[1] as string;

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

  it('gives the guide to an agent not told yet, and only the boards once it declared itself', async () => {
    const first = await otea('board', '--as', 'quill');
    expect(first.out).toContain(GUIDE);
    const taken = await otea(
      ...['next', '--claim', '--model', 'm', '--effort', 'high', '--harness', 'codex'],
      ...['--as', 'quill', '--json'],
    );
    const { item } = JSON.parse(taken.out) as { item: string | null };
    expect(item, taken.out + taken.err).not.toBeNull();

    const again = await otea('board', '--as', 'quill');
    expect(again.out).not.toContain(GUIDE);
    expect(again.out).toContain('otea board Changes');
    expect(again.out).toContain(`You hold ${item}`);
    expect(again.out).toContain('otea board --full');
    expect(again.out.length).toBeLessThan(first.out.length / 3);

    const whole = await otea('board', '--full', '--as', 'quill');
    expect(whole.out).toContain(GUIDE);
  }, 60_000);

  it('does not repeat it to the assistant, whose own text holds the rules', async () => {
    await otea('profile', '--role', 'assistant', '--as', 'sol');
    const index = await otea('board', '--as', 'sol');
    expect(index.out).not.toContain(GUIDE);
    expect(index.out).toContain('otea board Changes');
  }, 60_000);
});
