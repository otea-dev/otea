import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_GUIDE, agentGuideFor } from '../core/agent-guide.ts';
import { designPrompt, rolePrompt } from '../core/agent-prompts.ts';
import { type Cli, cliAt, tempGitRepo } from './testing.ts';

// The English desk says Assistant, Notes and Your turn (Asistente, Notas and Te toca are its Spanish
// names, and «Hablar» was the old Spanish name of the Assistant view): what Otea tells an agent in
// English, the CLI's help, the role texts and the guide, says them so too, and the command is
// `otea notes` as the desk says. The Spanish texts say Asistente and Notas. Neither language says
// Bandeja, Inbox, Hablar or Talk any more.
const SPANISH_NAMES = /\b(Bandeja|bandeja|Inbox|Hablar|Te toca|Te espera)\b/;

const found = (text: string) => text.match(new RegExp(SPANISH_NAMES, 'g')) ?? [];

describe('what Otea says to an agent in English', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;

  beforeEach(() => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  });

  afterEach(() => repo.remove());

  it('names Talk and Notes in the CLI help, and the command is otea notes', async () => {
    const help = (await otea('help', 'all')).out;

    expect(found(help)).toEqual([]);
    expect(help).toContain('otea notes');
    expect(help).toContain('Notes');
  });

  it('names them in the role texts and the guide', () => {
    const texts = [
      ...(['assistant', 'worker', 'refiner'] as const).map((role) =>
        rolePrompt(role, 'en', { board: 'Changes', name: 'ana' }),
      ),
      rolePrompt('assistant', 'en', { ownBoards: true }),
      designPrompt('en'),
      AGENT_GUIDE,
      agentGuideFor(true),
    ];

    for (const text of texts) expect(found(text)).toEqual([]);
  });

  it('keeps the Spanish names in the Spanish role texts', () => {
    expect(rolePrompt('assistant', 'es', {})).toContain('en Asistente');
    expect(rolePrompt('assistant', 'es', {})).not.toContain('Hablar');
    expect(rolePrompt('assistant', 'es', {})).toContain('Notas');
    expect(rolePrompt('assistant', 'es', {})).not.toMatch(/bandeja/i);
  });

  it('names them in what the commands answer', async () => {
    await otea('init', '--local', '--template', 'none');

    const empty = await otea('notes');
    const missing = await otea('notes', 'B-9');
    const told = await otea('escalate', 'B-9', 'a problem');

    for (const result of [empty, missing, told]) {
      expect(found(`${result.out}\n${result.err}`), result.err).toEqual([]);
    }
    expect(empty.out).toContain('Notes is empty');
  });
});
