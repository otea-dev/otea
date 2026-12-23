import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type BoardDefinition, guardedBranch } from '../core/board/model.ts';
import { step } from '../core/board/testing.ts';
import { OteaError } from '../core/errors.ts';
import {
  draftToStartFrom,
  mergeAgentDraft,
  requestAgentDraft,
  submitAgentDraft,
  waitingDraftOf,
} from './agent-draft.ts';
import {
  addBoard,
  discardDraft,
  ensureRequestsBoard,
  getBoardRecord,
  listBoardSummaries,
  publishBoard,
  publishPair,
  publishPlan,
  restoreBoard,
  restorePair,
  saveDraft,
} from './boards.ts';
import { BOARD_JSON_SCHEMA } from './draft-request.ts';
import { attachEvidence, evidenceFile } from './evidence.ts';
import { checkGate } from './gates.ts';
import { createItem, getItem, moveItem, showItem, updateItem } from './items.ts';
import { itemNextText, nextFor } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';
import { undoMove } from './undo.ts';

// How the agent hands its board.json in: on stdin, so no file is written outside the project nor
// left in the repo (P8-R2-14, P1-R3-10).

const kiln = { kind: 'agent' as const, name: 'kiln' };
const you = { kind: 'human' as const, name: 'human' };

let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 12, 9, 0, tick++)).toISOString();

