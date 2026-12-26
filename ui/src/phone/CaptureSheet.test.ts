import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import type { CollectionView, FieldView, Layout, TypeView } from '../types.ts';
import { CaptureBody, type CaptureBodyProps } from './CaptureSheet.tsx';
import { captureBoards } from './capture.ts';

afterEach(() => setLanguage('en'));

const LAYOUT: Layout = {
  header: [],
  evidence: [],
  body: [],
  side: [],
  row: [],
  phone: [],
  intake: [],
};
const title: FieldView = { name: 'title', module: 'text', required: 'create' };
const type = (o: Partial<TypeView> = {}): TypeView => ({
  name: 'item',
  label: 'Item',
  initial: 'todo',
  incomplete: 'Completar',
  states: [] as TypeView['states'],
  fields: [title, { name: 'description', module: 'markdown', required: 'complete' }],
  layout: LAYOUT,
  ...o,
});
const board = (name: string, t: TypeView): CollectionView => ({
  name,
  prefix: 'X',
  preset: name,
  types: [t],
  view: { kind: 'list' } as CollectionView['view'],
  icon: null,
});
const boards = captureBoards([
  board('Pedidos', type()),
  board(
    'Errores',
    type({
      fields: [title, { name: 'sev', module: 'severity', required: 'create', label: 'Severidad' }],
    }),
  ),
]);

const props = (o: Partial<CaptureBodyProps> = {}): CaptureBodyProps => ({
  boards,
  board: boards[0],
  why: 'last',
  picking: false,
  title: '',
  note: '',
  photo: null,
  values: {},
  onValue: () => {},
  posting: false,
  onPick: () => {},
  onChoose: () => {},
  onTitle: () => {},
  onNote: () => {},
  onPhoto: () => {},
  onSave: () => {},
  ...o,
});
const render = (p: CaptureBodyProps) => renderToStaticMarkup(createElement(CaptureBody, p));

