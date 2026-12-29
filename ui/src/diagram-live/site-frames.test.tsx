// @vitest-environment happy-dom
// A framed sequence edited on the website stays a file the app reads: a frame follows the messages
// that are left, and the form is not lost when the Mermaid text is edited.
import { describe, expect, it } from 'vitest';
import { remove } from '../../../site/src/diagrams/playground/app/commands.ts';
import { dress } from '../../../site/src/diagrams/playground/app/view.ts';
import { type Diagram, writeShared } from '../../../site/src/diagrams/playground/format/diagram.ts';
import {
  applyFull,
  applyText,
} from '../../../site/src/diagrams/playground/format/mermaid-apply.ts';
import {
  fullMermaid,
  writeMermaid,
} from '../../../site/src/diagrams/playground/format/mermaid-write.ts';
import { openText } from '../../../site/src/diagrams/playground/format/open.ts';
import { readDiagramDoc } from '../../../src/core/diagram.ts';

const talk = {
  format: 1,
  view: 'sequence',
  nodes: [
    { id: 'u', label: 'Persona' },
    { id: 'app', label: 'App' },
    { id: 'db', label: 'Base' },
  ],
  edges: [
    { id: 'm1', from: 'u', to: 'app', label: 'Pide' },
    { id: 'm2', from: 'app', to: 'db', label: 'Busca' },
    { id: 'm3', from: 'db', to: 'app', label: 'Cuenta' },
    { id: 'm4', from: 'app', to: 'u', label: 'Entra' },
    { id: 'm5', from: 'app', to: 'u', label: 'Falla' },
  ],
  frames: [
    { id: 'l', kind: 'loop', label: 'cada vez', from: 'm2', to: 'm3' },
    {
      id: 'e',
      kind: 'either',
      label: 'bien',
      from: 'm4',
      to: 'm5',
      branches: [{ from: 'm5', label: 'mal' }],
    },
  ],
};

const opened = (): Diagram => {
  const got = openText(JSON.stringify(talk));
  if (!got.ok) throw new Error(got.why);
  return got.diagram;
};

// What the app reads of the file the website hands out, frames told by their messages' words.
const framed = (doc: Diagram) => {
  const read = readDiagramDoc(writeShared(doc), 'x.diagram.json');
  if (!read.ok) throw new Error(read.why);
  const said = new Map(read.doc.edges.map((e) => [e.id, e.label]));
  return {
    view: read.doc.view,
    frames: (read.doc.frames ?? []).map((f) => ({
      label: f.label,
      from: said.get(f.from),
      to: said.get(f.to),
      ...(f.branches ? { branches: f.branches.map((b) => [b.label, said.get(b.from)]) } : {}),
    })),
  };
};

const without = (...labels: string[]) => {
  const doc = opened();
  const gone = doc.edges.filter((e) => labels.includes(e.label ?? '')).map((e) => e.id);
  return remove(doc, new Set(), new Set(gone));
};

describe('a message deleted from a framed sequence', () => {
  it('leaves the frame round what is left of it, and none round nothing', () => {
    expect(framed(without('Busca'))).toEqual({
      view: 'sequence',
      frames: [
        { label: 'cada vez', from: 'Cuenta', to: 'Cuenta' },
        { label: 'bien', from: 'Entra', to: 'Falla', branches: [['mal', 'Falla']] },
      ],
    });
    expect(framed(without('Busca', 'Cuenta', 'Falla')).frames).toEqual([
      { label: 'bien', from: 'Entra', to: 'Entra' },
    ]);
    // The first way gone, the other is the frame's own.
    expect(framed(without('Busca', 'Cuenta', 'Entra')).frames).toEqual([
      { label: 'mal', from: 'Falla', to: 'Falla' },
    ]);
  });

  it('does the same when its line is deleted from the Mermaid text', () => {
    const doc = opened();
    const text = writeMermaid(doc, dress);
    const next = text
      .split('\n')
      .filter((line) => !line.includes('Busca'))
      .join('\n');
    const got = applyText(doc, text, next, dress);
    if (!got.ok) throw new Error('not applied');
    expect(framed(got.diagram).frames[0]).toEqual({
      label: 'cada vez',
      from: 'Cuenta',
      to: 'Cuenta',
    });
  });
});

it('keeps the form and its frames when a line of the drawing is edited in the text', () => {
  const doc = opened();
  const full = fullMermaid(writeMermaid(doc, dress), doc, dress);
  const got = applyFull(doc, full, `${full}\n%% otea.zone ["z"]`, dress);
  if (!got.ok) throw new Error('not applied');
  expect(framed(got.diagram)).toEqual(framed(doc));
});
