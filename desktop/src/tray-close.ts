// Closing the app's window keeps Otea running (the window is hidden, never closed, unless the person
// is quitting). The on-screen guide tells the person «closing is not quitting» once, when they did it;
// this is the one bit main keeps for it, and the page learns it as a yes or a no (`oteaDesktopWindow`).
//
// It is yes only where the system surely has a tray for the person to find Otea in: Windows and macOS
// always do. A Linux desktop may have an indicator or an extension or none, and nothing can ask it, so
// there nothing is told of a tray (the window still hides; only the words and the drawing are held back).

export type CloseEvent = { preventDefault(): void };
export type Closable = {
  on(event: 'close', listener: (event: CloseEvent) => void): unknown;
  hide(): void;
};

export const surelyHasTray = (platform: string): boolean =>
  platform === 'win32' || platform === 'darwin';

export function keepInTray(
  win: Closable,
  { quitting, platform }: { quitting(): boolean; platform: string },
): { closedToTray(): boolean } {
  let hidden = false;
  win.on('close', (event) => {
    if (quitting()) return;
    event.preventDefault();
    hidden = surelyHasTray(platform);
    win.hide();
  });
  return { closedToTray: () => hidden };
}
