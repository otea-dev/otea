// The desktop app's own preferences, which only its window can reach: the preload exposes them as
// window.oteaDesktopPrefs (desktop/src/preload.ts) and the main process keeps them in its
// settings.json. A browser, or a phone, has none.
export type DesktopPrefs = {
  // Bring Otea to the front when an agent asks. Off unless chosen.
  bringToFront(): Promise<boolean>;
  setBringToFront(on: boolean): Promise<boolean>;
  // The desktop app's own version, which the report in Settings names.
  appVersion(): Promise<string>;
  // The window's zoom in percent (50 to 300), a move of it, and a subscription for the keys and the
  // wheel. An app older than the desk page has none of the three.
  zoom?(): Promise<number>;
  moveZoom?(move: 'in' | 'out' | 'reset'): Promise<number>;
  onZoom?(listener: (percent: number) => void): () => void;
};

export function desktopPrefs(): DesktopPrefs | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { oteaDesktopPrefs?: DesktopPrefs }).oteaDesktopPrefs;
}
