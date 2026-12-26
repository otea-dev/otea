import { useSyncExternalStore } from 'react';
import type { BoardDefinition } from '../../../src/core/board/model.ts';
import type { MarksInput } from '../../../src/core/marks.ts';
import type { LayoutEntry as CoreEntry } from '../../../src/core/modules.ts';
import { moduleAccepts } from '../../../src/core/placement.ts';
import type { NewFile } from '../api.ts';
import { evidenceEntries } from '../evidence.ts';
import {
  type FormValues,
  fieldLabel,
  initialValues,
  landingOf,
  missingToCreate,
  payloadOf,
} from '../intake.ts';
import { rolesFor } from '../intake-files.ts';
import { intakeSlots, intakeTypes } from '../item-types.ts';
import { KEPT_MS } from '../kept-files.ts';
import { fieldWord, stateWord } from '../preset-words.ts';
import type { CollectionView, EvidenceRole, FieldView, LayoutSlot, TypeView } from '../types.ts';

// The phone's quick capture (mock "Captura rápida", screen 3): a sheet from below with the title
// focused, the board it goes to as a chip, an optional note and photo, and Guardar. This file is
// its model and its open state; CaptureSheet.tsx draws it.
//
// Boards that ask for more than a title to create: the engine refuses an item without a field
// required at creation (src/core/fields.ts, invalid_fields), so the capture never sends one. It
// offers the boards that take a title alone, and those whose only other field asked at creation is
// their long text (Pedidos' "Qué necesitas", Errores' "Descripción"): the note fills it, and the
// sheet then asks for it by name. The others are listed, unpickable, saying what they ask for. A
// field required only to complete is no obstacle: the item lands in the step that completes it.

// ───────── open state: what the bottom bar's Nuevo (and today's +) calls ─────────

export type CaptureOpen = {
  // The board it was opened from: that board, when it takes a title alone.
  board?: string | undefined;
  // The button it was opened from: the sheet grows out of it as it rises.
  from?: (() => Element | null) | undefined;
  // How it starts: a free note that lands in the Bandeja (the default), or the board's form. A
  // board asked for starts the form.
  mode?: CaptureMode | undefined;
};

export type CaptureMode = 'note' | 'board';

// The way the sheet starts: the one asked for, the form when it was opened from a board, else a note.
export function startMode(o: CaptureOpen): CaptureMode {
  return o.mode ?? (o.board === undefined ? 'note' : 'board');
}

type CaptureState = { open: boolean; seq: number; o: CaptureOpen };

let state: CaptureState = { open: false, seq: 0, o: {} };
const listeners = new Set<() => void>();

function set(next: CaptureState) {
  state = next;
  for (const fn of [...listeners]) fn();
}

// Opens the capture sheet. Each opening starts blank.
export function openCapture(o: CaptureOpen = {}): void {
  set({ open: true, seq: state.seq + 1, o });
}