describe('the capture sheet (mock screen 3)', () => {
  it('shows the board chip, why that board, the title, the note, the photo, where it lands and Guardar', () => {
    setLanguage('es');
    const html = render(props());
    const order = [
      'class="boardpick"',
      'Pedidos',
      'el último que usaste',
      'class="ftitle"',
      'Nota (opcional)',
      'class="photo"',
      'llega a Pedidos › Completar',
      'Guardar',
    ];
    let at = -1;
    for (const w of order) {
      const i = html.indexOf(w, at + 1);
      expect(i, w).toBeGreaterThan(at);
      at = i;
    }
  });

  it('says the capture waits in the queue while the PC does not answer, and still saves', () => {
    setLanguage('es');
    const html = render(props({ title: 'Niebla', queues: true }));

    expect(html).toContain('en cola para Pedidos hasta que tu equipo responda');
    expect(html).not.toContain('llega a Pedidos');
    expect(html).not.toMatch(/type="submit"[^>]*disabled/);
  });

  // Chrome on Android 14 and later opens the system photo picker, with no camera, for a file input
  // without `capture` (DR3-7); one with it opens the camera alone (DR2-8). So there are two.
  it('offers the camera and the phone’s photos as two buttons (DR2-8, DR3-7)', () => {
    setLanguage('es');
    const html = render(props());
    const inputs = [...html.matchAll(/<input type="file"[^>]*>/g)].map(([tag]) => tag);
    // And a third, last on the page's own line above them, for a file of any kind.
    expect(inputs).toHaveLength(3);
    const any = inputs.shift();
    expect(any).not.toContain('accept=');
    expect(any).toContain('aria-label="Adjuntar un archivo"');
    expect(inputs[0]).toMatch(/accept="image\/\*"/);
    expect(inputs[0]).toContain('capture="environment"');
    expect(inputs[0]).toContain('aria-label="Hacer una foto"');
    expect(inputs[1]).toMatch(/accept="image\/\*"/);
    expect(inputs[1]).not.toContain('capture=');
    expect(inputs[1]).toContain('aria-label="Elegir una foto"');
  });

  it('saves once there is a title', () => {
    expect(render(props())).toMatch(/<button type="submit" class="btn primary" disabled=""/);
    expect(render(props({ title: 'Niebla' }))).not.toMatch(/type="submit"[^>]*disabled/);
    expect(render(props({ title: '   ' }))).toMatch(/type="submit"[^>]*disabled/);
    expect(render(props({ title: 'Niebla', posting: true }))).toMatch(/type="submit"[^>]*disabled/);
  });

  it('asks for the note by name when the board needs it to create, and saves only with it', () => {
    const [asks] = captureBoards([
      board(
        'Pedidos',
        type({
          fields: [
            title,
            { name: 'p2', module: 'markdown', required: 'create', label: 'Qué necesitas' },
          ],
        }),
      ),
    ]);
    const html = render(props({ board: asks, title: 'Niebla' }));
    expect(html).toMatch(/<textarea[^>]*aria-required="true"[^>]*placeholder="Qué necesitas"/);
    expect(html).toMatch(/type="submit"[^>]*disabled/);
    expect(render(props({ board: asks, title: 'Niebla', note: 'Dos capas' }))).not.toMatch(
      /type="submit"[^>]*disabled/,
    );
  });

  it('says this board when opened from it, and what the board it was opened from asks for', () => {
    expect(render(props({ why: 'here' }))).toContain('this board');
    expect(render(props({ why: 'first' }))).not.toContain('class="cap-why"');
    expect(render(props({ skipped: 'Errores' }))).toContain('Errores asks for more to create');
  });

  it('lists the boards in the same sheet, those that ask for more unpickable and why', () => {
    const html = render(props({ picking: true }));
    expect(html).toContain('aria-expanded="true"');
    expect(html).toMatch(/class="nrow on"[^>]*>.*?Pedidos/);
    expect(html).toMatch(
      /<button type="button" class="nrow" disabled="">.*?Errores.*?asks for Severidad to create · on the computer/,
    );
    // The fields stay (with what was typed) while the list is open.
    expect(html).toMatch(/class="cap-fields" hidden=""/);
  });

  it('shows the photo taken and keeps Guardar off when it is too large', () => {
    const photo = { name: 'IMG_2041.jpg', size: 3_200_000, url: 'blob:x', tooLarge: false };
    const html = render(props({ title: 'A', photo }));
    expect(html).toContain('IMG_2041.jpg');
    expect(html).toContain('3.1 MB');
    expect(html).toContain('Take another photo');
    const big = render(props({ title: 'A', photo: { ...photo, tooLarge: true } }));
    expect(big).toContain('Over 50 MB');
    expect(big).toMatch(/type="submit"[^>]*disabled/);
  });

  it('asks whether the photo is a before or an after where the board compares', () => {
    setLanguage('es');
    const photo = { name: 'IMG_2042.jpg', size: 900_000, url: 'blob:y', tooLarge: false };
    const before = { role: 'before', module: 'ab', label: 'A y B' } as const;
    const after = { role: 'after', module: 'ab', label: 'A y B' } as const;
    const html = render(props({ title: 'A', photo, places: [before, after], place: after }));
    expect(html).toContain('class="cap-roles"');
    expect(html).toMatch(/aria-pressed="false"[^>]*>antes</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>después</);
    expect(html).toContain('¿La foto es el antes o el después?');
    const single = [{ role: 'single', module: 'shots', label: 'Imágenes' }] as const;
    expect(render(props({ title: 'A', photo, places: [...single] }))).not.toContain('cap-roles');
    const loose = [{ role: 'single' }, { role: 'before' }, { role: 'after' }] as const;
    expect(render(props({ title: 'A', photo, places: [...loose] }))).toContain('La foto va como');
  });

  it('asks where a file that is no picture goes without calling it a photo', () => {
    setLanguage('es');
    const file = { name: 'acta.pdf', size: 900, url: 'blob:p', tooLarge: false, image: false };
    const asked = (places: NonNullable<CaptureBodyProps['places']>) =>
      /<legend>([^<]*)<\/legend>/.exec(render(props({ title: 'A', photo: file, places })))?.[1];

    expect(asked([{ role: 'single' }, { role: 'before' }])).toBe('El archivo va como');
    expect(asked([{ role: 'before' }, { role: 'after' }])).toBe(
      '¿El archivo es el antes o el después?',
    );
  });

  it('asks which part the photo goes to where several take it, in the board’s words (DR3-8)', () => {
    setLanguage('es');
    const photo = { name: 'IMG_2043.jpg', size: 900_000, url: 'blob:z', tooLarge: false };
    const places = [
      { role: 'single', module: 'refs', label: 'Referencias' },
      { role: 'single', module: 'shots', label: 'Imágenes' },
      { role: 'before', module: 'ab', label: 'A y B' },
      { role: 'after', module: 'ab', label: 'A y B' },
    ] as const;
    const html = render(props({ title: 'A', photo, places: [...places], place: places[1] }));
    expect(html).toContain('¿Dónde va la foto?');
    expect(html).toMatch(/aria-pressed="false"[^>]*>Referencias</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Imágenes</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>A y B · antes</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>A y B · después</);
    expect(html).not.toContain('--module');
    setLanguage('en');
    const en = render(props({ title: 'A', photo, places: [...places] }));
    expect(en).toContain('Where does the photo go?');
    expect(en).toMatch(/aria-pressed="true"[^>]*>Referencias</);
  });

  it('says why when no board takes a title alone', () => {
    const html = render(props({ board: undefined, why: 'none' }));
    expect(html).toContain('No board takes a title alone');
    expect(html).not.toContain('type="submit"');
  });

  it('says the project has no boards yet, and where they are made, when it has none (ONB2-6)', () => {
    setLanguage('es');
    const html = render(props({ boards: [], board: undefined, why: 'none' }));
    expect(html).toContain('Este proyecto todavía no tiene tableros');
    expect(html).toContain('Studio');
    expect(html).not.toContain('Ningún tablero acepta');
  });

  it('says a refusal from the server', () => {
    expect(render(props({ error: 'Not reachable' }))).toContain(
      '<p class="cap-err" role="alert">Not reachable</p>',
    );
  });
});

describe('the capture sheet on the phone (phone.css)', () => {
  const css = readFileSync(new URL('../styles/phone.css', import.meta.url), 'utf8');

  it('sits on the keyboard', () => {
    expect(css).toMatch(/\.nsheet\.capture \{[^}]*bottom: var\(--kb, 0px\)/);
  });

  it('gives the board chip, the photo and Guardar a thumb’s size', () => {
    expect(css).toMatch(/\.capture \.boardpick \{[^}]*min-height: 44px/);
    expect(css).toMatch(/\.capture \.photo \{[^}]*width: 48px;[^}]*height: 48px/);
    expect(css).toMatch(/\.capture \.cap-acts \.btn \{[^}]*height: 48px/);
  });
});
