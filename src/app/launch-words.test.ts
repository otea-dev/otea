import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rolePrompt, shellName } from '../core/agent-prompts.ts';
import { creatures } from '../core/board/testing.ts';
import { assistantWake, declareAssistant, startAssistantWait, wakeText } from './assistant.ts';
import { setAssistantAgents } from './assistant-agents.ts';
import { createItem } from './items.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

// Three steps the assistant that launches a worker no longer takes: it reads no text of the worker's,
// it looks at nothing after a review's notice, and nothing after its worker ends well.

const LINE =
  '«Your task is what this prints; run it in the project folder: otea prompt --role worker --board ';
const LINE_ES =
  '«Tu tarea es lo que imprime esto; ejecútalo en la carpeta del proyecto: otea prompt --role worker --board ';

describe('the assistant’s text on launching (rules 5 and 6)', () => {
  const variants = [
    ['yes', {}],
    ['held', { direct: true }],
    ['ask', { agents: 'ask' }],
    ['ask, held', { agents: 'ask', direct: true }],
  ] as const;
  for (const [name, facts] of variants) {
    it.each(['en', 'es'] as const)(`has the worker read its own text (${name}, %s)`, (lang) => {
      const text = rolePrompt('assistant', lang, { name: 'sol', ownBoards: true, ...facts });
      const rule = text.split('\n').find((line) => line.startsWith('5. ')) ?? '';

      expect(rule).toContain(`${lang === 'es' ? LINE_ES : LINE}"<`);
      expect(rule).toContain(
        lang === 'es' ? 'no lo ejecutes ni lo copies' : 'never run or copy it yourself',
      );
    });
  }

  it.each(['en', 'es'] as const)('needs no look when a worker ends well (%s)', (lang) => {
    const quiet = lang === 'es' ? 'no ejecutes ni digas nada' : 'run and say nothing';
    const held =
      lang === 'es'
        ? 'escribe solo `@otea nothing` salvo que'
        : 'write only `@otea nothing` unless';
    expect(rolePrompt('assistant', lang, { name: 'sol', ownBoards: true })).toContain(quiet);
    const direct = rolePrompt('assistant', lang, { name: 'sol', ownBoards: true, direct: true });
    expect(direct).toContain(held);
    expect(direct).not.toContain(quiet);
  });

  it('keeps the launch words out where the person lets it start no agent', () => {
    const text = rolePrompt('assistant', 'en', { name: 'sol', ownBoards: true, agents: 'no' });
    expect(text).not.toContain('Your task is what this prints');
  });
});

describe('the wakes', () => {
  let project: Project;
  let time = Date.parse('2026-12-31T10:00:00.000Z');
  const now = () => new Date(time).toISOString();
  let id: string;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    id = createItem(
      project,
      {
        collection: 'Criaturas',
        title: 'Rana',
        fields: { fdesc: 'Lenta' },
        actor: { kind: 'agent', name: 'sol' },
      },
      now,
    ).id;
  });

  afterEach(() => project.db.close());

  const unheard = (talk?: 'direct') => {
    const wait = { ...startAssistantWait(now), talk };
    assistantWake(project, wait, now);
    time += 3 * 60_000;
    return assistantWake(project, wait, now)?.text ?? '';
  };

  it.each([
    ['by hand', undefined, 'say nothing'],
    ['held', 'direct', 'write only `@otea nothing`'],
  ] as const)('launches in one step (%s)', (_name, talk, end) => {
    const text = unheard(talk);

    expect(text).toContain(`${id} (board Criaturas)`);
    expect(text).toContain(`${LINE}Criaturas --as "<worker name>"»`);
    expect(text).toContain('Do not run that command yourself or copy its text');
    // Without subagents, rule 8 has the command run for the text it gives the person.
    expect(text).toContain(
      'If you cannot launch background subagents, follow rule 8 instead, which needs that text.',
    );
    expect(text).toContain(`run nothing and ${end}, unless it failed, asks or left work`);
  });

  it('quotes a board whose name has spaces, for bash and PowerShell', () => {
    publishAs(project, { ...creatures(), name: 'Cosas rápidas' }, 'qk01', now);
    createItem(
      project,
      {
        collection: 'Cosas rápidas',
        title: 'Sapo',
        fields: { fdesc: 'Rápido' },
        actor: { kind: 'agent', name: 'sol' },
      },
      now,
    );

    const text = unheard();

    expect(text).toContain('otea prompt --role worker --board "<board>" --as "<worker name>"»');
    expect(shellName('Cosas rápidas')).toBe('"Cosas rápidas"');
    expect(shellName('Criaturas')).toBe('Criaturas');
    // Double quotes would let either shell read it.
    expect(shellName('Precio $ hoy')).toBe("'Precio $ hoy'");
  });

  it.each(['ask', 'no'] as const)('says what it said before where the setting is %s', (mode) => {
    setAssistantAgents(project, mode);

    expect(unheard()).toBe(
      `${id} (board Criaturas) waits for an agent and nobody is listening. Launch a worker for the board (otea prompt --role worker --board Criaturas), or tell the person.`,
    );
  });

  it.each([undefined, 'direct'] as const)('a review’s notice asks for no look (%s)', (talk) => {
    const text = wakeText({ kind: 'ready_for_review', ref: id, text: 'Rana' }, talk);

    expect(text).not.toContain('otea show');
    expect(text).toContain('advice included: run no');
  });
});
