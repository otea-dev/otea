import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assistantView } from '../app/assistant-waiting.ts';
import { listConversation } from '../app/conversation.ts';
import { firstOpen } from '../app/first-open.ts';
import { openProject } from '../app/project.ts';
import { rolePrompt } from '../core/agent-prompts.ts';
import { type Cli, cliAt, declareProfiles, removeOnceReleased, tempGitRepo } from './testing.ts';

// The person pastes the assistant's text and watches the Assistant view. What the text tells its
// first session to do (greet there, and with no boards open the onboarding) is what lands in the
// conversation the view reads: the message the commands of the text make appears at once, and the
// project stops being at its first open, so the card «Todavía no hay asistente» gives way to it.
describe('the first message of an assistant, in the conversation the desk shows', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;

  beforeAll(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir);
    const made = await otea('init', '--local', '--template', 'none');
    if (made.code !== 0) throw new Error(made.err);
    declareProfiles(repo.dir, 'sol');
  }, 60_000);

  afterAll(() => removeOnceReleased(repo.dir), 30_000);

  it('shows the greeting and first question the text asks for, and ends the first open', async () => {
    // What the text tells it to run, with its own name: the commands are the text's, checked here.
    const text = rolePrompt('assistant', 'en', { name: 'sol' });
    expect(text).toContain('otea say "<text>" --as sol');
    expect(text).toContain('otea board --as sol');

    const project = openProject(repo.dir);
    try {
      expect(firstOpen(project)).toBe(true);
      expect(assistantView(project.db)).toBeUndefined();
    } finally {
      project.db.close();
    }

    const declared = await otea('profile', '--role', 'assistant', '--as', 'sol');
    expect(declared.code, declared.err).toBe(0);
    // With no board yet, the first message greets and opens the onboarding.
    const board = await otea('board', '--as', 'sol');
    expect(board.out).toContain('No boards yet');
    const said = await otea(
      'say',
      'Hello, I read the project. What is it for, and who reviews the work?',
      '--as',
      'sol',
    );
    expect(said.code, said.err).toBe(0);

    const after = openProject(repo.dir);
    try {
      const { messages } = listConversation(after);
      expect(messages.map(({ by, text }) => [by, text])).toContainEqual([
        'sol',
        'Hello, I read the project. What is it for, and who reviews the work?',
      ]);
      expect(assistantView(after.db)?.name).toBe('sol');
      expect(firstOpen(after)).toBe(false);
    } finally {
      after.db.close();
    }
  }, 60_000);
});
