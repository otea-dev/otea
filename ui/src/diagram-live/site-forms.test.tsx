// @vitest-environment happy-dom
// The website's editor draws a sequence, a timeline and a comparison as the app does: the same file
// stands in the same places in both.
import { describe, expect, it } from 'vitest';
import { pictureOf } from '../../../site/src/diagrams/playground/app/view.ts';
import { writeShared } from '../../../site/src/diagrams/playground/format/diagram.ts';
import { openText } from '../../../site/src/diagrams/playground/format/open.ts';
import { t } from '../../../site/src/diagrams/playground/seams/words.ts';
import { readDiagramDoc } from '../../../src/core/diagram.ts';
import { es } from '../i18n/es.ts';
import { formBoxes, formScene } from './forms/form.ts';
import { drawn } from './model.ts';

const talk = {
  format: 1,
  view: 'sequence',
  nodes: [
    { id: 'u', label: 'Persona' },
    { id: 'app', label: 'App' },
    { id: 'db', label: 'Base' },
  ],
  edges: [
    { id: 'm1', from: 'u', to: 'app', label: 'Pide entrar' },
    { id: 'm2', from: 'app', to: 'db', label: 'Busca la cuenta' },
    { id: 'm3', from: 'db', to: 'app', label: 'La cuenta', style: 'async' },
  ],
  frames: [{ id: 'f', kind: 'loop', label: 'cada vez', from: 'm2', to: 'm3' }],
};

const versus = {
  format: 1,
  view: 'compare',
  zones: [
    { id: 'hoy', label: 'Hoy' },
    { id: 'luego', label: 'Propuesta' },
  ],
  nodes: [
    { id: 'a', label: 'Clave', zone: 'hoy', row: 'Entrar' },
    { id: 'b', label: 'Enlace por correo', zone: 'luego', row: 'Entrar' },
    { id: 'c', label: 'Sin aviso', zone: 'hoy', row: 'Avisos' },
    { id: 'd', label: 'Aviso al teléfono', zone: 'luego', row: 'Avisos' },
  ],
};

const past = {
  format: 1,
  view: 'timeline',
  nodes: [
    { id: 'a', label: 'Primer prototipo', when: 'enero' },
    { id: 'b', label: 'Publicada', when: 'marzo' },
  ],
};

const opened = (value: unknown) => {
  const got = openText(JSON.stringify(value));
  if (!got.ok) throw new Error(got.why);
  return got.diagram;
};

// Where the app stands the same file.
const appPlaces = (value: unknown) => {
  const read = readDiagramDoc(JSON.stringify(value), 'x.diagram.json');
  if (!read.ok) throw new Error(read.why);
  return formScene(formBoxes(drawn(read.doc, undefined, [], []), false), false);
};

describe.each([
  ['sequence', talk],
  ['comparison', versus],
  ['timeline', past],
])('a %s in the website editor', (_, file) => {
  const picture = () => pictureOf(opened(file));

  it('stands where the app stands it, with what the form draws', () => {
    const app = appPlaces(file);
    const site = picture();
    expect(Object.fromEntries([...site.boxes].map(([id, b]) => [id, { x: b.x, y: b.y }]))).toEqual(
      app?.positions,
    );
    expect(site.scene?.lines).toEqual(app?.lines);
    expect(site.scene?.texts).toEqual(app?.texts);
  });

  it('is still that form in the file it hands out', () => {
    expect(appPlaces(JSON.parse(writeShared(opened(file))))).toEqual(appPlaces(file));
  });
});

it('names a frame with the words the app names it with', () => {
  for (const word of ['loop', 'either', 'optional', 'together', 'or', 'and'] as const)
    expect(t(`live.frame.${word}`)).toBe(es[`live.frame.${word}`]);
});

it('a flow has no form', () => {
  const { view: _, frames: __, ...flow } = talk;
  expect(pictureOf(opened(flow)).scene).toBeUndefined();
});
