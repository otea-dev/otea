// Which page loads cross the screen with the cord (styles/project-switch.css): a change of project
// and nothing else. The page being left decides, as it goes.

const projectOf = (url: string): string | undefined =>
  /^\/p\/([^/]+)\//.exec(new URL(url).pathname)?.[1];

export function isProjectSwitch(from: string, to: string | undefined): boolean {
  if (!to) return false;
  const [a, b] = [projectOf(from), projectOf(to)];
  return a !== undefined && b !== undefined && a !== b;
}

type Leaving = {
  viewTransition?: { skipTransition(): void } | null;
  activation?: { entry?: { url?: string | null } | null } | null;
};

export function onLeaving(event: Leaving, from: string): void {
  if (!event.viewTransition) return;
  if (!isProjectSwitch(from, event.activation?.entry?.url ?? undefined))
    event.viewTransition.skipTransition();
}

export function watchProjectSwitch(): void {
  window.addEventListener('pageswap', (event) =>
    onLeaving(event as unknown as Leaving, window.location.href),
  );
}
