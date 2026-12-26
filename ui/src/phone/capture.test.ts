import { afterEach, describe, expect, it, vi } from 'vitest';
import { sequenceIds } from '../../../src/core/board/ids.ts';
import { instantiate, requireTemplate } from '../../../src/core/board/templates.ts';
import type { CollectionView, FieldView, Layout, TypeView } from '../types.ts';
import {
  captureBoards,
  captureNow,
  capturePayload,
  clearDraft,
  closeCapture,
  keepDraft,
  landsStep,
  lastBoard,
  noteField,
  openCapture,
  photoName,
  photoPlaces,
  pickBoard,
  readable,
  readDraft,
  rememberBoard,
} from './capture.ts';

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
  states: [
    { name: 'todo', turn: 'agent' },
    { name: 'fill', turn: 'agent' },
  ] as TypeView['states'],
  fields: [title],
  layout: LAYOUT,
  ...o,
});
const board = (name: string, types: TypeView[]): CollectionView => ({
  name,
  prefix: name.slice(0, 3).toUpperCase(),
  preset: name,
  types,
  view: { kind: 'list' } as CollectionView['view'],
  icon: null,
});

const severity: FieldView = {
  name: 'severity',
  module: 'severity',
  required: 'create',
  label: 'Severidad',
};
const tasks = board('Tareas', [type()]);
const errors = board('Errores', [type({ fields: [title, severity] })]);
const requests = board('Pedidos', [
  type({
    incomplete: 'fill',
    fields: [title, { name: 'description', module: 'markdown', required: 'complete' }],
  }),
]);

describe('captureBoards', () => {
  it('takes the boards that accept a title alone, a field required only to complete included', () => {
    const boards = captureBoards([tasks, errors, requests]);
    expect(boards.map((b) => [b.name, !!b.type])).toEqual([
      ['Tareas', true],
      ['Errores', false],
      ['Pedidos', true],
    ]);
  });

  it('says what a board asks for at creation, in its words', () => {
    expect(captureBoards([errors])[0]?.needs).toEqual(['Severidad']);
  });

  it('a field with a default asks for nothing', () => {
    const withDefault = board('Bugs', [
      type({ fields: [title, { ...severity, default: 'medium' }] }),
    ]);
    expect(captureBoards([withDefault])[0]?.type).toBeDefined();
  });

  it('leaves out a board that is always part of another', () => {
    const [b] = captureBoards([tasks], (name) => (name === 'Tareas' ? 'Cambios' : undefined));
    expect(b).toEqual({ name: 'Tareas', partOf: 'Cambios' });
  });
});

describe('a board that asks for its long text at creation', () => {
  const asks = board('Pedidos', [
    type({
      fields: [
        title,
        { name: 'p2', module: 'markdown', required: 'create', label: 'Qué necesitas' },
      ],
    }),
  ]);
  const two = board('Bugs', [
    type({
      fields: [
        title,
        { name: 'description', module: 'markdown', required: 'create', label: 'Descripción' },
        severity,
      ],
    }),
  ]);

  it('takes it from the note, which it then asks for by name', () => {
    const [b] = captureBoards([asks]);
    expect(b?.type).toBeDefined();
    expect(b?.noteNeeded).toBe('Qué necesitas');
    expect(noteField(asks.types[0] as TypeView)).toBe('p2');
  });

  it('is left out when it asks for more than the note', () => {
    const [b] = captureBoards([two]);
    expect(b?.type).toBeUndefined();
    expect(b?.needs).toEqual(['Descripción', 'Severidad']);
  });
});

describe('pickBoard', () => {
  const boards = captureBoards([tasks, errors, requests]);

  // The board it was opened from, else the last one used on this device, else the first that takes
  // a title, skipping a remembered board that no longer does; and it says when the board it was
  // opened from asks for more.
  it.each<[Parameters<typeof pickBoard>[1], Record<string, unknown>]>([
    [
      { here: 'Pedidos', last: 'Tareas' },
      { board: { name: 'Pedidos' }, why: 'here' },
    ],
    [{ last: 'Pedidos' }, { board: { name: 'Pedidos' }, why: 'last' }],
    [{ last: 'Errores' }, { board: { name: 'Tareas' }, why: 'first' }],
    [{ last: 'Gone' }, { why: 'first' }],
    [
      { here: 'Errores', last: 'Pedidos' },
      { board: { name: 'Pedidos' }, why: 'last', skipped: 'Errores' },
    ],
  ])('picks from %o', (from, picked) => {
    expect(pickBoard(boards, from)).toMatchObject(picked);
  });

  it('has nothing to offer when no board takes a title alone', () => {
    expect(pickBoard(captureBoards([errors]), {})).toEqual({ board: undefined, why: 'none' });
  });
});

