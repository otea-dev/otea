import { useSyncExternalStore } from 'react';

// The two windows about projects, opened from anywhere (the project menu, the overview, Configuración):
// adding one, and deleting the one the page is on. Where the desktop app chooses folders with the
// system's own chooser, adding goes there and no window opens.

export type Dialog =
  | { kind: 'add' }
  | { kind: 'delete' }
  | { kind: 'purge'; id: string; name: string; both?: boolean };

// The one thing the desktop app's window exposes to the project's page (desktop/src/preload.ts).
export type DesktopProjects = {
  addProject(): Promise<{ status: 'opened' | 'cancelled' | 'failed'; error?: string }>;
  forgetFolders(folders: string[]): Promise<void>;
};

export const desktopProjects = (): DesktopProjects | undefined =>
  (globalThis as { oteaDesktopProjects?: DesktopProjects }).oteaDesktopProjects;

let open: Dialog | undefined;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export function openDialog(next: Dialog): void {
  open = next;
  emit();
}

export function closeDialog(): void {
  open = undefined;
  emit();
}

export const dialogOpen = (): Dialog | undefined => open;

export function useDialog(): Dialog | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dialogOpen,
    dialogOpen,
  );
}

// «Agregar un proyecto»: the system's folder chooser in the desktop app, else the window with a box
// for the folder's path. `fail` hears what the desktop's own try said when it could not.
export async function addProject(fail: (why: string) => void = () => undefined): Promise<void> {
  const desktop = desktopProjects();
  if (!desktop) return openDialog({ kind: 'add' });
  const done = await desktop.addProject().catch((error: unknown) => ({
    status: 'failed' as const,
    error: error instanceof Error ? error.message : String(error),
  }));
  if (done.status === 'failed') fail(done.error ?? '');
}