export function closeCapture(): void {
  if (state.open) set({ ...state, open: false });
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const snapshot = () => state;

// The open state now, outside React.
export const captureNow = snapshot;

export function useCapture(): CaptureState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// ───────── the boards it can go to ─────────

export type CaptureBoard = {
  name: string;
  // The type its items take: the first that may stand alone and needs nothing but a title and,
  // at most, its note.
  type?: TypeView;
  // The note's field, by its name, when the board asks for it at creation.
  noteNeeded?: string;
  // Why it cannot take a title alone: the fields it asks for at creation…
  needs?: string[];
  // …or the board it is always part of (a Studio "se divide en" that always splits).
  partOf?: string;
};

const TITLE_ONLY = { title: 'x' };

export function captureBoards(
  collections: readonly CollectionView[],
  partOf: (collection: string) => string | undefined = () => undefined,
): CaptureBoard[] {
  return collections.map((c) => {
    const parent = partOf(c.name);
    if (parent !== undefined) return { name: c.name, partOf: parent };
    const types = intakeTypes(c, undefined);
    for (const type of types) {
      const note = takes(type);
      if (note === true) return { name: c.name, type };
      if (note !== false) return { name: c.name, type, noteNeeded: note };
    }
    const first = types[0];
    const needs = first
      ? missingToCreate(first, TITLE_ONLY).map((f) => fieldWord(first, f) ?? fieldLabel(f))
      : [];
    return { name: c.name, needs };
  });
}

// Whether a type takes a title alone (true), a title and its note (the note's name), or not (false).
function takes(type: TypeView): true | string | false {
  const missing = missingToCreate(type, TITLE_ONLY);
  if (missing.length === 0) return true;
  const note = noteField(type);
  if (note !== undefined && missing.length === 1 && missing[0] === note)
    return fieldWord(type, note) ?? fieldLabel(note);
  return false;
}

export type BoardPick = {
  board: CaptureBoard | undefined;
  // Why this board: the one it was opened from, the last one used on this device, or the first.
  why: 'here' | 'last' | 'first' | 'none';
  // The board it was opened from, when that one cannot take a title alone.
  skipped?: string;
};

export function pickBoard(
  boards: readonly CaptureBoard[],
  { here, last }: { here?: string | undefined; last?: string | undefined },
): BoardPick {
  const ok = (name: string | undefined) =>
    name === undefined ? undefined : boards.find((b) => b.name === name && b.type);
  const skipped = here !== undefined && !ok(here) && boards.some((b) => b.name === here);
  const extra = skipped ? { skipped: here } : {};
  const at = ok(here);
  if (at) return { board: at, why: 'here' };
  const remembered = ok(last);
  if (remembered) return { board: remembered, why: 'last', ...extra };
  const first = boards.find((b) => b.type);
  return first ? { board: first, why: 'first', ...extra } : { board: undefined, why: 'none' };
}

// The step a captured item lands in, in the board's words: with its note when one is written or
// the board asks for it (a note can fill what the board needs to complete it), and past the step
// the published board (`def`) skips, as the desk's form says it. `extra`: what was picked in «More
// fields» («Lo hago yo» takes it to the person's own step).
export function landsStep(
  type: TypeView,
  noteWritten = false,
  def?: BoardDefinition,
  extra: FormValues = {},
): string {
  const note = noteField(type);
  const given =
    note !== undefined &&
    (noteWritten || type.fields.some((f) => f.name === note && f.required === 'create'));
  const values = {
    ...initialValues(type),
    ...extra,
    ...TITLE_ONLY,
    ...(given ? { [note]: 'x' } : {}),
  };
  return stateWord(type, landingOf(type, values, def).state);
}

// The other fields of the board's form, past the title and the note: under «More fields».
export function moreFields(type: TypeView): FieldView[] {
  const note = noteField(type);
  return intakeSlots(type)
    .map(({ field }) => field)
    .filter((field) => field.name !== 'title' && field.name !== note);
}

// The values that stand on this type: a choice picked for another board's field of the same name is
// none here, so it is neither shown, sent nor counted. What was typed stays for the board it was for.
export function fitValues(type: TypeView, values: FormValues): FormValues {
  return Object.fromEntries(
    Object.entries(values).filter(([name, value]) => {
      const choices = type.fields.find((field) => field.name === name)?.values;
      return !choices?.length || choices.includes(value);
    }),
  );
}

// Where the note goes: the long text the board asks for at creation, else the description, else
// its first long text.
export function noteField(type: TypeView): string | undefined {
  const long = type.fields.filter(
    (f) => f.name !== 'title' && (f.name === 'description' || f.module === 'markdown'),
  );
  return (
    long.find((f) => f.required === 'create') ??
    long.find((f) => f.name === 'description') ??
    long[0]
  )?.name;
}

// Where a photo can go on this type: each part (evidence module) that takes it, by the name the
// board gives it, a compare as its before and its after. The server refuses a photo that fits more
// than one part without saying which (DR3-8), so a photo always names its part. A type without
// parts for files takes it in any role.
export type PhotoPlace = { role: EvidenceRole; module?: string; label?: string };

const SLOTS: readonly LayoutSlot[] = ['evidence', 'body', 'side', 'phone'];

export function photoPlaces(type: TypeView, name: string): PhotoPlace[] {
  const taking = evidenceEntries(type, SLOTS).filter(
    (entry) => entry.id !== undefined && moduleAccepts(entry as CoreEntry, name),
  );
  if (taking.length === 0) return rolesFor(type, name).map((role) => ({ role }));
  return taking.flatMap(({ id, label, module, variant }): PhotoPlace[] => {
    const part = { module: id as string, label: label ?? (id as string) };
    return module === 'images' && variant === 'compare'
      ? [
          { role: 'before', ...part },
          { role: 'after', ...part },
        ]
      : [{ role: 'single', ...part }];
  });
}

export const samePlace = (a: PhotoPlace, b: PhotoPlace): boolean =>
  a.role === b.role && a.module === b.module;

// What Guardar sends: the title, the note where the type keeps it, the photo as evidence, in the
// place picked (else the first the type offers).
export function capturePayload(
  type: TypeView,
  {
    title,
    note,
    photo,
    place,
    marks,
    values = {},
  }: {
    title: string;
    note: string;
    // What was filled under «More fields».
    values?: FormValues | undefined;
    photo: File | null;
    place?: PhotoPlace | undefined;
    // What was marked on the photo: it goes with the photo, whatever fields the board has.
    marks?: MarksInput | null | undefined;
  },
): { fields: Record<string, string>; files: NewFile[] } {
  const fields: Record<string, string> = { ...payloadOf(values), title: title.trim() };
  const into = noteField(type);
  if (into && note.trim() !== '') fields[into] = note.trim();
  if (!photo) return { fields, files: [] };
  const places = photoPlaces(type, photo.name);
  const at = places.find((each) => place !== undefined && samePlace(each, place)) ??
    places[0] ?? { role: 'single' };
  const named = photoName(photo.name, title);
  const file =
    named !== photo.name
      ? new File([photo], named, { type: photo.type, lastModified: photo.lastModified })
      : photo;
  return {
    fields,
    files: [
      {
        file,
        role: at.role,
        ...(at.module === undefined ? {} : { module: at.module }),
        ...(marks ? { marks } : {}),
      },
    ],
  };
}

// The name a photo is kept under: the camera's own (a long number, «image.jpg») says nothing in the
// item's files, so the photo takes the item's title, made a file name (DR2-24). A name with words of
// its own (a picked «boton-gris.png», «IMG_1.jpg») stays as it is.
export function photoName(original: string, title: string): string {
  const dot = original.lastIndexOf('.');
  const stem = dot > 0 ? original.slice(0, dot) : original;
  const ext = dot > 0 ? original.slice(dot + 1).toLowerCase() : 'jpg';
  if (/[a-z]{2,}/i.test(stem.replace(/^(image|photo|picture)$/i, ''))) return original;
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'photo'}.${ext}`;
}

// ───────── the last board used, per device and project ─────────

const KEY = 'otea.capture.board';
const keyOf = (project: string | undefined) => (project ? `${KEY}:${project}` : KEY);

export function lastBoard(project: string | undefined): string | undefined {
  try {
    return localStorage.getItem(keyOf(project)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberBoard(project: string | undefined, board: string): void {
  try {
    localStorage.setItem(keyOf(project), board);
  } catch {
    // Storage off (a private window, blocked site data): the next capture starts on the first.
  }
}

// ───────── what was typed and not saved ─────────

const DRAFT = 'otea.capture.draft';
const draftKey = (project: string | undefined) => (project ? `${DRAFT}:${project}` : DRAFT);

// The words and, when one was picked, the board.
export type CaptureDraft = { title: string; note: string; board?: string; values?: FormValues };
// `loose`: typed and never tried: it goes when the person closes the form, as its photo does.
// What a save failed with stays until one succeeds.
type Stored = CaptureDraft & { at?: number; loose?: boolean };

function stored(project: string | undefined): Stored | undefined {
  try {
    const draft: unknown = JSON.parse(localStorage.getItem(draftKey(project)) ?? 'null');
    if (typeof draft !== 'object' || draft === null) return undefined;
    const { title, note, board, values, at, loose } = draft as Partial<Stored>;
    if (typeof title !== 'string' || typeof note !== 'string') return undefined;
    if (typeof at === 'number' && at <= Date.now() - KEPT_MS) return undefined;
    const filled = typeof values === 'object' && values !== null ? values : undefined;
    if (title.trim() === '' && note.trim() === '' && typeof board !== 'string' && !filled)
      return undefined;
    return {
      title,
      note,
      ...(typeof board === 'string' ? { board } : {}),
      ...(filled ? { values: filled } : {}),
      loose: loose === true,
    };
  } catch {
    return undefined;
  }
}

// Kept on the phone: reloading the page, or opening the sheet again, brings it back.
export function keepDraft(
  project: string | undefined,
  draft: CaptureDraft,
  typed: 'typed' | 'failed' = 'failed',
): void {
  // Typing over what a save failed with does not make it loose.
  const before = stored(project);
  const loose = typed === 'typed' && (before === undefined || before.loose === true);
  try {
    localStorage.setItem(
      draftKey(project),
      JSON.stringify({ ...draft, at: Date.now(), ...(loose ? { loose } : {}) }),
    );
  } catch {
    // Storage off: the words stay in the open sheet only.
  }
}

export function readDraft(project: string | undefined): CaptureDraft | undefined {
  const kept = stored(project);
  if (!kept) return undefined;
  const { title, note, board, values } = kept;
  return {
    title,
    note,
    ...(board === undefined ? {} : { board }),
    ...(values === undefined ? {} : { values }),
  };
}

// Whether what is kept outlives the sheet being closed: a save failed with it.
export const draftStays = (project: string | undefined): boolean =>
  stored(project)?.loose === false;

export function clearDraft(project: string | undefined): void {
  try {
    localStorage.removeItem(draftKey(project));
  } catch {
    // Storage off: nothing was kept.
  }
}

// Whether the phone can still read the picked file: a photo that was moved, deleted or revoked
// after it was picked fails here, before the upload, instead of hanging the save.
export async function readable(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}
