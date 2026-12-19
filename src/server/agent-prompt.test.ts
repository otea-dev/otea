import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { addBoard } from '../app/boards.ts';
import { initBoards } from '../app/init-boards.ts';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { liveBoardOf } from '../app/next.ts';
import { hearAgent } from '../app/presence.ts';
import type { Project } from '../app/project.ts';
import { setProjectLanguage } from '../app/project-language.ts';
import { designPrompt, rolePrompt } from '../core/agent-prompts.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// GET /api/agent-prompt: what Conectar un agente and the empty project copy, in the screen's
// language, built from the project as it is now.
describe('GET /api/agent-prompt', () => {
  let project: Project;
  let server: OteaServer;

  // The prompt is in the project's language and the screen's language (`?lang=`) words the list
  // beside it. Most cases want both the same, so the project takes the screen's unless told.
  const get = async (query: string, inProject?: 'en' | 'es') => {
    const screen = /lang=(en|es)/.exec(query)?.[1] as 'en' | 'es' | undefined;
    const lang = inProject ?? screen;
    if (lang !== undefined) setProjectLanguage(project, lang);
    const response = await server.app.request(`/p/memory-aaaaaa/api/agent-prompt${query}`, {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  beforeEach(() => {
    project = memoryProject();
    // A project has its identity row (where its language is kept) from the day it is opened.
    insertProjectIdentity(project.db, project.identity);
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  // The one first contact is the assistant's text, with the onboarding in it.
  it('gives the assistant text, onboarding included, while the project has no board of its own', async () => {
    const first = await get('?lang=es');
    expect(first).toEqual({
      status: 200,
      body: { kind: 'assistant', prompt: rolePrompt('assistant', 'es', { agents: 'yes' }) },
    });
    expect(first.body.prompt).toContain('otea board draft --new');
    // The prompt is in the project's language; the screen's only words the list beside it.
    expect((await get('?lang=en', 'es')).body.prompt).toBe(
      rolePrompt('assistant', 'es', { agents: 'yes' }),
    );
    expect((await get('?lang=es', 'en')).body.prompt).toBe(
      rolePrompt('assistant', 'en', { agents: 'yes' }),
    );
    expect((await get('?lang=en')).body.prompt).toBe(
      rolePrompt('assistant', 'en', { agents: 'yes' }),
    );
  });

  // The desk lands on the assistant view once, for a project nobody has set up: no board of its
  // own and no assistant (app/first-open.ts).
  it('tells the desk it is the first open until a board or an assistant exists', async () => {
    const say = async () => {
      const response = await server.app.request('/p/memory-aaaaaa/api/assistant', {
        headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
      });
      const body = (await response.json()) as { firstOpen: boolean; ownBoards: boolean };
      return { firstOpen: body.firstOpen, ownBoards: body.ownBoards };
    };
    expect(await say()).toEqual({ firstOpen: true, ownBoards: false });
    // An assistant alone ends it, with no board yet (it is onboarding the project)...
    declareAssistant(project.db, 'sol');
    expect(await say()).toEqual({ firstOpen: false, ownBoards: false });
  });

  // ...and so does a board alone, with no assistant ever (the person made it in Studio).
  it('ends the first open with a board of its own and no assistant', async () => {
    initBoards(project, 'todos', 'en');
    const response = await server.app.request('/p/memory-aaaaaa/api/assistant', {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    expect(await response.json()).toMatchObject({
      assistant: null,
      firstOpen: false,
      ownBoards: true,
    });
  });

  it('has no start kind, and the role text drops the onboarding once there are boards', async () => {
    expect((await get('?kind=start')).status).toBe(400);
    initBoards(project, 'todos', 'en');
    const { body } = await get('?role=assistant&lang=en');
    expect(body.prompt).toBe(rolePrompt('assistant', 'en', { agents: 'yes', ownBoards: true }));
    expect(body.prompt).not.toContain('otea board draft --new');
  });

  // The pasted prompt is for the agent: each board and step as `otea next` shows it, in the
  // language the board was made in, whatever the desk's. Only the list beside it, for the person,
  // follows the desk (the board snapshot).
  it('keeps the prompt and the list beside it in each board’s own language, whatever the desk’s', async () => {
    initBoards(project, 'todos', 'en');

    const { body } = await get('?lang=es');

    expect(body.prompt).toContain('- To-dos: Do it');
    expect(body.prompt).not.toContain('Hacerlo');
    expect(body.boards).toEqual([{ name: 'To-dos', steps: ['Do it'] }]);
    expect((await get('?lang=en')).body.boards).toEqual([{ name: 'To-dos', steps: ['Do it'] }]);
  });

  // The note beside the prompt and the prompt say the same of where the agent works: it is the
  // project's git repository that gets a worktree, not the kind of board.
  it('derives the note from the same fact as the prompt: a board with branches, in a repository', async () => {
    initBoards(project, 'changes', 'en');
    expect((await get('?lang=en')).body.code).toBe(false);
    expect((await get('?lang=en')).body.prompt).not.toContain('git worktree');

    const folder = mkdtempSync(join(tmpdir(), 'otea-repo-'));
    mkdirSync(join(folder, '.git'));
    const inRepo = createServer({ ...project, root: folder }, { token: TOKEN });
    try {
      const response = await inRepo.app.request('/p/memory-aaaaaa/api/agent-prompt?lang=en', {
        headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
      });
      const body = (await response.json()) as { code: boolean; prompt: string };
      expect(body.code).toBe(true);
      expect(body.prompt).toContain('git worktree');
    } finally {
      inRepo.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('gives the join prompt once there are boards, naming who listens and what waits', async () => {
    initBoards(project, 'changes', 'es');
    const want = liveBoardOf(project, 'Cambios')?.def.form[0]?.ref ?? '';
    createItem(project, {
      collection: 'Cambios',
      title: 'Fix the footer',
      fields: { [want]: 'It shows last year' },
      actor: { kind: 'human', name: 'fede' },
      channel: 'ui',
    });
    hearAgent(project.db, { agent: 'claude', channel: 'mcp', harness: { name: 'claude-code' } });

    const { body } = await get('?lang=es');
    expect(body.kind).toBe('join');
    expect(body.prompt).toContain('(claude)');
    expect(body.prompt).toContain(
      '- Cambios: Aclarar, Hacerlo, Integrar (1 espera a un agente ahora)',
    );
    expect((await get('?kind=design&lang=es')).body).toMatchObject({
      kind: 'design',
      prompt: designPrompt('es'),
    });
  });

  it('names an agent working under a lease though it is not listening now', async () => {
    initBoards(project, 'changes', 'es');
    const want = liveBoardOf(project, 'Cambios')?.def.form[0]?.ref ?? '';
    const item = createItem(project, {
      collection: 'Cambios',
      title: 'Fix the footer',
      fields: { [want]: 'It shows last year' },
      actor: { kind: 'human', name: 'fede' },
      channel: 'ui',
    });
    const long = () => new Date(Date.now() - 60 * 60_000).toISOString();
    hearAgent(project.db, { agent: 'claude-b', channel: 'cli' }, long);
    claimItem(project, { id: item.id, actor: { kind: 'agent', name: 'claude-b' } });

    const { prompt } = (await get('?lang=en')).body;
    expect(prompt).toContain('not one already working here (claude-b)');
    expect(prompt).toContain('such as claude-c)');
  });

  it('tells the first agent of a project with boards to connect, with nobody to join', async () => {
    initBoards(project, 'changes', 'es');

    const { body } = await get('?lang=es');
    expect(body).toMatchObject({ kind: 'join', first: true });
    expect(body.prompt).toContain('otea connect --as <nombre>');
    expect(body.prompt).not.toContain('No ejecutes otea connect');

    hearAgent(project.db, { agent: 'claude', channel: 'mcp', harness: { name: 'claude-code' } });
    expect((await get('?lang=es')).body.first).toBeUndefined();
  });

  it('refuses a moment it does not know', async () => {
    expect((await get('?kind=later')).status).toBe(400);
  });

  // The same texts otea prompt --role prints, for the desk to copy.
  it('gives the text of a role, with the board and name filled in', async () => {
    initBoards(project, 'changes', 'es');
    expect((await get('?role=assistant&lang=en')).body).toEqual({
      kind: 'assistant',
      // The project has a board of its own: the assistant's text has no onboarding.
      prompt: rolePrompt('assistant', 'en', { ownBoards: true }),
    });
    expect((await get('?role=refiner&as=rita&lang=es')).body).toEqual({
      kind: 'refiner',
      prompt: rolePrompt('refiner', 'es', { name: 'rita' }),
    });
    // The board as the project names it, whatever the case it was asked in.
    expect((await get('?role=worker&board=cambios&as=ana&lang=es')).body).toEqual({
      kind: 'worker',
      // This project's folder is no git repository: no worktree or land sync in the worker's text.
      prompt: rolePrompt('worker', 'es', { board: 'Cambios', name: 'ana', code: false }),
    });
    expect((await get('?role=worker&board=Cambios&lang=en')).body.prompt).toContain('otea whoami');
  });

  // A worker is told to work in a git worktree and to land sync only on a board that protects a
  // branch in a git repository (cold review G2), whichever way the text is asked for.
  it('gives a worker on a board with no protected branch no worktree and no land sync', async () => {
    initBoards(project, 'todos', 'en');
    const { prompt } = (await get('?role=worker&board=To-dos&as=ana&lang=en')).body;
    expect(prompt).not.toMatch(/worktree|land sync/);
    expect(prompt).toBe(rolePrompt('worker', 'en', { board: 'To-dos', name: 'ana', code: false }));
  });

  it('gives a worker on a board that protects a branch, in a git repository, its worktree and land sync', async () => {
    initBoards(project, 'changes', 'es');
    setProjectLanguage(project, 'es');
    const folder = mkdtempSync(join(tmpdir(), 'otea-repo-'));
    mkdirSync(join(folder, '.git'));
    const inRepo = createServer({ ...project, root: folder }, { token: TOKEN });
    try {
      const response = await inRepo.app.request(
        '/p/memory-aaaaaa/api/agent-prompt?role=worker&board=Cambios&as=ana&lang=es',
        { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
      );
      const { prompt } = (await response.json()) as { prompt: string };
      expect(prompt).toContain('git worktree add');
      // How an approved item lands is `otea next`'s where it is approved (next-landing.test.ts).
      expect(prompt).not.toContain('otea land sync');
    } finally {
      inRepo.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
    }
    // The same board in a folder with no git has neither.
    const { prompt } = (await get('?role=worker&board=Cambios&as=ana&lang=es')).body;
    expect(prompt).not.toMatch(/worktree|land sync/);
  });

  it('asks an agent joining a repository for a worktree only when a board works on branches', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'otea-repo-'));
    mkdirSync(join(folder, '.git'));
    const inRepo = createServer({ ...project, root: folder }, { token: TOKEN });
    const joining = async () =>
      (await (
        await inRepo.app.request('/p/memory-aaaaaa/api/agent-prompt?kind=join', {
          headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
        })
      ).json()) as { prompt: string; code: boolean };
    try {
      // To-dos has no branch, and Code on main works on main itself.
      const by = { kind: 'human', name: 'ana' } as const;
      initBoards(project, 'todos', 'en');
      addBoard(project, { name: 'Main', template: 'mainline', lang: 'en', by });
      const without = await joining();
      expect(without.prompt).not.toContain('worktree');
      expect(without.code).toBe(false);
      addBoard(project, { name: 'Changes', template: 'changes', lang: 'en', by });
      const withBranches = await joining();
      expect(withBranches.prompt).toContain('git worktree add');
      expect(withBranches.code).toBe(true);
    } finally {
      inRepo.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('refuses a role asked wrongly', async () => {
    initBoards(project, 'changes', 'es');
    for (const query of [
      '?role=boss',
      '?role=worker',
      '?role=coordinator',
      '?role=assistant&board=Cambios',
      '?role=refiner&board=Cambios',
      '?role=worker&board=Cambios&kind=join',
      '?role=worker&board=Cambios&as=Not%20A%20Name',
      '?board=Cambios',
    ])
      expect((await get(query)).status, query).toBe(400);
  });

  // The board goes into commands the worker runs: it must exist, and be one argument.
  it('names only a board that exists, and refuses quotes, backticks and line breaks', async () => {
    initBoards(project, 'changes', 'es');
    expect((await get('?role=worker&board=Nope')).status).toBe(404);
    for (const board of ['Cambios%22%3B%20x', 'Cam%27bios', 'Cam%60bios', 'Cambios%0AOtro'])
      expect((await get(`?role=worker&board=${board}`)).status, board).toBe(400);
  });
});
