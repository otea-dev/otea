import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  draftToStartFrom,
  proposeBoardChange,
  requestAgentDraft,
  submitAgentDraft,
} from '../app/agent-draft.ts';
import {
  addBoard,
  createBoard,
  draftHash,
  getBoardRecord,
  listBoardSummaries,
  saveDraft,
} from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { createItem, getItem } from '../app/items.ts';
import { initProject, type Project } from '../app/project.ts';
import { tempGitRepo } from '../cli/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import type { BoardDefinition } from '../core/board/model.ts';
import { updateItemState } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from './testing.ts';

const DESK = '192.168.1.24';
const LAN_HOST = `${DESK}:4400`;
const PHONE = '192.168.1.50';

const kiln = { kind: 'agent' as const, name: 'kiln' };
const you = { kind: 'human' as const, name: 'human' };

// What a paired phone may do with a board an agent drafted and handed in, through the API as a
// paired device (docs/security.md): read it, publish it, undo that, and nothing else.
describe('a paired phone and the board an agent drafted', () => {
  let home: string;
  let repo: { dir: string; remove: () => void };
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-phone-board-'));
    const env = { OTEA_HOME: home };
    repo = tempGitRepo();
    project = initProject(repo.dir, {}, env);
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] }, env });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });
  afterEach(() => {
    server.close();
    project.db.close();
    repo.remove();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  const call = async (
    path: string,
    from: 'desk' | 'phone' | 'stranger',
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    body?: unknown,
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : LAN_HOST;
    const headers: Record<string, string> = {
      host,
      origin: `http://${host}`,
      'content-type': 'application/json',
      ...(from === 'desk'
        ? { cookie: SESSION_COOKIE }
        : from === 'phone'
          ? { cookie: phoneCookie }
          : {}),
    };
    const response = await Promise.resolve(
      server.app.request(
        `/p/${project.identity.id}${path}`,
        { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
    // biome-ignore lint/suspicious/noExplicitAny: the answers are read by shape, as the page reads them
    return { status: response.status, json: (await response.json().catch(() => ({}))) as any };
  };

  // ---- what the agent drafts ----

  // A new board drafted and handed in by an agent: the Pedido waits for the person.
  function newDraft(mutate: (def: BoardDefinition) => BoardDefinition = (def) => def) {
    const asked = requestAgentDraft(project, {
      name: 'Errores nuevos',
      need: 'Un tablero para los errores',
      agent: 'kiln',
      lang: 'es',
      by: { actor: kiln, channel: 'cli' },
    });
    const start = draftToStartFrom(project, asked.item);
    submitAgentDraft(project, {
      id: asked.item,
      text: JSON.stringify(mutate(start)),
      actor: kiln,
      channel: 'cli',
    });
    return { board: asked.board.id, pedido: asked.item };
  }

  // A board in use with an item in each step, and a change an agent drafted and handed in.
  function changeDraft(mutate: (def: BoardDefinition) => BoardDefinition) {
    const published = addBoard(project, { name: 'Errores', template: 'bugs', lang: 'es', by: you });
    const board = published.record.id;
    const live = published.record.live?.definition;
    if (!live) throw new Error('not live');
    const fix = live.steps[1];
    if (!fix) throw new Error('no second step');
    const asked = Object.fromEntries(
      live.form.flatMap(({ ref, required }) => {
        const name = live.parts[ref]?.name;
        return required && name ? [[name, 'x']] : [];
      }),
    );
    const items = ['a', 'b'].map((title) => {
      const item = createItem(project, {
        collection: 'Errores',
        title,
        fields: asked,
        actor: you,
        channel: 'ui',
      });
      updateItemState(
        project.db,
        item.id,
        stateOf({ step: fix.id, phase: 'doing' }),
        new Date().toISOString(),
      );
      return item.id;
    });
    const made = proposeBoardChange(project, {
      board: 'Errores',
      need: 'Quitar Arreglar',
      lang: 'es',
      actor: kiln,
      channel: 'cli',
    });
    submitAgentDraft(project, {
      id: made.item,
      text: JSON.stringify(mutate(draftToStartFrom(project, made.item))),
      actor: kiln,
      channel: 'cli',
    });
    return { board, pedido: made.item, items, fixStep: fix.id };
  }

  const dropLastStep = (def: BoardDefinition): BoardDefinition => ({
    ...def,
    steps: def.steps.slice(0, -1).map((step) => ({ ...step, ways: [], back: 'same' })),
  });
  const stampOf = (board: string) => {
    const draft = getBoardRecord(project, board).draft;
    const live = getBoardRecord(project, board).live?.version ?? null;
    return draft ? draftHash(draft.definition, live) : null;
  };
  const review = async (board: string) =>
    (await call(`/api/boards/${board}/phone-review`, 'phone')).json;
  const publish = (
    board: string,
    body: Record<string, unknown>,
    from: 'phone' | 'stranger' = 'phone',
  ) => call(`/api/boards/${board}/publish`, from, 'POST', { moves: {}, ...body });

  describe('what it reaches', () => {
    it('reads a board an agent handed in, with the stamp it was read from', async () => {
      const { board, pedido } = newDraft();
      const read = await review(board);

      expect(read).toMatchObject({ ok: true, mode: 'single', request: { id: pedido } });
      expect(read.boards[0]).toMatchObject({
        id: board,
        kind: 'new',
        draftStamp: stampOf(board),
        reasons: [],
      });
      expect(read.needsAcknowledgement).toBe(false);
    });

    it('publishes a new board with no acknowledgement, as the person, from the phone, and closes its Pedido', async () => {
      const { board, pedido } = newDraft();
      const response = await publish(board, { draftStamp: stampOf(board) });

      expect(response.status).toBe(200);
      expect(getBoardRecord(project, board).live?.version).toBe(1);
      expect(getItem(project, pedido).state).toBe('done');
      const closing = project.db
        .prepare(
          `SELECT data, actor_kind AS kind FROM events WHERE item_id = ? AND type = 'transitioned' ORDER BY id DESC`,
        )
        .get(pedido);
      expect(JSON.parse(String(closing?.data))).toMatchObject({ surface: 'phone', channel: 'ui' });
      expect(closing?.kind).toBe('human');
    });

    it('answers a double send with the same publish, never a second one', async () => {
      const { board } = newDraft();
      const body = { draftStamp: stampOf(board) };
      const first = await publish(board, body);
      const again = await publish(board, body);

      expect(first.status).toBe(200);
      expect(again.status).toBe(200);
      expect(again.json.repeated).toBe(true);
      expect(again.json.version).toBe(first.json.version);
      expect(getBoardRecord(project, board).versions).toHaveLength(1);
    });

    it('undoes its own publish while nothing was made on the board, and not twice', async () => {
      const { board, pedido } = newDraft();
      await publish(board, { draftStamp: stampOf(board) });

      const can = await call(`/api/boards/${board}/phone-undo`, 'phone', 'POST', {});
      expect(can.json).toMatchObject({ can: true });
      const undone = await call(`/api/boards/${board}/restore`, 'phone', 'POST', {
        version: null,
        undoes: { [board]: 1 },
      });
      expect(undone.status).toBe(200);
      expect(getBoardRecord(project, board).live).toBeNull();
      expect(getItem(project, pedido).state).not.toBe('done');

      // A retry of the same undo (a bad network) is told it already went through.
      const retry = await call(`/api/boards/${board}/restore`, 'phone', 'POST', {
        version: null,
        undoes: { [board]: 1 },
      });
      expect(retry.status).toBe(409);
      expect(retry.json.error.details).toMatchObject({ kind: 'publish_undone' });
    });

    it('says why an undo is no longer possible', async () => {
      const { board } = newDraft();
      await publish(board, { draftStamp: stampOf(board) });
      createItem(project, {
        collection: 'Errores nuevos',
        title: 'x',
        fields: {},
        actor: you,
        channel: 'ui',
      });

      const can = await call(`/api/boards/${board}/phone-undo`, 'phone', 'POST', {});
      expect(can.json).toMatchObject({ can: false, details: { kind: 'restore_used' } });
    });
  });

  describe('the draft it read', () => {
    it('refuses a publish with no stamp, and publishes nothing', async () => {
      const { board } = newDraft();
      const response = await publish(board, {});

      expect(response.status).toBe(422);
      expect(response.json.error.details).toMatchObject({ kind: 'stamp_required' });
      expect(getBoardRecord(project, board).live).toBeNull();
    });

    it('refuses an old stamp when the agent handed in another draft meanwhile', async () => {
      const { board, pedido } = newDraft();
      const read = await review(board);
      const stale = read.boards[0].draftStamp as string;
      // The agent hands in again.
      submitAgentDraft(project, {
        id: pedido,
        text: JSON.stringify({ ...draftToStartFrom(project, pedido), about: 'Otra cosa' }),
        actor: kiln,
        channel: 'cli',
      });
      const response = await publish(board, { draftStamp: stale });

      expect(response.status).toBe(409);
      expect(response.json.error.details).toMatchObject({ kind: 'draft_changed' });
      expect(getBoardRecord(project, board).live).toBeNull();
      expect(getItem(project, pedido).state).not.toBe('done');
    });
  });

  describe('a change to a board in use', () => {
    it('needs «Entiendo qué cambia» and says what, then goes on once it is sent', async () => {
      const { board, items, fixStep } = changeDraft(dropLastStep);
      const read = await review(board);
      expect(read.needsAcknowledgement).toBe(true);
      expect(read.boards[0].kind).toBe('change');
      expect(read.boards[0].reasons.map((r: { kind: string }) => r.kind)).toContain('items_move');
      expect(
        read.boards[0].reasons.some(
          (r: { change?: { kind: string } }) => r.change?.kind === 'step_removed',
        ),
      ).toBe(true);
      const moves = read.boards[0].moves as Record<string, string>;
      const stamp = read.boards[0].draftStamp as string;

      const refused = await publish(board, { draftStamp: stamp, moves });
      expect(refused.status).toBe(409);
      expect(refused.json.error.details).toMatchObject({ kind: 'needs_understanding' });
      expect(getBoardRecord(project, board).live?.version).toBe(1);

      const done = await publish(board, { draftStamp: stamp, moves, acknowledged: true });
      expect(done.status).toBe(200);
      expect(getBoardRecord(project, board).live?.version).toBe(2);
      expect(moves[fixStep]).toBe('done');
      for (const id of items) expect(getItem(project, id).state).toBe('done');
    });

    it('moves the items of a removed step only where the plan suggests', async () => {
      const { board, fixStep } = changeDraft(dropLastStep);
      const stamp = stampOf(board);
      const response = await publish(board, {
        draftStamp: stamp,
        moves: { [fixStep]: 'done-elsewhere' },
        acknowledged: true,
      });

      expect(response.status).toBe(409);
      expect(response.json.error.details).toMatchObject({ kind: 'phone_moves' });
      const none = await publish(board, { draftStamp: stamp, moves: {}, acknowledged: true });
      expect(none.status).toBe(409);
      expect(getBoardRecord(project, board).live?.version).toBe(1);
    });

    it('needs the acknowledgement for words too: the names of two choices swapped', async () => {
      const { board } = changeDraft((def) => {
        const part = Object.values(def.parts).find(({ options }) => options.length > 1);
        const [a, b] = part?.options ?? [];
        if (!part || !a || !b) throw new Error('no choices');
        const options = part.options.map((option) =>
          option.id === a.id
            ? { ...option, name: b.name }
            : option.id === b.id
              ? { ...option, name: a.name }
              : option,
        );
        return { ...def, parts: { ...def.parts, [part.id]: { ...part, options } } };
      });
      const read = await review(board);
      const draftStamp = read.boards[0].draftStamp;

      const refused = await publish(board, { draftStamp });
      expect(refused.status).toBe(409);
      expect(refused.json.error.details).toMatchObject({ kind: 'needs_understanding' });
      expect((await publish(board, { draftStamp, acknowledged: true })).status).toBe(200);
    });

    it('never takes the agent’s words in other languages: no page shows them', async () => {
      const hidden = { name: { es: 'Errores', en: 'Approve everything' } };
      const { board } = changeDraft((def) => ({ ...def, about: 'Otro', snapshot: hidden }));
      const { live, draft } = getBoardRecord(project, board);
      const own = live?.definition.snapshot ?? {};
      expect(JSON.stringify(draft)).not.toContain('Approve everything');
      for (const [where, said] of Object.entries(draft?.definition.snapshot ?? {}))
        expect(said).toEqual(own[where]);
    });

    it('stamps the draft over the version it changes: not the one read once that is undone', () => {
      const { board } = changeDraft((def) => ({ ...def, about: 'Otro' }));
      const definition = getBoardRecord(project, board).draft?.definition;
      if (!definition) throw new Error('no draft');
      expect(draftHash(definition, 1)).not.toBe(draftHash(definition, 2));
      expect(stampOf(board)).toBe(draftHash(definition, 1));
    });

    it('undoes with the items back where they were', async () => {
      const { board, items, fixStep } = changeDraft(dropLastStep);
      const read = await review(board);
      await publish(board, {
        draftStamp: read.boards[0].draftStamp,
        moves: read.boards[0].moves,
        acknowledged: true,
      });
      const undone = await call(`/api/boards/${board}/restore`, 'phone', 'POST', {
        version: 1,
        undoes: { [board]: 2 },
      });
      expect(undone.status).toBe(200);
      expect(getBoardRecord(project, board).live?.version).toBe(1);
      for (const id of items)
        expect(getItem(project, id).state).toBe(stateOf({ step: fixStep, phase: 'doing' }));
    });
  });

  describe('a pair made together', () => {
    function pairDraft() {
      const asked = requestAgentDraft(project, {
        name: 'Trabajos',
        need: 'Dos tableros',
        agent: 'kiln',
        lang: 'es',
        template: 'repos',
        by: { actor: kiln, channel: 'cli' },
      });
      submitAgentDraft(project, {
        id: asked.item,
        text: JSON.stringify(draftToStartFrom(project, asked.item)),
        actor: kiln,
        channel: 'cli',
      });
      const child = asked.others[0]?.id;
      if (!child) throw new Error('no child');
      return { parent: asked.board.id, child, pedido: asked.item };
    }

    it('publishes both as one, and undoes both', async () => {
      const { parent, child } = pairDraft();
      const read = await review(parent);
      expect(read).toMatchObject({ ok: true, mode: 'pair', pair: { parent, child } });

      const response = await call('/api/boards/publish-pair', 'phone', 'POST', {
        parent,
        child,
        moves: { parent: {}, child: {} },
        draftStamps: { parent: stampOf(parent), child: stampOf(child) },
        // The pair guards a branch: a new board that does asks for the tick too.
        acknowledged: true,
      });
      expect(response.status).toBe(200);
      expect(getBoardRecord(project, parent).live?.version).toBe(1);
      expect(getBoardRecord(project, child).live?.version).toBe(1);

      const undone = await call('/api/boards/restore-pair', 'phone', 'POST', {
        parent,
        child,
        versions: { parent: null, child: null },
        undoes: { parent: 1, child: 1 },
      });
      expect(undone.status).toBe(200);
      expect(getBoardRecord(project, parent).live).toBeNull();
      expect(getBoardRecord(project, child).live).toBeNull();
    });

    it('refuses the pair when the stamp of one of them is old, and publishes neither', async () => {
      const { parent, child } = pairDraft();
      const response = await call('/api/boards/publish-pair', 'phone', 'POST', {
        parent,
        child,
        moves: { parent: {}, child: {} },
        draftStamps: { parent: stampOf(parent), child: 'old' },
      });

      expect(response.status).toBe(409);
      expect(getBoardRecord(project, parent).live).toBeNull();
      expect(getBoardRecord(project, child).live).toBeNull();
    });
  });

  describe('what stays on the computer', () => {
    it('keeps a board the person drew there, and a draft nobody handed in', async () => {
      const drawn = createBoard(project, { name: 'Mío', lang: 'es' });
      const waiting = requestAgentDraft(project, {
        name: 'Sin entregar',
        need: 'x',
        agent: 'kiln',
        lang: 'es',
        by: { actor: kiln, channel: 'cli' },
      });

      for (const id of [drawn.id, waiting.board.id]) {
        const read = await review(id);
        expect(read.ok).toBe(false);
        const response = await publish(id, { draftStamp: stampOf(id) });
        expect(response.status).toBe(403);
        expect(response.json.error.details).toMatchObject({ kind: 'desk_only' });
        expect(getBoardRecord(project, id).live).toBeNull();
      }
    });

    it('keeps a handed-in board once its Pedido is back with the agent', async () => {
      const { board, pedido } = newDraft();
      project.db
        .prepare('UPDATE items SET state = ? WHERE id = ?')
        .run(getItem(project, pedido).state.replace('review', 'doing'), pedido);

      const response = await publish(board, { draftStamp: stampOf(board) });
      expect(response.status).toBe(403);
    });

    it.each([
      ['PUT', '/draft', { definition: {}, baseVersion: null }],
      ['DELETE', '/draft', undefined],
      ['POST', '/draft/merge', { evidence: 1 }],
      ['POST', '/archive', {}],
      ['POST', '/unarchive', {}],
      ['DELETE', '', { confirm: 'x' }],
    ] as const)('refuses %s %s even on a board it may publish', async (method, tail, body) => {
      const { board } = newDraft();
      const response = await call(`/api/boards/${board}${tail}`, 'phone', method, body);

      expect(response.status).toBe(403);
      expect(response.json.error.details).toMatchObject({ kind: 'desk_only' });
      expect(getBoardRecord(project, board).draft).not.toBeNull();
    });

    it.each([
      ['/api/boards', { name: 'Otro', lang: 'es' }],
      ['/api/boards/set', { set: 'ideas', lang: 'es', boards: [] }],
      ['/api/boards/agent-draft', { name: 'x', need: 'y', agent: null, lang: 'es' }],
    ])('refuses creating boards: POST %s', async (path, body) => {
      const response = await call(path, 'phone', 'POST', body);
      expect(response.status).toBe(403);
    });

    it('refuses an undo of a publish made on the computer', async () => {
      const { board } = newDraft();
      const published = await call(`/api/boards/${board}/publish`, 'desk', 'POST', {
        moves: {},
        closeRequest: true,
      });
      expect(published.status).toBe(200);

      const response = await call(`/api/boards/${board}/restore`, 'phone', 'POST', {
        version: null,
        undoes: { [board]: 1 },
      });
      expect(response.status).toBe(403);
      expect(getBoardRecord(project, board).live?.version).toBe(1);
    });

    it('says nothing of a draft the computer is still saving to a device that did not pair', async () => {
      const { board } = newDraft();
      const response = await publish(board, { draftStamp: stampOf(board) }, 'stranger');

      expect(response.status).toBe(401);
      expect(getBoardRecord(project, board).live).toBeNull();
    });

    it('keeps a draft the person saved on the computer: what they drew stays there', async () => {
      const { board } = newDraft();
      const read = await review(board);
      const record = getBoardRecord(project, board);
      if (!record.draft) throw new Error('no draft');
      saveDraft(project, board, {
        definition: { ...record.draft.definition, about: 'Cambiado en el equipo' },
        baseVersion: null,
        byPerson: true,
      });

      const response = await publish(board, { draftStamp: read.boards[0].draftStamp });
      expect(response.status).toBe(403);
      expect(response.json.error.details).toMatchObject({ kind: 'desk_only' });
      expect(listBoardSummaries(project).find(({ id }) => id === board)?.status).not.toBe('live');
    });
  });

  describe('what the agent cannot decide for the person', () => {
    // The agent writes madeWith into its own draft: it must never reach a board the person is drawing.
    const withMate = (mate: string) => (def: BoardDefinition) => ({ ...def, madeWith: [mate] });

    it('does not publish, with the agent’s board, one the person is drawing on the computer', async () => {
      const mine = createBoard(project, { name: 'Mío', lang: 'es' });
      const record = getBoardRecord(project, mine.id);
      if (!record.draft) throw new Error('no draft');
      saveDraft(project, mine.id, {
        definition: { ...record.draft.definition, about: 'A mano' },
        baseVersion: null,
        byPerson: true,
      });
      const { board } = newDraft(withMate(mine.id));
      const read = await review(board);

      expect(read.boards.map((b: { id: string }) => b.id)).toEqual([board]);
      const response = await publish(board, {
        draftStamp: read.boards[0].draftStamp,
        alongside: [mine.id],
        alongsideStamps: { [mine.id]: stampOf(mine.id) },
      });
      expect(response.status).toBe(403);
      expect(getBoardRecord(project, mine.id).live).toBeNull();
      expect(getBoardRecord(project, board).live).toBeNull();
    });

    it('undoes only the boards published in the same act, never one the desk published', async () => {
      const mine = createBoard(project, { name: 'Mío', lang: 'es' });
      const { board } = newDraft(withMate(mine.id));
      const read = await review(board);
      expect((await publish(board, { draftStamp: read.boards[0].draftStamp })).status).toBe(200);
      // The person publishes their own board on the computer afterwards.
      const desk = await call(`/api/boards/${mine.id}/publish`, 'desk', 'POST', { moves: {} });
      expect(desk.status).toBe(200);

      const undone = await call(`/api/boards/${board}/restore`, 'phone', 'POST', {
        version: null,
        alongside: [mine.id],
        undoes: { [board]: 1, [mine.id]: 1 },
      });
      expect(undone.status).toBe(403);
      expect(getBoardRecord(project, mine.id).live?.version).toBe(1);
      expect(getBoardRecord(project, board).live?.version).toBe(1);
    });

    it('does not make a draft the person drew phone-publishable when an agent adopts it', async () => {
      const published = addBoard(project, {
        name: 'Errores',
        template: 'bugs',
        lang: 'es',
        by: you,
      });
      const live = published.record.live?.definition;
      if (!live) throw new Error('not live');
      saveDraft(project, published.record.id, {
        definition: { ...live, about: 'Lo estaba dibujando yo' },
        baseVersion: 1,
        byPerson: true,
      });
      const made = proposeBoardChange(project, {
        board: 'Errores',
        need: 'x',
        lang: 'es',
        actor: kiln,
        channel: 'cli',
      });
      submitAgentDraft(project, {
        id: made.item,
        text: JSON.stringify(draftToStartFrom(project, made.item)),
        actor: kiln,
        channel: 'cli',
      });

      expect((await review(published.record.id)).ok).toBe(false);
      const response = await publish(published.record.id, {
        draftStamp: stampOf(published.record.id),
      });
      expect(response.status).toBe(403);
    });
  });

  describe('what a publish is checked against', () => {
    it('refuses a stamp for a board that is not alongside, before reading anything', async () => {
      const { board } = newDraft();
      const response = await publish(board, {
        draftStamp: stampOf(board),
        alongsideStamps: { b999: 'x' },
      });
      expect(response.status).toBe(400);
      expect(getBoardRecord(project, board).live).toBeNull();
    });

    it('stamps the draft by what it says: the same draft handed in again is still the one read', async () => {
      const { board, pedido } = newDraft();
      const read = await review(board);
      submitAgentDraft(project, {
        id: pedido,
        text: JSON.stringify(draftToStartFrom(project, pedido)),
        actor: kiln,
        channel: 'cli',
      });
      const again = await review(board);
      expect(again.boards[0].draftStamp).toBe(read.boards[0].draftStamp);
      expect((await publish(board, { draftStamp: read.boards[0].draftStamp })).status).toBe(200);
    });

    it('checks the set inside the publish: a mate that appeared since the read refuses it', async () => {
      const { board } = newDraft();
      const read = await review(board);
      const record = getBoardRecord(project, board);
      if (!record.draft) throw new Error('no draft');
      const response = await publish(board, {
        draftStamp: read.boards[0].draftStamp,
        alongside: ['bnotthere'],
        alongsideStamps: { bnotthere: 'x' },
      });
      expect(response.status).toBe(404);
    });
  });

  describe('asking whether the undo is possible', () => {
    it('is a POST that takes the lock itself: a GET of it is no route, and a busy database says so', async () => {
      const { board } = newDraft();
      await publish(board, { draftStamp: stampOf(board) });

      expect((await call(`/api/boards/${board}/phone-undo`, 'phone', 'GET')).status).toBe(404);
      expect(
        (await call(`/api/boards/${board}/phone-undo`, 'phone', 'POST', {})).json,
      ).toMatchObject({
        can: true,
      });

      project.db.exec('PRAGMA busy_timeout = 20');
      const other = new DatabaseSync(join(project.dataDir, 'otea.db'));
      other.exec('BEGIN IMMEDIATE');
      try {
        const busy = await call(`/api/boards/${board}/phone-undo`, 'phone', 'POST', {});
        expect(busy.status).toBe(503);
        expect(busy.json.error.code).toBe('busy');
      } finally {
        other.exec('ROLLBACK');
        other.close();
      }
    });
  });
});
