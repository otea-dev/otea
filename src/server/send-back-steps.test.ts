import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { pairDevice } from '../app/devices.ts';
import { createItem, getItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { handoffItem } from '../app/next.ts';
import { notesView } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { creatures, step } from '../core/board/testing.ts';
import { insertEvidence, selectEvents } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// A review's approval and send-back are of one hand-off, told apart by step and event (a round's
// number starts again on each step), and a send-back to a way picked works on the person's own step
// too, as the page does there: the words go as the move's reason, in the one act.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const kiln = { kind: 'agent' as const, name: 'kiln' };
const you = { kind: 'human' as const, name: 'fede' };

// Concepto, Animar (both reviewed by the person), Pulir (the person's own, with two ways back and
// one forward that asks for words) and Publicar.
function board() {
  const def = creatures();
  const [concept, animate, polish] = def.steps;
  if (!concept || !animate || !polish) throw new Error('the board changed');
  concept.ways = [];
  animate.reviewer = 'you';
  animate.hand = [];
  polish.ways = ['sconcept', 'sanimate', 'spublish'];
  polish.note = { req: 'always', hint: '' };
  def.steps.push(step('spublish', 'Publicar'));
  return def;
}

describe('a review over several steps', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;
  let shot: number;

  const call = (
    path: string,
    init: { method?: string; body?: unknown } = {},
    from: 'desk' | 'phone' | 'nobody' | 'elsewhere' = 'desk',
  ) => {
    const host = from === 'phone' ? `${DESK}:4400` : LOCAL_HOST;
    const cookie = from === 'phone' ? phoneCookie : from === 'nobody' ? '' : SESSION_COOKIE;
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: init.method ?? 'GET',
          headers: {
            host,
            origin: from === 'elsewhere' ? 'http://evil.example' : `http://${host}`,
            cookie,
            'content-type': 'application/json',
          },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'phone' ? PHONE : '127.0.0.1' } } },
      ),
    );
  };
  const post = (path: string, body: unknown, from?: Parameters<typeof call>[2]) =>
    call(path, { method: 'POST', body }, from);
  const handIn = async () =>
    (await (await call('/items/CRI-1/hand-in')).json()) as { handoff: string; round: number };
  const sendBack = (body: object, from?: Parameters<typeof call>[2]) =>
    post('/items/CRI-1/send-back', body, from);
  const approve = async (to: string, handoff?: string) =>
    post('/items/CRI-1/move', { to, ...(handoff === undefined ? {} : { handoff }) });
  const note = (text: string) => ({ text, anchor: { evidence: shot, place: { kind: 'item' } } });
  const stateOf = () => getItem(project, 'CRI-1').state;

  beforeEach(async () => {
    project = memoryProject();
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: board(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: you });
    createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: kiln,
      channel: 'cli',
    });
    claimItem(project, { id: 'CRI-1', actor: kiln });
    shot = insertEvidence(project.db, {
      itemId: 'CRI-1',
      role: 'single',
      module: 'eart',
      kind: 'image',
      filename: 'pose.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'a'.repeat(64),
      caption: null,
      createdAt: new Date().toISOString(),
      actor: kiln,
      channel: 'cli',
    });
    handoffItem(project, { id: 'CRI-1', actor: kiln, channel: 'cli', note: 'Listo' });
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  // Concepto approved, then Animar handed in: its first round, as Concepto's was.
  const nextStep = async () => {
    expect((await approve('sanimate')).status).toBe(200);
    claimItem(project, { id: 'CRI-1', actor: kiln });
    handoffItem(project, { id: 'CRI-1', actor: kiln, channel: 'cli', note: 'Animado' });
  };

  it('tells one hand-off from another of the same number, and refuses the old one', async () => {
    const first = await handIn();
    await nextStep();
    const second = await handIn();
    expect([first.round, second.round]).toEqual([1, 1]);
    expect(second.handoff).not.toBe(first.handoff);
    const state = stateOf();
    const stale = await sendBack({ round: 1, handoff: first.handoff, notes: [note('Vieja')] });
    expect(stale.status).toBe(409);
    expect((await approve('spolish', first.handoff)).status).toBe(409);
    expect(stateOf()).toBe(state);
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
    expect((await approve('spolish', second.handoff)).status).toBe(200);
  });

  it('says on the item’s page which hand-in it shows, for the page’s own moves to carry', async () => {
    const page = async () => (await (await call('/items/CRI-1')).json()) as { handIn?: string };
    const first = await handIn();
    expect((await page()).handIn).toBe(first.handoff);
    await nextStep();
    const second = await handIn();
    expect((await page()).handIn).toBe(second.handoff);
  });

  // The person's own step, after both reviews.
  const toPolish = async () => {
    await nextStep();
    expect((await approve('spolish')).status).toBe(200);
    expect(stateOf()).toBe('spolish');
  };
  const backToAnimate = () => ({
    round: 1,
    to: 'sanimate',
    notes: [note('El bucle salta al final')],
  });

  it('sends back from the person’s own step to the way picked, the words as the reason', async () => {
    await toPolish();
    const response = await sendBack(backToAnimate());
    expect(response.status).toBe(200);
    expect(stateOf()).toBe('sanimate');
    const moved = selectEvents(project.db, 'CRI-1').findLast((e) => e.type === 'transitioned');
    expect(moved?.data.reason).toContain('pose.png');
    expect(moved?.data.reason).toContain('El bucle salta al final');
    expect(notesView(project, 'CRI-1').notes).toHaveLength(0);
  });

  it('takes only a true way back, never a hand-off forward that asks for words', async () => {
    await toPolish();
    const forward = await sendBack({ ...backToAnimate(), to: 'spublish' });
    expect(forward.status).toBeGreaterThanOrEqual(400);
    expect(stateOf()).toBe('spolish');
  });

  it('lets a paired phone do what it may do on the page, and no more', async () => {
    await toPolish();
    expect(
      (await sendBack({ ...backToAnimate(), to: 'spublish' }, 'phone')).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await sendBack(backToAnimate(), 'phone')).status).toBe(200);
    expect(stateOf()).toBe('sanimate');
  });

  it('is refused to anyone who is not the person: no session, or another origin', async () => {
    await toPolish();
    for (const from of ['nobody', 'elsewhere'] as const) {
      const response = await sendBack(backToAnimate(), from);
      expect([401, 403]).toContain(response.status);
    }
    expect(stateOf()).toBe('spolish');
  });
});
