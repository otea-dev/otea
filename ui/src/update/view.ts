// The update as the desktop app's main process says it (desktop/src/update-state.ts), and the one
// bridge the desk's page reaches it by (desktop/src/preload.ts, `oteaDesktopUpdate`). There is no
// bridge in a browser or on the phone: there is nothing to update from the page, so nothing is
// offered. What arrives is data: read here field by field, drawn as text, never as markup.
export type Phase = 'none' | 'checking' | 'available' | 'downloading' | 'ready' | 'link' | 'failed';

export type Words = {
  title: string;
  news: { title: string; text: string }[];
  fixes: string[];
};
export type Notes = { version: string; date: string; en: Words; es: Words };
export type NotesView = { state: 'loading' } | { state: 'ok'; notes: Notes } | { state: 'missing' };

export type UpdateView = {
  phase: Phase;
  current: string;
  next?: string;
  releaseUrl: string;
  told: boolean;
  notes: NotesView;
  now: NotesView;
  updated?: { from?: string };
};

export type UpdateBridge = {
  state(): Promise<unknown>;
  onChange(listener: (view: unknown) => void): () => void;
  told(version: string): Promise<unknown>;
  confirmed(): Promise<unknown>;
  restart(): Promise<void>;
  openRelease(which?: 'current'): Promise<void>;
  terminalVersion(): Promise<string | undefined>;
};

export function desktopUpdate(): UpdateBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { oteaDesktopUpdate?: UpdateBridge }).oteaDesktopUpdate;
}

const PHASES: readonly string[] = [
  'none',
  'checking',
  'available',
  'downloading',
  'ready',
  'link',
  'failed',
];
const VERSION = /^\d+\.\d+\.\d+$/;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function words(v: unknown): Words | undefined {
  if (!isObject(v) || !text(v.title, 200) || !Array.isArray(v.news) || !Array.isArray(v.fixes))
    return undefined;
  if (v.news.length > 10 || v.fixes.length > 20) return undefined;
  const news: Words['news'] = [];
  for (const n of v.news) {
    if (!isObject(n) || !text(n.title, 200) || !text(n.text, 600)) return undefined;
    news.push({ title: n.title, text: n.text });
  }
  const fixes: string[] = [];
  for (const f of v.fixes) {
    if (!text(f, 400)) return undefined;
    fixes.push(f);
  }
  return { title: v.title, news, fixes };
}

function notesView(v: unknown): NotesView {
  if (!isObject(v)) return { state: 'missing' };
  if (v.state === 'loading') return { state: 'loading' };
  if (v.state !== 'ok' || !isObject(v.notes)) return { state: 'missing' };
  const n = v.notes;
  const en = words(n.en);
  const es = words(n.es);
  if (!text(n.version, 20) || !VERSION.test(n.version) || !text(n.date, 10) || !en || !es)
    return { state: 'missing' };
  return { state: 'ok', notes: { version: n.version, date: n.date, en, es } };
}

// What main sent, or nothing when it is not the shape of a view.
export function readUpdateView(raw: unknown): UpdateView | undefined {
  if (!isObject(raw) || typeof raw.phase !== 'string' || !PHASES.includes(raw.phase))
    return undefined;
  if (!text(raw.current, 20) || !VERSION.test(raw.current) || !text(raw.releaseUrl, 300))
    return undefined;
  const next = text(raw.next, 20) && VERSION.test(raw.next) ? raw.next : undefined;
  // Updated: from a version, or from one that is not known (an empty object): never a made-up one.
  const updated: { from?: string } | undefined = isObject(raw.updated)
    ? text(raw.updated.from, 20) && VERSION.test(raw.updated.from)
      ? { from: raw.updated.from }
      : {}
    : undefined;
  return {
    phase: raw.phase as Phase,
    current: raw.current,
    ...(next === undefined ? {} : { next }),
    releaseUrl: raw.releaseUrl,
    told: raw.told === true,
    notes: notesView(raw.notes),
    now: notesView(raw.now),
    ...(updated === undefined ? {} : { updated }),
  };
}

// «0.12» for 0.12.0, «0.12.1» for a patch: how the capsule and the row name a version.
export const shortVersion = (v: string): string => (v.endsWith('.0') ? v.slice(0, -2) : v);

// What the person is to be offered, from one reading of the view.
export const isNewReady = (v: UpdateView | undefined): v is UpdateView & { next: string } =>
  !!v && (v.phase === 'ready' || v.phase === 'link') && v.next !== undefined;

export const isOlder = (a: string, b: string): boolean => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
};
