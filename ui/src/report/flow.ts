// The one comment being written, kept here (not in the window) so closing it loses nothing. What
// has words is also kept by this computer's server (saveReportDraft), which sends it with the same
// bytes under the same key however often it is tried.
import { useEffect, useSyncExternalStore } from 'react';
import type { ReportData } from '../../../src/app/report-data.ts';
import {
  type MyReports,
  REPORT_LIMITS,
  type ReportContent,
  type ReportDraft,
  type ReportKind,
  type ReportPicture,
  type ReportPlace,
  type ReportPlatform,
  type ReportsState,
  type SendResult,
} from '../../../src/core/reports.ts';
import {
  discardReportDraft,
  fetchMyReports,
  fetchReportData,
  fetchReportDraft,
  fetchReports,
  saveReportDraft,
  sendReport,
} from '../api.ts';
import type { Spot } from '../components/annotate/spot.ts';
import type { Marking } from '../components/mark/marks.ts';
import type { FileDraft } from '../intake-files.ts';
import { captureWindow, shareScreen } from './capture.ts';
import { preparePictures } from './pictures.ts';

// A picture being worked on, or one a kept draft already holds as it will leave.
export type Picture =
  | {
      key: string;
      draft: FileDraft;
      covers: readonly Spot[];
      // Added by the person, and not the capture Otea took itself.
      added: boolean;
      made?: undefined;
    }
  | { key: string; made: ReportPicture };

// Where the person was when they pressed the button.
export type Where = { view: string; item: boolean; width: number; height: number };

export type Problem =
  | { of: 'picture' | 'three' | 'capture' | 'tab' }
  | {
      of: 'send';
      // `local`: this computer did not answer before anything left. `noanswer`: it did not answer
      // the send. `unknown`: after that, the kept draft is gone, so it may have arrived.
      outcome: Exclude<SendResult['outcome'], 'sent'> | 'local' | 'noanswer' | 'unknown';
      retryAfter?: number | undefined;
      // This computer's server holds what was written.
      kept: boolean;
    };

export type Flow = {
  open: boolean;
  step: 'kept' | 'pictures' | 'write' | 'sent' | 'mine';
  // Where «Mis reportes» goes back to.
  back?: 'kept' | 'pictures' | 'sent' | undefined;
  pictures: readonly Picture[];
  // The pictures as they will leave, once they match `pictures`.
  ready: readonly ReportPicture[] | undefined;
  kind: ReportKind;
  text: string;
  // Of a kept draft, which leaves as it was kept; else of whoever is here (originOf).
  from: ReportPlace | undefined;
  platform: ReportPlatform | undefined;
  // What the person chose where Otea could not tell.
  picked: ReportPlatform | undefined;
  attach: boolean;
  data: ReportData | 'reading' | 'failed' | undefined;
  where: Where | undefined;
  sending: boolean;
  problem: Problem | undefined;
  number: number | undefined;
};

const FRESH: Flow = {
  open: false,
  step: 'pictures',
  pictures: [],
  ready: [],
  kind: 'bug',
  text: '',
  from: undefined,
  platform: undefined,
  picked: undefined,
  attach: true,
  data: undefined,
  where: undefined,
  sending: false,
  problem: undefined,
  number: undefined,
};

let flow = FRESH;
const listeners = new Set<() => void>();
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
  };
};
const set = (patch: Partial<Flow>) => {
  flow = { ...flow, ...patch };
  for (const tell of listeners) tell();
};
export const useFlow = (): Flow =>
  useSyncExternalStore(
    subscribe,
    () => flow,
    () => flow,
  );

// What was last asked of the server: a retry of the same content asks for that key, never a new one.
let asked: { key: string; bytes: string } | undefined;
// The send before this one was never answered: it may have arrived.
let unanswered = false;
let serial = 0;
let preparing: Promise<void> = Promise.resolve();
let turn = 0;
let opening = false;
// What this press captured, for a new comment if the kept one is thrown away.
let pressed: { shot: Blob | null; where: Where } | undefined;