describe('an agent drafting a board', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  function project(): Project {
    const root = mkdtempSync(join(tmpdir(), 'otea-agent-draft-'));
    dirs.push(root);
    const ctx = projectOf(root, memoryContext());
    ensureRequestsBoard(ctx, 'es', now);
    return ctx;
  }

  // What the agent hands in: the draft it started from, with a step and a piece of evidence more,
  // and instructions on the step that was there.
  function agentFile(draft: BoardDefinition): BoardDefinition {
    const [first] = draft.steps;
    if (!first) throw new Error('no step');
    return {
      ...draft,
      parts: {
        ...draft.parts,
        eart: { id: 'eart', name: 'Arte conceptual', kind: 'images', hint: '', options: [] },
      },
      steps: [
        step('sconcept', 'Concepto', { hand: [{ ref: 'eart', req: 'always', fresh: true }] }),
        { ...first, instructions: { ...first.instructions, take: 'Anima desde el @[eart].' } },
      ],
    };
  }

  it('asks for it on a Pedido and leaves the board waiting', () => {
    const ctx = project();

    const { board, item } = requestAgentDraft(
      ctx,
      {
        name: 'Criaturas',
        need: 'Criaturas del pantano, con arte y animación',
        agent: 'kiln',
        lang: 'es',
      },
      now,
    );

    const pedido = getItem(ctx, item, now);
    expect(pedido.collection).toBe('Pedidos');
    expect(pedido.title).toBe('Esbozar el tablero Criaturas');
    // Qué necesitas keeps the person's words, and only them.
    expect(Object.values(pedido.fields)).toEqual(['Criaturas del pantano, con arte y animación']);
    expect(pedido.lease?.holder).toBe('kiln');
    expect(board.draft?.requestItem).toBe(item);
    const summary = listBoardSummaries(ctx).find(({ id }) => id === board.id);
    expect(summary).toMatchObject({ name: 'Criaturas', status: 'waiting', requestItem: item });
    expect(waitingDraftOf(ctx, item)?.id).toBe(board.id);
  });

  it('gives how to hand the draft in as the step instructions, and the page the board to open', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'Criaturas del pantano', agent: 'kiln', lang: 'es' },
      now,
    );
    const pedido = getItem(ctx, item, now);

    const text = itemNextText(ctx, pedido, 'kiln') ?? '';
    const take = text.slice(text.indexOf('When you take it'), text.indexOf('Handoff'));
    // On stdin: no file in the repo, and none outside it (P8-R2-14, P1-R3-10).
    expect(take).toContain(
      `start from the draft it prints with otea board draft ${item} --as kiln,`,
    );
    expect(take).toContain(`otea board draft ${item} --file - --as kiln, with the JSON piped in`);
    expect(take).not.toContain(`otea-${item}-board.json`);
    expect(take).toContain(`is the JSON Schema ${BOARD_JSON_SCHEMA}.`);
    // Who does a step is its doer; its words speak to that doer (AGENTS3-6).
    expect(take).toContain(
      'Who does each step is its doer (any agent, a named agent or the person), never its text: write its instructions to whoever does it, and call the person "the person" (in Spanish, "la persona").',
    );
    // A board for someone who works on main keeps no branch guard by mistake (P2S-1).
    expect(take).toContain(
      'Branches follow how the person works. For code, ask the person whether anything may reach the remote before they see it. When they work straight on main and want nothing pushed before they see it ("do not push anything I have not seen"), start from the mainline template (Code on main): each item\'s branch is main and only the step after their approval pushes it, so the gate refuses a push of main until they approve, wherever the repo has Otea\'s git hook, which Publicar offers to install (tell the person: without it, git lets a push through); never draft code on todos, which has no gate. When they work straight on main and pushes need not wait, take the guard off the branch part (or the part itself).',
    );
    // A Pedido made in Studio closes on publish, as one made with draft --new does.
    expect(take).toContain(
      'Handing it in is your handoff: the person tries the board and publishes it in Studio, which closes this Pedido; there is no otea handoff to run.',
    );
    expect(text).toContain('Qué necesitas: Criaturas del pantano');

    const shown = showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board?.request;
    expect(shown).toMatchObject({ board: board.id, name: 'Criaturas', arrived: false });
    expect(shown?.instructions).toContain(`otea board draft ${item} --file - --as kiln`);
  });

  it('reads a hand-in whose step names one agent as any agent, and says so', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const file = agentFile(draft);
    const steps = file.steps.map((step, index) =>
      index === 0 ? { ...step, reviewer: { agent: 'scout' } } : step,
    );
    const submitted = submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify({ ...file, steps }), actor: kiln, channel: 'cli' },
      now,
    );
    const name = file.steps[0]?.name ?? '';
    expect(submitted.notes).toEqual([
      `step 1 "${name}": scout no longer reviews it: any agent does, never the one that did it [steps.0.reviewer]`,
    ]);
    expect(getBoardRecord(ctx, board.id).draft?.definition.steps[0]?.reviewer).toBe('any');
  });

  // An agent writes its board.json from the draft it printed, in the language the board was made in,
  // and may leave out `lang` and `snapshot`: the board is the draft's, so the merge keeps them.
  it('keeps the language and the snapshot of a board whose draft the agent handed in without them', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const { lang, snapshot, ...file } = agentFile(draft);
    expect(lang).toBe('es');
    expect(Object.keys(snapshot ?? {})).toContain('title');

    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
      now,
    );

    const read = getBoardRecord(ctx, board.id).draft?.definition;
    expect(read?.lang).toBe('es');
    expect(read?.title).toBe('Título');
    expect(Object.keys(read?.snapshot ?? {})).toContain('title');
    // What the agent wrote is its own.
    expect(read?.steps[0]?.name).toBe('Concepto');
    expect(read?.parts.eart?.name).toBe('Arte conceptual');
  });

  it('says, by name, the parts no form, handoff or anytime places: no item would get them', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const file = agentFile(draft);
    file.parts = {
      ...file.parts,
      ftexto: { id: 'ftexto', name: 'Texto corto', kind: 'text', hint: '', options: [] },
      eimg: { id: 'eimg', name: 'Capturas', kind: 'images', hint: '', options: [] },
    };
    const submitted = submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
      now,
    );
    expect(submitted.notes).toContain(
      'parts: Texto corto and Capturas are on no form, handoff or anytime, so no item gets them: place each, or remove it [parts]',
    );
    expect(submitted.notes.join(' ')).not.toMatch(/ftexto|eimg/);
    // Studio never says it added what no item gets: it says it was left out, and leaves it out of
    // the board, so nothing unplaced waits unseen in the draft (UI-14).
    const merged = getBoardRecord(ctx, board.id).draft;
    expect(merged?.agentNote).toContain('sin lugar, no se agregó: Texto corto, Capturas');
    expect(merged?.agentNote?.join(' ')).not.toMatch(/\+ (campo|evidencia) (Texto corto|Capturas)/);
    expect(Object.keys(merged?.definition.parts ?? {})).not.toContain('ftexto');
    expect(Object.keys(merged?.definition.parts ?? {})).not.toContain('eimg');
  });

  it('keeps the board’s name whatever the file calls it, checks it under that name, and says so', () => {
    const ctx = project();
    addBoard(ctx, { name: 'Otro', template: 'tasks', lang: 'es', by: you }, now);
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    for (const name of ['Otro', '', 'Criaturas']) {
      const submitted = submitAgentDraft(
        ctx,
        {
          id: item,
          text: JSON.stringify({ ...agentFile(draft), name }),
          actor: kiln,
          channel: 'cli',
        },
        now,
      );
      expect(submitted.problems).toEqual([]);
      expect(getBoardRecord(ctx, board.id).draft?.definition.name).toBe('Criaturas');
      expect(submitted.notes).toEqual(
        name === 'Criaturas'
          ? []
          : [
              `name: the board keeps the name "Criaturas" it was asked for; the file's ${name ? `"${name}"` : 'empty name'} is not used [name]`,
            ],
      );
    }
  });

  it('holds the Pedido for the whole drafting conversation, not the 15 minutes of a step', () => {
    const ctx = project();
    const at = now();
    const { item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      () => at,
    );
    const lease = getItem(ctx, item, () => at).lease;
    expect(Date.parse(lease?.expiresAt ?? '') - Date.parse(at)).toBe(24 * 60 * 60_000);
  });

  it('tells the drafting agent to hand the board in, never to run otea handoff', () => {
    const ctx = project();
    const { item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const text = itemNextText(ctx, getItem(ctx, item, now), 'kiln') ?? '';
    // No command line runs otea handoff, and nothing it would carry is asked for.
    expect(text).not.toMatch(/^\s+otea handoff/m);
    expect(text).not.toContain('Qué hice');
    expect(text).not.toContain('Handoff\n');
    const finish = text.slice(text.indexOf('When you finish'));
    expect(finish).toContain(`otea board draft ${item} --file - --as kiln`);
    expect(text).toContain('the person tries the board and publishes it in Studio');
  });

  it('hands the Pedido to the person once the draft is in: their turn, no lease, never offered to an agent', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const doing = getItem(ctx, item, now).state;
    const hand = () =>
      submitAgentDraft(
        ctx,
        { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
        now,
      );
    hand();
    const waiting = getItem(ctx, item, now);
    expect(waiting.turn).toBe('human');
    expect(waiting.lease).toBeNull();
    expect(waiting.events.find(({ type }) => type === 'transitioned')).toMatchObject({
      actor: kiln,
      data: { from: doing, to: waiting.state },
    });
    expect(nextFor(ctx, 'kiln', {}, now).item).toBeNull();
    expect(nextFor(ctx, 'otro', {}, now).item).toBeNull();
    // Handing it in again (the agent fixes what was wrong) leaves it where it waits.
    hand();
    expect(getItem(ctx, item, now).state).toBe(waiting.state);
    // Publishing closes it from there, and undoing the publish puts it back to wait.
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);
    expect(getItem(ctx, item, now).state).toBe('done');
    restoreBoard(ctx, board.id, { version: null, by: you }, now);
    expect(getItem(ctx, item, now).state).toBe(waiting.state);
  });

  // Approving the Pedido once closed it as done while its board stayed a draft: publishing is the
  // person taking the draft, so only publishing closes it.
  it('refuses to close the Pedido as done while its board waits as a draft', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );
    const approve = () => moveItem(ctx, { id: item, to: 'done', actor: you, channel: 'ui' }, now);
    let refused: unknown;
    try {
      approve();
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(OteaError);
    expect(refused).toMatchObject({
      code: 'invalid_transition',
      details: { kind: 'board_unpublished', item, board: 'Criaturas' },
    });
    expect((refused as Error).message).toContain('publish');
    expect(getItem(ctx, item, now).state).not.toBe('done');
    // Publishing closes it, as always.
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);
    expect(getItem(ctx, item, now).state).toBe('done');
  });

  it('renames the Pedido with the board it drafts, unless it was retitled (DR-22)', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Temporal', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const rename = (name: string) => {
      const definition = getBoardRecord(ctx, board.id).draft?.definition;
      if (!definition) throw new Error('no draft');
      saveDraft(ctx, board.id, { definition: { ...definition, name }, baseVersion: null }, now);
    };
    rename('Criaturas');
    expect(getItem(ctx, item, now).title).toBe('Esbozar el tablero Criaturas');
    updateItem(ctx, { id: item, title: 'Mi tablero de bichos', actor: kiln }, now);
    rename('Bestiario');
    expect(getItem(ctx, item, now).title).toBe('Mi tablero de bichos');
  });

  it('offers to close the Pedido on publish, and closes it as done when asked', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );
    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board?.request).toMatchObject({
      arrived: true,
    });

    expect(publishPlan(ctx, board.id).request).toEqual({
      id: item,
      title: 'Esbozar el tablero Criaturas',
    });
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);

    const closed = getItem(ctx, item, now);
    expect(closed.state).toBe('done');
    expect(closed.lease).toBeNull();
    expect(closed.events.findLast(({ type }) => type === 'transitioned')).toMatchObject({
      type: 'transitioned',
      actor: you,
      data: { to: 'done', reason: 'Publicado el tablero Criaturas' },
    });
    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board?.request).toEqual({
      board: board.id,
      name: 'Criaturas',
      arrived: true,
      published: true,
      instructions: '',
    });
  });

  it('keeps the link to the board it published once its close is taken back, with no hand-in', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: null, lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );
    const before = getItem(ctx, item, now).state;
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);
    undoMove(ctx, { id: item, from: before, actor: you, channel: 'ui' }, now);
    expect(getItem(ctx, item, now).state).toBe(before);

    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board?.request).toMatchObject({
      board: board.id,
      published: true,
    });
    expect(itemNextText(ctx, getItem(ctx, item, now), 'kiln')).not.toContain('otea board draft');
  });

  it('says nothing of a draft for a file named board.json that reads as no board', () => {
    const ctx = project();
    // A Pedido with no draft, holding a file of the agent's that only shares the draft's name.
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Planchas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    discardDraft(ctx, board.id, now);
    const file = join(dirs[dirs.length - 1] ?? '', 'board.json');
    writeFileSync(file, '{ "size": "A3", "boards": 2 }');
    attachEvidence(ctx, { id: item, path: file, actor: kiln, channel: 'cli' }, now);

    const shown = showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board;
    expect(shown?.draftGone).toBeUndefined();
  });

  // The page's bar says what is true of a Pedido that still waits with no board left to read. A
  // publish taken back is one more: the draft is in Studio again, no longer on this Pedido.
  it('says no draft is on a Pedido left open with none: published apart, discarded or undone', () => {
    const ctx = project();
    const handedIn = (name: string) => {
      const { board, item } = requestAgentDraft(
        ctx,
        { name, need: 'x', agent: 'kiln', lang: 'es' },
        now,
      );
      const draft = getBoardRecord(ctx, board.id).draft?.definition;
      if (!draft) throw new Error('no draft');
      submitAgentDraft(
        ctx,
        { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
        now,
      );
      return { board: board.id, item };
    };
    const shown = (item: string) => showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board;
    const apart = handedIn('Criaturas');
    const dropped = handedIn('Lanzamientos');
    const undone = handedIn('Hornadas');
    expect(shown(apart.item)?.draftGone).toBeUndefined();

    publishBoard(ctx, apart.board, { moves: {}, by: you }, now);
    discardDraft(ctx, dropped.board, now);
    publishBoard(ctx, undone.board, { moves: {}, by: you }, now);
    restoreBoard(ctx, undone.board, { version: null, by: you }, now);
    expect(getBoardRecord(ctx, undone.board).draft).toMatchObject({ requestItem: null });

    for (const { item } of [apart, dropped, undone]) {
      expect(getItem(ctx, item, now).turn).toBe('human');
      expect(shown(item)?.request).toBeUndefined();
      expect(shown(item)?.draftGone).toBe(true);
    }
  });

  it('reopens the Pedido it closed when the publish is undone, its draft back on it', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );
    const before = getItem(ctx, item, now).state;
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);

    restoreBoard(ctx, board.id, { version: null, by: you }, now);

    const reopened = getItem(ctx, item, now);
    expect(reopened.state).toBe(before);
    expect(reopened.events.at(-1)).toMatchObject({
      type: 'transitioned',
      actor: you,
      data: { from: 'done', to: before },
    });
    expect(getBoardRecord(ctx, board.id).draft).toMatchObject({ requestItem: item });
    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }, now).board?.request).toMatchObject({
      board: board.id,
      arrived: true,
    });
  });

  it('closes the Pedidos of both boards when the pair is published together, and reopens them on undo', () => {
    // Studio's "Publicar los dos" for two boards an agent drafted, one divided into the other.
    const ctx = project();
    const drafted = (name: string) => {
      const { board, item } = requestAgentDraft(
        ctx,
        { name, need: 'x', agent: 'kiln', lang: 'es' },
        now,
      );
      const draft = getBoardRecord(ctx, board.id).draft?.definition;
      if (!draft) throw new Error('no draft');
      submitAgentDraft(
        ctx,
        { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
        now,
      );
      return { board: board.id, item, before: getItem(ctx, item, now).state };
    };
    const child = drafted('Tareas');
    const parent = drafted('Proyectos');
    const record = getBoardRecord(ctx, parent.board);
    const def = record.draft?.definition;
    if (!def) throw new Error('no draft');
    saveDraft(
      ctx,
      parent.board,
      {
        definition: { ...def, split: { board: child.board, always: false } },
        baseVersion: null,
      },
      now,
    );

    publishPair(
      ctx,
      {
        parent: parent.board,
        child: child.board,
        moves: { parent: {}, child: {} },
        closeRequests: { parent: true, child: true },
        by: you,
      },
      now,
    );
    expect(getItem(ctx, parent.item, now).state).toBe('done');
    expect(getItem(ctx, child.item, now).state).toBe('done');

    restorePair(
      ctx,
      {
        parent: parent.board,
        child: child.board,
        versions: { parent: null, child: null },
        by: you,
      },
      now,
    );
    expect(getItem(ctx, parent.item, now).state).toBe(parent.before);
    expect(getItem(ctx, child.item, now).state).toBe(child.before);
  });

  it('leaves the Pedido closed when a later publish, which did not close it, is undone', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: null, lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );
    publishBoard(ctx, board.id, { moves: {}, by: you, closeRequest: true }, now);
    const live = getBoardRecord(ctx, board.id).live?.definition;
    if (!live) throw new Error('not published');
    saveDraft(ctx, board.id, { definition: { ...live, icon: 'star' }, baseVersion: 1 }, now);
    publishBoard(ctx, board.id, { moves: {}, by: you }, now);
    const events = getItem(ctx, item, now).events.length;

    restoreBoard(ctx, board.id, { version: 1, by: you }, now);

    expect(getItem(ctx, item, now).state).toBe('done');
    expect(getItem(ctx, item, now).events).toHaveLength(events);
  });

  it('leaves the Pedido open when the publish does not close it', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: null, lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );

    publishBoard(ctx, board.id, { moves: {}, by: you }, now);

    expect(getItem(ctx, item, now).state).not.toBe('done');
  });

  it('words the Pedido in English when asked to', () => {
    const ctx = project();

    const { item } = requestAgentDraft(
      ctx,
      { name: 'Creatures', need: 'x', agent: null, lang: 'en' },
      now,
    );

    expect(getItem(ctx, item).title).toBe('Draft the board Creatures');
    expect(getItem(ctx, item).lease).toBeNull();
  });

  it('refuses a draft that is not a board, in words, attaching nothing', () => {
    const ctx = project();
    const { item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );

    expect(() =>
      submitAgentDraft(ctx, { id: item, text: '{"name": 3}', actor: kiln, channel: 'cli' }, now),
    ).toThrowError(/The file is not a board:\n {2}.*steps/);
    expect(() =>
      submitAgentDraft(ctx, { id: item, text: 'not json', actor: kiln, channel: 'cli' }, now),
    ).toThrowError(/board\.json is not JSON/);
    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }).evidence).toEqual([]);
  });

  it('says what is wrong one line each, then where to start, the published shape and Studio', () => {
    const ctx = project();
    const { item } = requestAgentDraft(
      ctx,
      { name: 'Releases', need: 'x', agent: 'kiln', lang: 'en' },
      now,
    );
    const text = JSON.stringify({ name: 'Releases', steps: [], owner: 'kiln' });

    expect(() =>
      submitAgentDraft(ctx, { id: item, text, actor: kiln, channel: 'cli' }, now),
    ).toThrowError(
      [
        'The file is not a board:',
        '  the board lacks schema, item, icon, title, parts, form, anytime, layout, row, about, idle, cap and samples',
        '  the board: a key a board does not know: "owner" (it takes schema, name, item, icon, title, parts, form, steps, anytime, layout, row, about, idle, cap, samples, template, lang, snapshot, split, madeWith, analysis, drop, relay, list)',
        `Start from what otea board draft ${item} prints: it has every key a board takes. Each key, with what it is for and an example, is in ${BOARD_JSON_SCHEMA}. A board you cannot get right in JSON, the person can finish in Studio.`,
      ].join('\n'),
    );
  });

  it('lists at most twelve problems, and says how many more there are', () => {
    const ctx = project();
    const { item } = requestAgentDraft(
      ctx,
      { name: 'Releases', need: 'x', agent: 'kiln', lang: 'en' },
      now,
    );
    // Fourteen steps, each whole but for an id that is not one.
    const steps = Array.from({ length: 14 }, (_, n) => ({ ...step(`s${n}`, 'x'), id: `S ${n}` }));
    const text = JSON.stringify({ ...draftToStartFrom(ctx, item), steps });

    let message = '';
    try {
      submitAgentDraft(ctx, { id: item, text, actor: kiln, channel: 'cli' }, now);
    } catch (error) {
      message = (error as Error).message;
    }
    const lines = message.split('\n');
    expect(lines.filter((line) => line.startsWith('  step '))).toHaveLength(12);
    expect(lines).toContain('  and 2 more');
  });

  it('attaches the draft to the Pedido and merges it into the board at once, leaving the waiting status with a note', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');

    const submitted = submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(agentFile(draft)), actor: kiln, channel: 'cli' },
      now,
    );

    expect(submitted.evidence).toMatchObject({ module: 'files', filename: 'board.json' });
    expect(submitted.problems).toEqual([]);
    // Handing it in is the agent's handoff of the draft: Studio's home sees it arrive.
    const merged = getBoardRecord(ctx, board.id);

    expect(merged.draft?.agentNote).toEqual([
      '+ paso Concepto',
      '+ evidencia Arte conceptual',
      `instrucciones en ${draft.steps[0]?.name}`,
    ]);
    expect(merged.draft?.definition.steps.map(({ id }) => id)).toEqual([
      'sconcept',
      draft.steps[0]?.id,
    ]);
    expect(listBoardSummaries(ctx).find(({ id }) => id === board.id)?.status).toBe('draft');
    // Merging the same file again by id changes nothing the agent added.
    const again = mergeAgentDraft(ctx, board.id, submitted.evidence.id, now);
    expect(again.draft?.definition.steps.map(({ id }) => id)).toEqual([
      'sconcept',
      draft.steps[0]?.id,
    ]);
    // The stored board.json changed since it was handed in: nothing of it goes into the draft.
    writeFileSync(evidenceFile(ctx.dataDir, submitted.evidence.sha256), '{}');
    expect(() => mergeAgentDraft(ctx, board.id, submitted.evidence.id, now)).toThrowError(
      /not the file handed in/,
    );
  });

  it('takes the agent board whole: its own steps replace the ones it left out, with its item and text', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Tomas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const file: BoardDefinition = {
      ...draft,
      item: 'Toma',
      about: 'Cada toma se graba y se mezcla.',
      steps: [step('srec', 'Grabar'), step('smix', 'Mezclar')],
    };

    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
      now,
    );
    const merged = getBoardRecord(ctx, board.id).draft;

    expect(merged?.definition.steps.map(({ name }) => name)).toEqual(['Grabar', 'Mezclar']);
    expect(merged?.definition.item).toBe('Toma');
    expect(merged?.definition.about).toBe('Cada toma se graba y se mezcla.');
    expect(merged?.definition.name).toBe('Tomas');
    expect(merged?.agentNote).toEqual([
      '+ paso Grabar',
      '+ paso Mezclar',
      `− paso ${draft.steps[0]?.name}`,
      'ítem: Toma',
      'cambios en Sobre este tablero',
    ]);
  });

  // P5-R3-9: Haiku handed in parts with ids docs-si and docs-archivos; the hand-in took them, and
  // Studio's Publicar then failed on a compile error. It is refused at hand-in, by the part's id.
  it('refuses a hand-in whose part id the published board could not key, naming it, attaching nothing', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Piezas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const docs = { id: 'docs-si', name: 'Es un documento', kind: 'yesno', hint: '', options: [] };
    const file = {
      ...draft,
      parts: { ...draft.parts, 'docs-si': docs },
      form: [...draft.form, { ref: 'docs-si', required: false }],
    };

    expect(() =>
      submitAgentDraft(
        ctx,
        { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
        now,
      ),
    ).toThrowError(
      /field "Es un documento" \(docs-si\) › id: "docs-si" is not an id: lowercase letters, digits and _, starting with a letter, no dashes/,
    );
    expect(showItem(ctx, item, { actor: kiln, channel: 'cli' }).evidence).toEqual([]);
  });

  // P5-R3-9: handed in again with the ids renamed, the parts of the first hand-in stayed in the
  // draft beside their new copies, and the published board had each twice.
  it('drops the parts of the draft that a hand-in leaves out and does not use: no orphans', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Piezas', need: 'x', agent: 'kiln', lang: 'es' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const withDocs = (id: string): BoardDefinition => ({
      ...draft,
      parts: {
        ...draft.parts,
        [id]: { id, name: 'Es un documento', kind: 'yesno', hint: '', options: [] },
      },
      form: [...draft.form, { ref: id, required: false }],
      layout: { ...draft.layout, [id]: 'side' },
    });
    const handIn = (file: BoardDefinition) =>
      submitAgentDraft(
        ctx,
        { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
        now,
      );

    handIn(withDocs('fdocs'));
    handIn(withDocs('fdocs2'));
    const merged = getBoardRecord(ctx, board.id).draft?.definition;

    expect(Object.keys(merged?.parts ?? {})).not.toContain('fdocs');
    expect(Object.keys(merged?.layout ?? {})).not.toContain('fdocs');
    expect(
      Object.values(merged?.parts ?? {}).filter(({ name }) => name === 'Es un documento'),
    ).toHaveLength(1);
  });

  // P5-R3-2: an agent drafted from Diseño visual and left out Rama, «En el repositorio» and Cambios.
  // Once published, Rama's guard still gated pushes and told agents they may push, on a board Studio showed with no Rama.
  it('publishes a board whose draft dropped its protected branch with no guard: what Studio shows is what agents get', () => {
    const ctx = project();
    const { board, item } = requestAgentDraft(
      ctx,
      { name: 'Piezas', need: 'x', agent: 'kiln', lang: 'es', template: 'design' },
      now,
    );
    const draft = getBoardRecord(ctx, board.id).draft?.definition;
    if (!draft) throw new Error('no draft');
    const gone = ['Rama', 'En el repositorio', 'Cambios'];
    const dropped = new Set(
      Object.values(draft.parts)
        .filter(({ name }) => gone.includes(name))
        .map(({ id }) => id),
    );
    expect(dropped.size).toBe(3);
    const file: BoardDefinition = {
      ...draft,
      parts: Object.fromEntries(Object.entries(draft.parts).filter(([id]) => !dropped.has(id))),
      form: draft.form.filter(({ ref }) => !dropped.has(ref)),
      // What was asked only of a piece in the repository is asked of none (Haiku's own reading).
      steps: draft.steps.map((one) => ({
        ...one,
        hand: one.hand
          .filter(({ ref }) => !dropped.has(ref))
          .map(({ when, ...hand }) =>
            when === undefined || !dropped.has(when.part)
              ? { ...hand, ...(when === undefined ? {} : { when }) }
              : { ...hand, req: 'no' as const },
          ),
      })),
      layout: Object.fromEntries(Object.entries(draft.layout).filter(([ref]) => !dropped.has(ref))),
    };
    submitAgentDraft(
      ctx,
      { id: item, text: JSON.stringify(file), actor: kiln, channel: 'cli' },
      now,
    );
    publishBoard(ctx, board.id, { moves: {}, by: you }, now);
    const live = getBoardRecord(ctx, board.id).live?.definition;
    if (!live) throw new Error('not published');

    expect(guardedBranch(live)).toBeUndefined();
    const piece = createItem(
      ctx,
      {
        collection: 'Piezas',
        title: 'Logo',
        fields: { 'Qué tiene que transmitir': 'calma' },
        actor: you,
      },
      now,
    );
    expect(showItem(ctx, piece.id, { actor: kiln, channel: 'cli' }, now).gates).toBeUndefined();
    const text = itemNextText(ctx, getItem(ctx, piece.id, now), 'kiln', now) ?? '';
    expect(text).not.toContain('push');
    expect(text).not.toMatch(/^Branch$/m);
    expect(checkGate(ctx, 'push', { branch: 'refresh-2026' })).toMatchObject({
      allowed: true,
      items: [],
    });
  });

  it('refuses to merge evidence that is not a board draft of the board', () => {
    const ctx = project();
    const { board } = requestAgentDraft(
      ctx,
      { name: 'Criaturas', need: 'x', agent: null, lang: 'es' },
      now,
    );

    expect(() => mergeAgentDraft(ctx, board.id, 99, now)).toThrowError(
      expect.objectContaining({ code: 'not_found' }),
    );
  });
});
