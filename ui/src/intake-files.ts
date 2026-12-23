import type { LayoutEntry as CoreEntry } from '../../src/core/modules.ts';
import { moduleAccepts } from '../../src/core/placement.ts';
import type { Marking } from './components/mark/marks.ts';
import { evidenceEntries } from './evidence.ts';
import { language, t } from './i18n/i18n.ts';
import type { EvidenceRole, LayoutEntry, LayoutSlot, TypeView } from './types.ts';

// The files a new item is filed with: the server's limits (src/core/evidence.ts, src/server/writes.ts).
export const MAX_FILE_MB = 50;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
export const MAX_FILES = 10;

const SLOTS: readonly LayoutSlot[] = ['evidence', 'body', 'side', 'phone'];

// A file picked, dropped or pasted, before the item exists. key tells two picks of one file apart.
// `marking` is what the person marked on a picture (components/mark).
export type FileDraft = { key: string; file: File; role: EvidenceRole; marking?: Marking };

// The roles a file of this type can take: a type with no evidence module takes any; a compare takes
// a before and an after, every other module single files. One role offered is no choice at all.
// Given the file, only the modules that take it count (the server places it in one of them): a photo
// on a board whose only image module compares is a before or an after. When none takes it, the
// type's roles stand and the server says why it refuses.
export function rolesFor(type: TypeView, filename?: string): EvidenceRole[] {
  const all = evidenceEntries(type, SLOTS);
  const taking =
    filename === undefined ? [] : all.filter((e) => moduleAccepts(e as CoreEntry, filename));
  const modules = taking.length > 0 ? taking : all;
  if (modules.length === 0) return ['single', 'before', 'after'];
  const isCompare = ({ module, variant }: LayoutEntry) =>
    module === 'images' && variant === 'compare';
  const single: EvidenceRole[] = modules.some((entry) => !isCompare(entry)) ? ['single'] : [];
  const pair: EvidenceRole[] = modules.some(isCompare) ? ['before', 'after'] : [];
  return [...single, ...pair];
}

export function firstRole(roles: readonly EvidenceRole[]): EvidenceRole {
  return roles[0] ?? 'single';
}

const IMAGE = /\.(gif|png|jpe?g|webp)$/i;

// Only the formats evidence shows inline as images get a thumbnail (never SVG).
export function isImage(name: string): boolean {
  return IMAGE.test(name);
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

// A phone camera's name says nothing: a long number («1732717234567.jpg»), a date and time
// («PXL_20261127_143210123.jpg»), or just «image.jpg». Chips show it as what it is, "Foto 14:32",
// from the number when it is a time in milliseconds, else the file's own time. A name with words
// of its own is the person's and stays.
const CAMERA =
  /^(?:(?:IMG|PXL|VID|MVIMG|image|photo|picture)[_-]?)?[\d_-]{8,}$|^(?:image|photo|picture)$/i;

export function shownFileName(name: string, lastModified = 0): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  if (!CAMERA.test(stem)) return name;
  const epoch = /^\d{13}$/.test(stem) ? Number(stem) : 0;
  const when = epoch > 0 ? epoch : lastModified;
  const picture = isImage(name);
  if (when <= 0) return t(picture ? 'file.photoBare' : 'file.otherBare');
  const time = new Intl.DateTimeFormat(language(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(when);
  return t(picture ? 'file.photo' : 'file.other', { time });
}

export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function tooLarge(file: Pick<File, 'size'>): boolean {
  return file.size > MAX_FILE_BYTES;
}

// The drafts with the new files after them, as many as fit.
export function withFiles(
  drafts: readonly FileDraft[],
  files: readonly File[],
  // One role for every file, or each file's own (the first its modules take).
  role: EvidenceRole | ((file: File) => EvidenceRole),
  key: () => string,
): FileDraft[] {
  const room = Math.max(0, MAX_FILES - drafts.length);
  const roleOf = typeof role === 'function' ? role : () => role;
  return [
    ...drafts,
    ...files.slice(0, room).map((file) => ({ key: key(), file, role: roleOf(file) })),
  ];
}