const nextKey = () => `report-${Date.now().toString(36)}-${++serial}`;

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function working(file: Blob, added: boolean): Picture {
  const key = nextKey();
  const type = file.type || 'image/png';
  const named = new File([file], `${key}.${EXTENSIONS[type] ?? 'png'}`, { type });
  return { key, draft: { key, file: named, role: 'single' }, covers: [], added };
}

const hasUnsent = (): boolean =>
  flow.step !== 'sent' &&
  (flow.text.trim() !== '' ||
    flow.pictures.some(
      (p) =>
        p.made !== undefined || p.added || p.covers.length > 0 || !!p.draft.marking?.marks.length,
    ));

// Draws the pictures again after any change; an older drawing never takes a newer one's place.
function setPictures(pictures: readonly Picture[], patch: Partial<Flow> = {}): void {
  const mine = ++turn;
  set({ pictures, ready: undefined, problem: undefined, ...patch });
  preparing = preparePictures(
    pictures.map((p) =>
      p.made
        ? { made: p.made }
        : { file: p.draft.file, marks: p.draft.marking?.marks, covers: p.covers },
    ),
  ).then(
    (ready) => {
      if (mine === turn) set({ ready });
    },
    () => {
      if (mine === turn) set({ problem: { of: 'picture' } });
    },
  );
}

function fresh(shot: Blob | null, where: Where): void {
  asked = undefined;
  unanswered = false;
  set({ ...FRESH, open: true, where });
  setPictures(shot ? [working(shot, false)] : []);
}

function restore(draft: ReportDraft, where: Where): void {
  const { key, ...content } = draft;
  asked = { key, bytes: JSON.stringify(content) };
  unanswered = false;
  const made = content.pictures ?? [];
  turn += 1;
  preparing = Promise.resolve();
  set({
    ...FRESH,
    where,
    step: 'kept',
    kind: content.kind,
    text: content.text,
    from: content.from,
    platform: content.platform,
    attach: content.kind !== 'bug' || content.data !== undefined,
    data: content.data as ReportData | undefined,
    pictures: made.map((each) => ({ key: nextKey(), made: each })),
    ready: made,
  });
}

// The button's press. The picture of the page is taken first, before anything of this shows in it.
export async function openReport(where: Where): Promise<void> {
  if (flow.open || opening) return;
  opening = true;
  void readMine();
  try {
    const shot = await captureWindow();
    pressed = { shot, where };
    if (hasUnsent()) set({ open: true, step: 'kept', problem: undefined });
    else {
      const draft = await fetchReportDraft(new AbortController().signal).catch(() => null);
      if (draft) {
        restore(draft, where);
        set({ open: true });
      } else fresh(shot, where);
    }
  } finally {
    opening = false;
  }
}

export function resume(): void {
  set({ step: 'write' });
}

export async function discard(): Promise<void> {
  turn += 1;
  if (asked) await discardReportDraft(asked.key).catch(() => undefined);
  if (pressed) fresh(pressed.shot, pressed.where);
}

// Where the report says it was sent from: what the window shows and what leaves.
// `asks`: the system is not known, so the person says it if they want to.
export function originOf(now: Flow, state: ReportsState | undefined) {
  const here = state?.available && state.invited ? state : undefined;
  const from = now.from ?? here?.from;
  if (!from) return undefined;
  const platform = now.from ? now.platform : here?.platform;
  return { from, platform: platform ?? now.picked, asks: platform === undefined };
}

export function setPlatform(picked: ReportPlatform | undefined): void {
  set({ picked, problem: undefined });
}

function content(): ReportContent {
  const { from, platform } = originOf(flow, reports) ?? {};
  const { kind, text, ready = [], attach, data } = flow;
  const sent = kind === 'bug' && attach && typeof data === 'object' ? data : undefined;
  return {
    kind,
    text,
    ...(from ? { from } : {}),
    ...(platform ? { platform } : {}),
    ...(ready.length ? { pictures: [...ready] } : {}),
    ...(sent ? { data: sent } : {}),
  };
}

