import { describe, expect, it } from 'vitest';
import { sequenceIds } from '../core/board/ids.ts';
import { creatures } from '../core/board/testing.ts';
import { OteaError } from '../core/errors.ts';
import { insertEvidence } from '../store/queries.ts';
import { createBoard, publishBoard, saveDraft } from './boards.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem, sendBackItem } from './next.ts';
import { agentNotes, leaveNote, notesView } from './notes.ts';
import { memoryContext } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const kiln = { kind: 'agent' as const, name: 'kiln' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 13, 13, 0, tick++)).toISOString();

// A note is on a typed place of the file the person saw, whatever the kind: the agent reads it as
// «file · place · text», the desk gets the same «file · place», and a note written before the union
// still reads.
describe('the typed place of a note', () => {
  function inReview() {
    const ctx: Context = memoryContext();
    const def = creatures();
    const record = createBoard(ctx, { name: def.name, lang: 'es' }, now, sequenceIds());
    saveDraft(ctx, record.id, { definition: def, baseVersion: null }, now);
    publishBoard(ctx, record.id, { moves: {}, by: you }, now);
    const item = createItem(
      ctx,
      {
        collection: 'Criaturas',
        title: 'Tortuga',
        fields: { fdesc: 'Lenta' },
        actor: you,
        channel: 'ui',
      },
      now,
    );
    claimItem(ctx, { id: item.id, actor: kiln }, now);
    const file = (filename: string, kind: 'image' | 'diff', sha: string) =>
      insertEvidence(ctx.db, {
        itemId: item.id,
        role: 'single',
        module: 'eart',
        kind,
        filename,
        contentType: kind === 'image' ? 'image/png' : 'text/plain',
        size: 1,
        sha256: sha.repeat(64),
        caption: null,
        createdAt: now(),
        actor: kiln,
        channel: 'cli',
      });
    const shot = file('pagina.png', 'image', 'a');
    const diff = file('cambios.diff', 'diff', 'b');
    handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli', note: 'Listo' }, now);
    return { ctx, id: item.id, shot, diff };
  }
  const left = (
    ctx: Context,
    id: string,
    text: string,
    anchor: NonNullable<Parameters<typeof leaveNote>[1]['anchor']>,
  ) => leaveNote(ctx, { id, text, anchor, actor: you, channel: 'ui' }, now);

  it('keeps the place, the round it was drawn on and the old fields it implies', () => {
    const { ctx, id, shot, diff } = inReview();
    const zone = left(ctx, id, 'Alinea el botón', {
      evidence: shot,
      place: { kind: 'zone', x: 20, y: 30, w: 25, h: 30.5, side: 'before' },
      round: 1,
    });
    expect(zone.anchor).toMatchObject({
      evidence: shot,
      filename: 'pagina.png',
      x: 20,
      w: 25,
      round: 1,
      place: { kind: 'zone', x: 20, y: 30, w: 25, h: 30.5, side: 'before' },
    });
    const lines = left(ctx, id, 'Sobra', {
      evidence: diff,
      place: { kind: 'lines', file: 'src/a.ts', line: 4, end: 9, side: 'old', quote: 'let a = 1;' },
    });
    expect(lines.anchor).toMatchObject({ line: 4, quote: 'let a = 1;' });
    const cell = left(ctx, id, 'Este precio', {
      evidence: diff,
      place: { kind: 'cell', row: 'p-7', col: 'precio', value: '12' },
    });
    expect(cell.anchor?.place).toEqual({ kind: 'cell', row: 'p-7', col: 'precio', value: '12' });
  });

  it('refuses a place that is none, whatever sent it, and leaves nothing', () => {
    const { ctx, id, shot } = inReview();
    for (const place of [
      { kind: 'zone', x: 90, y: 5, w: 30, h: 5 },
      { kind: 'lines', line: 0, side: 'new', quote: 'x' },
      { kind: 'tablet' },
    ]) {
      expect(() => left(ctx, id, 'x', { evidence: shot, place })).toThrow(OteaError);
    }
    expect(() => left(ctx, id, 'x', { evidence: shot, round: 0 })).toThrow(OteaError);
    expect(notesView(ctx, id).notes).toHaveLength(0);
  });

  it('says the desk and the agent the same «file · place», for the typed and the old note', () => {
    const { ctx, id, shot, diff } = inReview();
    left(ctx, id, 'Sobra', {
      evidence: diff,
      place: { kind: 'lines', line: 4, side: 'new', quote: 'let a = 1;' },
    });
    // A note as it was written before the union: a line and its quote, no place.
    left(ctx, id, 'Y esta', { evidence: diff, line: 12, quote: 'const port = 3000;' });
    left(ctx, id, 'El color', { evidence: shot, place: { kind: 'item' } });
    const seen = notesView(ctx, id).notes.map((n) => n.where);
    expect(seen).toEqual([
      'cambios.diff (Arte conceptual) · line 4: "let a = 1;"',
      'cambios.diff (Arte conceptual) · line 12: "const port = 3000;"',
      'pagina.png (Arte conceptual) · the whole file',
    ]);
    sendBackItem(ctx, { id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id, actor: kiln }, now);
    const text = agentNotes(ctx, id)?.text ?? '';
    for (const where of seen) expect(text).toContain(where);
  });
});