describe('where it lands and what it sends', () => {
  it('lands in the start state, or the step to complete it', () => {
    expect(landsStep(type())).toBe('todo');
    expect(landsStep(requests.types[0] as TypeView)).toBe('fill');
    // A note fills the description the board needs to complete it: it starts ready.
    expect(landsStep(requests.types[0] as TypeView, true)).toBe('todo');
  });

  it('says the step the board leads it to, not the first one it skips', () => {
    const def = instantiate(requireTemplate('todos'), 'es', {}, sequenceIds());
    const step = (name: string) => def.steps.find((s) => s.name === name)?.id ?? '';
    const todo = type({
      initial: step('Tu parte'),
      states: [
        { name: step('Tu parte'), turn: 'human' },
        { name: step('Hacerlo'), turn: 'agent' },
      ] as TypeView['states'],
    });
    expect(landsStep(todo, false, def)).toBe(step('Hacerlo'));
  });

  it('says the person’s own step once they say they do it, and sends what they picked', () => {
    const def = instantiate(requireTemplate('todos'), 'es', {}, sequenceIds());
    const step = (name: string) => def.steps.find((s) => s.name === name)?.id ?? '';
    const mine = Object.values(def.parts).find((p) => p.name === 'Lo hago yo')?.id ?? '';
    const todo = type({
      initial: step('Tu parte'),
      states: [
        { name: step('Tu parte'), turn: 'human' },
        { name: step('Hacerlo'), turn: 'agent' },
      ] as TypeView['states'],
    });
    expect(landsStep(todo, false, def, { [mine]: 'yes' })).toBe(step('Tu parte'));
    const { fields } = capturePayload(todo, {
      title: 'A',
      note: '',
      values: { [mine]: 'yes' },
      photo: null,
    });
    expect(fields).toEqual({ title: 'A', [mine]: 'yes' });
  });

  it('puts the note in the description, else the first long text, else nowhere', () => {
    expect(noteField(requests.types[0] as TypeView)).toBe('description');
    expect(
      noteField(type({ fields: [title, { name: 'p3', module: 'markdown', label: 'Contexto' }] })),
    ).toBe('p3');
    expect(noteField(type())).toBeUndefined();
  });

  it('sends the title, the note and the photo as evidence', () => {
    const photo = new File(['x'], 'IMG_1.jpg', { type: 'image/jpeg' });
    const { fields, files } = capturePayload(requests.types[0] as TypeView, {
      title: '  Niebla con parallax ',
      note: ' dos capas ',
      photo,
    });
    expect(fields).toEqual({ title: 'Niebla con parallax', description: 'dos capas' });
    expect(files).toEqual([{ file: photo, role: 'single' }]);
  });

  it('sends a photo as a before or an after where the only image module compares', () => {
    const compare = type({
      layout: {
        ...LAYOUT,
        evidence: [
          { module: 'images', id: 'pair', variant: 'compare' },
          { module: 'log', id: 'log' },
        ],
      },
    });
    const photo = new File(['x'], 'IMG_2.jpg', { type: 'image/jpeg' });
    expect(photoPlaces(compare, photo.name)).toEqual([
      { role: 'before', module: 'pair', label: 'pair' },
      { role: 'after', module: 'pair', label: 'pair' },
    ]);
    expect(capturePayload(compare, { title: 'A', note: '', photo }).files).toEqual([
      { file: photo, role: 'before', module: 'pair' },
    ]);
    const after = { role: 'after', module: 'pair', label: 'pair' } as const;
    expect(capturePayload(compare, { title: 'A', note: '', photo, place: after }).files).toEqual([
      { file: photo, role: 'after', module: 'pair' },
    ]);
  });

  // A board such as «Diseño visual» takes images in three parts; the server refuses a photo that
  // does not say which one (DR3-8), so the photo always names its part.
  describe('a board with several parts that take a photo (DR3-8)', () => {
    const design = type({
      layout: {
        ...LAYOUT,
        evidence: [
          { module: 'images', id: 'refs', variant: 'gallery', label: 'Referencias' },
          { module: 'images', id: 'shots', label: 'Imágenes' },
          { module: 'images', id: 'ab', variant: 'compare', label: 'A y B' },
          { module: 'diff', id: 'changes', label: 'Cambios' },
        ],
      },
    });
    const photo = new File(['x'], 'IMG_3.jpg', { type: 'image/jpeg' });

    it('offers each part that takes it, a compare as its before and its after', () => {
      expect(photoPlaces(design, photo.name)).toEqual([
        { role: 'single', module: 'refs', label: 'Referencias' },
        { role: 'single', module: 'shots', label: 'Imágenes' },
        { role: 'before', module: 'ab', label: 'A y B' },
        { role: 'after', module: 'ab', label: 'A y B' },
      ]);
    });

    it('sends the photo to the first part unless another is picked', () => {
      expect(capturePayload(design, { title: 'A', note: '', photo }).files).toEqual([
        { file: photo, role: 'single', module: 'refs' },
      ]);
      const picked = { role: 'single', module: 'shots', label: 'Imágenes' } as const;
      expect(capturePayload(design, { title: 'A', note: '', photo, place: picked }).files).toEqual([
        { file: photo, role: 'single', module: 'shots' },
      ]);
    });

    it('never sends a part the board does not have', () => {
      const gone = { role: 'single', module: 'old', label: 'Old' } as const;
      expect(capturePayload(design, { title: 'A', note: '', photo, place: gone }).files).toEqual([
        { file: photo, role: 'single', module: 'refs' },
      ]);
    });
  });

  it('offers any role, with no part named, on a board without parts for files', () => {
    expect(photoPlaces(type(), 'IMG_4.jpg')).toEqual([
      { role: 'single' },
      { role: 'before' },
      { role: 'after' },
    ]);
  });

  it('names a camera photo after the item, not by the camera’s number (DR2-24)', () => {
    const shot = new File(['x'], '17318745963215428.jpg', { type: 'image/jpeg' });
    const [sent] = capturePayload(requests.types[0] as TypeView, {
      title: '  Botón gris en Safari: ¿por qué? ',
      note: '',
      photo: shot,
    }).files;
    expect(sent?.file.name).toBe('boton-gris-en-safari-por-que.jpg');
    expect(sent?.file.type).toBe('image/jpeg');
    expect(sent?.file.size).toBe(1);
    expect(photoName('image.JPEG', 'Niebla')).toBe('niebla.jpeg');
    expect(photoName('2026-11-17_14-55.png', '')).toBe('photo.png');
    expect(photoName('1731874596321', '¡!')).toBe('photo.jpg');
    // A photo picked with a name of its own keeps it.
    expect(photoName('boton-gris.png', 'Otra cosa')).toBe('boton-gris.png');
    expect(photoName('IMG_1.jpg', 'Otra cosa')).toBe('IMG_1.jpg');
  });

  it('sends no empty note and no files without a photo', () => {
    expect(
      capturePayload(requests.types[0] as TypeView, { title: 'A', note: '  ', photo: null }),
    ).toEqual({ fields: { title: 'A' }, files: [] });
  });
});