// The window goes; nothing written is lost.
export async function close(): Promise<void> {
  if (flow.step === 'sent' || !hasUnsent()) {
    if (asked && flow.step !== 'sent') void discardReportDraft(asked.key).catch(() => undefined);
    asked = undefined;
    turn += 1;
    set(FRESH);
    return;
  }
  set({ open: false });
  await preparing;
  if (!flow.text.trim() || !flow.ready) return;
  const next = content();
  const bytes = JSON.stringify(next);
  if (asked?.bytes === bytes) return;
  const saved = await saveReportDraft(next).catch(() => undefined);
  if (saved) asked = { key: saved.key, bytes };
}

export function toPictures(): void {
  set({ step: 'pictures', problem: undefined });
}

export function toWrite(): void {
  set({ step: 'write', problem: undefined });
}

export function withoutPictures(): void {
  setPictures([], { step: 'write' });
}

export function setKind(kind: ReportKind): void {
  set({ kind, problem: undefined });
}

export function setText(text: string): void {
  set({ text, problem: undefined });
}

export function setAttach(attach: boolean): void {
  set({ attach, problem: undefined });
}

// Read once for a report of an error, so what is shown is what a retry sends.
export async function readData(): Promise<void> {
  const { where, data } = flow;
  if (!where || (data !== undefined && data !== 'failed')) return;
  set({ data: 'reading' });
  const read = await fetchReportData(where, new AbortController().signal).then(
    (found) => (Array.isArray(found.errors) ? found : 'failed'),
    () => 'failed' as const,
  );
  if (flow.data === 'reading') set({ data: read });
}

async function opens(file: Blob): Promise<boolean> {
  try {
    (await createImageBitmap(file)).close();
    return true;
  } catch {
    return false;
  }
}

// `replace`: the person's pictures take the place of those there.
export async function addPictures(files: readonly Blob[], replace = false): Promise<void> {
  if (files.length === 0) return;
  const good: Blob[] = [];
  for (const file of files) if (await opens(file)) good.push(file);
  const before = replace && good.length > 0 ? [] : flow.pictures;
  const room = REPORT_LIMITS.pictures - before.length;
  const problem: Problem | undefined =
    good.length < files.length
      ? { of: 'picture' }
      : good.length > room
        ? { of: 'three' }
        : undefined;
  if (good.length > 0 && room > 0)
    setPictures([...before, ...good.slice(0, room).map((file) => working(file, true))]);
  if (problem) set({ problem });
}

export async function captureShared(replace = false): Promise<void> {
  try {
    const shot = await shareScreen();
    if (shot) await addPictures([shot], replace);
  } catch (error) {
    set({ problem: { of: (error as Error).name === 'NotTheTab' ? 'tab' : 'capture' } });
  }
}

export function removePicture(key: string): void {
  setPictures(flow.pictures.filter((p) => p.key !== key));
}

function change(key: string, patch: (p: Extract<Picture, { draft: FileDraft }>) => Picture): void {
  setPictures(flow.pictures.map((p) => (p.key === key && !p.made ? patch(p) : p)));
}

export function mark(key: string, marking: Marking): void {
  change(key, (p) => ({ ...p, draft: { ...p.draft, marking } }));
}

export function cover(key: string, covers: readonly Spot[]): void {
  change(key, (p) => ({ ...p, covers }));
}

export async function submit(): Promise<void> {
  if (flow.sending || !flow.text.trim()) return;
  set({ sending: true, problem: undefined });
  const whose = era;
  await preparing;
  // The invitation changed meanwhile: there is nothing of this person's left to send.
  if (whose !== era) return;
  // Nothing leaves before it was shown.
  if (!flow.ready || (flow.kind === 'bug' && flow.attach && flow.data === 'reading')) {
    set({ sending: false });
    return;
  }
  const next = content();
  const bytes = JSON.stringify(next);
  const fail = (
    outcome: Extract<Problem, { of: 'send' }>['outcome'],
    kept: boolean,
    retryAfter?: number,
  ) => set({ sending: false, problem: { of: 'send', outcome, kept, retryAfter } });
  let key: string;
  if (asked?.bytes === bytes) key = asked.key;
  else {
    const saved = await saveReportDraft(next).catch(() => undefined);
    if (whose !== era) return;
    if (!saved) return fail('local', false);
    key = saved.key;
    asked = { key, bytes };
    unanswered = false;
  }
  const result = await sendReport(key).catch(() => undefined);
  if (whose !== era) return;
  if (!result?.outcome) {
    unanswered = true;
    return fail('noanswer', true);
  }
  if (result.outcome === 'sent') {
    asked = undefined;
    unanswered = false;
    turn += 1;
    set({ ...FRESH, open: flow.open, step: 'sent', number: result.number });
    void readMine();
    return;
  }
  if (result.outcome === 'revoked' || result.outcome === 'not_invited') void refreshReports();
  if (result.outcome === 'changed') {
    // The server no longer holds what this key named: the next press keeps it again. It may be
    // that the invitation is another's now.
    asked = undefined;
    void refreshReports();
    return fail(unanswered ? 'unknown' : 'changed', false);
  }
  // The service failed, or it is not known whether it arrived.
  if (result.outcome === 'service') unanswered = true;
  fail(result.outcome, true, 'retryAfter' in result ? result.retryAfter : undefined);
}

