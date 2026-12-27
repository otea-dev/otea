import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { placeOnDiagram, readDiagramDoc } from '../../../../src/core/diagram.ts';
import { type AnyPlace, parsePlace } from '../../../../src/core/note-place.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { proposalSay } from './diagram-say.ts';
import { anchorFrom, anchorWord } from './notes.ts';

const read = readDiagramDoc(
  JSON.stringify({
    format: 1,
    view: 'sequence',
    nodes: [
      { id: 'shop', label: 'Tienda' },
      { id: 'bank', label: 'Banco' },
    ],
    edges: [
      { id: 'm1', from: 'shop', to: 'bank', label: 'Pide el cobro' },
      { id: 'm2', from: 'bank', to: 'shop', style: 'async' },
    ],
  }),
  'pedido.diagram.json',
);
if (!read.ok) throw new Error(read.why);
const doc = read.doc;

// As a note travels: placed by the server against the file, then read back from the store.
function kept(place: AnyPlace): AnyPlace {
  const placed = placeOnDiagram(place, doc, 'pedido.diagram.json');
  if ('error' in placed) throw new Error(placed.error);
  const stored = parsePlace(JSON.parse(JSON.stringify(placed.place)) as unknown);
  if ('error' in stored) throw new Error(stored.error);
  return stored.place;
}

beforeAll(() => setLanguage('es'));
afterAll(() => setLanguage('en'));

describe('the words of a note on a sequence', () => {
  it('names a message by what it says, or by its place when it says nothing', () => {
    const word = (edge: string) =>
      anchorWord(anchorFrom(kept({ kind: 'edge', edge }), { round: 1 }));
    expect(word('m1')).toBe('mensaje «Pide el cobro»');
    expect(word('m2')).toBe('mensaje 2');
  });

  it('says a proposed dashed message is a reply, not that nobody waits', () => {
    const place = kept({
      kind: 'proposal',
      op: 'add-edge',
      from: 'bank',
      to: 'shop',
      style: 'async',
    });
    if (place.kind !== 'proposal') throw new Error('not a proposal');
    expect(proposalSay(place)).toContain('(respuesta o aviso)');
    expect(proposalSay(place)).not.toContain('no espera');
  });
});
