import { useSyncExternalStore } from 'react';
import { npmBridge } from './npm-bridge.ts';
import {
  appBridge,
  desktopUpdate,
  isNewReady,
  readUpdateView,
  setBrowserBridge,
  type UpdateView,
} from './view.ts';

// The update, as the desktop app's main process says it, read here once for the capsule, the rail's
// row, Configuración and the window. There is nothing here in a browser or on the phone: no bridge,
// no view, nothing is offered.
let view: UpdateView | undefined;
// The window «Qué hay de nuevo»: of the new version (`next`, before the update) or of the one that
// runs (`now`, after it, or from Configuración), and whether it opens as «Otea se actualizó».
export type Window = { of: 'next' | 'now'; done: boolean };
let window_: Window | undefined;
// The capsule of this version stands (or is about to): the row waits for it to be over.
let capsule = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const currentView = (): UpdateView | undefined => view;

export function setView(raw: unknown): void {
  const next = readUpdateView(raw);
  if (!next) return;
  view = next;
  emit();
}

// Starts following what says it: the app's main process through its bridge, or, in a browser served
// by the npm package, the server (never on a phone or a paired device, and never when the app's
// bridge is there: never two). Returns how to stop.
export function follow(o: { phone?: boolean } = {}): () => void {
  const bridge = appBridge() ?? (o.phone ? undefined : npmBridge());
  if (!bridge) return () => {};
  if (bridge !== appBridge()) setBrowserBridge(bridge);
  let live = true;
  bridge.state().then(
    (raw) => live && setView(raw),
    () => {},
  );
  const off = bridge.onChange((raw) => live && setView(raw));
  return () => {
    live = false;
    off();
    if (desktopUpdate() === bridge && bridge !== appBridge()) setBrowserBridge(undefined);
  };
}

// For a test: lets go of the browser's bridge.
export const stopFollowing = (): void => setBrowserBridge(undefined);

// The person asked to look: from the press to the answer, whatever the source says meanwhile. A press
// while one is under way is that look (several quick presses make one request, here and in the
// source).
let asking = false;
// The last look never came back with a view (the call failed, the session lapsed, the server answered
// something else): it did not answer, and the line says so until a look does.
let lookError = false;

export async function lookForUpdates(): Promise<void> {
  const bridge = desktopUpdate();
  if (asking || !bridge?.look) return;
  asking = true;
  lookError = false;
  emit();
  try {
    const raw = await bridge.look();
    if (readUpdateView(raw)) setView(raw);
    else lookError = true;
  } catch {
    lookError = true;
  } finally {
    asking = false;
    emit();
  }
}

export const useLookError = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => lookError,
    () => false,
  );

export const useLooking = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => asking,
    () => false,
  );

export const useUpdate = (): UpdateView | undefined =>
  useSyncExternalStore(
    subscribe,
    () => view,
    () => undefined,
  );

export const useWindow = (): Window | undefined =>
  useSyncExternalStore(
    subscribe,
    () => window_,
    () => undefined,
  );

export function openWindow(w: Window): void {
  window_ = w;
  emit();
}
export function closeWindow(): void {
  window_ = undefined;
  emit();
}

// The person closed the window (X, Escape, outside, «Later»). A restart still looking or downloading
// is called off with it: never one that nobody sees coming. The download goes on.
export function dismissWindow(): void {
  const restarting = view?.restarting;
  if (restarting === 'checking' || restarting === 'newer' || restarting === 'confirm')
    void desktopUpdate()?.cancelRestart?.();
  closeWindow();
}

export function holdCapsule(on: boolean): void {
  if (capsule === on) return;
  capsule = on;
  emit();
}
export const useCapsule = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => capsule,
    () => false,
  );

// The row over Preferencias: the new version is ready (or only to download), the capsule has said it
// and is over. It is no count and waits for nothing.
export const rowShown = (v: UpdateView | undefined, capsuleOn: boolean): boolean =>
  isNewReady(v) && v.told && !capsuleOn;

// For a test.
export function resetUpdate(): void {
  view = undefined;
  asking = false;
  lookError = false;
  window_ = undefined;
  capsule = false;
  emit();
}