describe('the last board used on this device', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is kept per project', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    rememberBoard('p1', 'Pedidos');
    expect(lastBoard('p1')).toBe('Pedidos');
    expect(lastBoard('p2')).toBeUndefined();
  });

  it('survives storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => rememberBoard('p1', 'Pedidos')).not.toThrow();
    expect(lastBoard('p1')).toBeUndefined();
  });
});

// P7-F5: a save with a photo the phone could no longer read hung with no word, and the words typed
// were lost on reload.
describe('a photo the phone can no longer read', () => {
  it('is told before the upload', async () => {
    const gone = new Blob(['x']);
    vi.spyOn(gone, 'slice').mockReturnValue({
      arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
    } as unknown as Blob);
    await expect(readable(gone)).resolves.toBe(false);
    await expect(readable(new Blob(['png']))).resolves.toBe(true);
  });
});

describe('the words of a save that failed', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  };

  it('stay for that project until a save succeeds', () => {
    stub();
    keepDraft('p1', { title: 'Item con foto', note: 'nota' });
    expect(readDraft('p2')).toBeUndefined();
    expect(readDraft('p1')).toEqual({ title: 'Item con foto', note: 'nota' });
    expect(readDraft('p1')).toEqual({ title: 'Item con foto', note: 'nota' });
    clearDraft('p1');
    expect(readDraft('p1')).toBeUndefined();
  });

  it('are not kept blank, and storage that throws loses nothing else', () => {
    stub();
    keepDraft('p1', { title: ' ', note: '' });
    expect(readDraft('p1')).toBeUndefined();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => keepDraft('p1', { title: 'a', note: '' })).not.toThrow();
    expect(readDraft('p1')).toBeUndefined();
  });
});

describe('openCapture', () => {
  it('opens on the board given, closes, and starts a new capture on each opening', () => {
    openCapture({ board: 'Tareas' });
    const first = captureNow();
    expect(first).toMatchObject({ open: true, o: { board: 'Tareas' } });
    closeCapture();
    expect(captureNow()).toMatchObject({ open: false, seq: first.seq });
    openCapture();
    expect(captureNow()).toMatchObject({ open: true, seq: first.seq + 1, o: {} });
    closeCapture();
  });
});