// ---- the invitation, read once for the button, the Preferences row and the window ----

let reports: ReportsState | undefined;
const watching = new Set<() => void>();
let reading = 0;

// The name what is held here belongs to, and how many times that changed.
let owner: string | undefined;
let era = 0;

// What one person wrote and listed is dropped when the invitation is another's, or was removed by
// hand. A revoke keeps it for the same name coming back.
function follow(next: ReportsState): void {
  if (!next.available) return;
  const name = next.invited ? next.name : next.revoked ? owner : undefined;
  if (owner !== undefined && name !== owner) {
    era += 1;
    turn += 1;
    readingMine += 1;
    preparing = Promise.resolve();
    asked = undefined;
    unanswered = false;
    pressed = undefined;
    mine = undefined;
    for (const tell of seeing) tell();
    set(FRESH);
  }
  owner = name;
}

export function takeReports(next: ReportsState): void {
  reading += 1;
  follow(next);
  reports = next;
  for (const tell of watching) tell();
}

export async function refreshReports(): Promise<void> {
  const mine = ++reading;
  const next = await fetchReports(new AbortController().signal).catch(() => undefined);
  // No answer, or not one: what was read stays.
  if (mine !== reading || typeof next?.available !== 'boolean') return;
  follow(next);
  reports = next;
  for (const tell of watching) tell();
}

const watch = (tell: () => void) => {
  watching.add(tell);
  return () => {
    watching.delete(tell);
  };
};

// `version`: the project's changes, which include the invitation saved, removed or refused.
export function useReports(version: number): ReportsState | undefined {
  const value = useSyncExternalStore(
    watch,
    () => reports,
    () => reports,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again on each change
  useEffect(() => {
    void refreshReports();
  }, [version]);
  return value;
}

// ---- «Mis reportes», read when the window opens and again after a send ----

let mine: MyReports | undefined;
const seeing = new Set<() => void>();
let readingMine = 0;

async function readMine(): Promise<void> {
  const turn_ = ++readingMine;
  const next = await fetchMyReports(new AbortController().signal).catch(() => undefined);
  if (turn_ !== readingMine) return;
  // No answer from this computer: what was shown is no longer known to be so.
  mine =
    next && typeof next.outcome === 'string'
      ? next
      : mine && 'reports' in mine
        ? { outcome: 'service', reports: mine.reports, at: mine.at }
        : undefined;
  for (const tell of seeing) tell();
}

export const useMine = (): MyReports | undefined =>
  useSyncExternalStore(
    (tell) => {
      seeing.add(tell);
      return () => {
        seeing.delete(tell);
      };
    },
    () => mine,
    () => mine,
  );

export function showMine(): void {
  if (flow.step !== 'mine' && flow.step !== 'write')
    set({ back: flow.step, step: 'mine', problem: undefined });
}

export function leaveMine(): void {
  set({ step: flow.back ?? 'pictures' });
}

export function resetReports(): void {
  reading += 1;
  readingMine += 1;
  mine = undefined;
  turn += 1;
  reports = undefined;
  owner = undefined;
  era += 1;
  flow = FRESH;
  asked = undefined;
  unanswered = false;
  pressed = undefined;
}
