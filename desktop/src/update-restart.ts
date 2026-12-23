// «Restart» on an update: the app quits and the installer replaces it silently, which takes several
// seconds with no window at all, so it looked like a crash. Before it quits, a small window says
// «Updating Otea…» and that it reopens by itself, and stays up long enough to be read. Pure: main.ts
// draws the window and hands over the installer.

// How long the notice is up before the app quits: time to read one line, short enough not to feel
// like a delay.
export const NOTICE_MS = 2200;

// A restart still looking or downloading is called off when the window goes out of sight: the
// download goes on, and the update is offered when it is ready. Never a restart nobody sees coming.
export function cancelWhenOutOfSight(
  win: { on(event: 'hide' | 'minimize', run: () => void): unknown },
  cancel: () => void,
): void {
  win.on('hide', cancel);
  win.on('minimize', cancel);
}

// Whether the restart still goes on after waiting for the terminal's npm. With no wait it is the
// tap's own moment. After one, a window gone out of sight meanwhile stops it, and else the page says
// again: something typed or agents at work since.
export async function stillWanted(o: {
  waited: boolean;
  wentOutOfSight: () => boolean;
  ask: () => Promise<boolean>;
}): Promise<boolean> {
  if (!o.waited) return true;
  if (o.wentOutOfSight()) return false;
  return o.ask();
}

// What quitAndInstall is given for a restart the person asked for: on Windows the installer is not
// silent, so it is seen, and it opens Otea again (build/installer.nsh). A quit that installs on its
// own is electron-updater's: silent, and Otea stays closed.
export const restartInstall = (
  platform: NodeJS.Platform,
): [isSilent: boolean, isForceRunAfter: boolean] => [platform !== 'win32', true];

// How long the install waits at most for what is done before it.
export const BEFORE_MS = 6000;

export async function restartWithNotice(o: {
  // Done while the notice is up and before the install: what the installer is about to end is noted
  // (cut.ts). What it throws, or its taking longer than BEFORE_MS, never stops the update.
  before?: () => Promise<void>;
  // Draws the notice; what it throws never stops the update.
  show: () => void;
  sleep: (ms: number) => Promise<void>;
  // Quits and installs.
  install: () => void;
  // The installer could not be handed over: take the notice down and give the app back, so the
  // person is not left with a notice that never ends and a window that never returns.
  recover: () => void;
}): Promise<void> {
  const noted = o.before && Promise.race([o.before().catch(() => {}), o.sleep(BEFORE_MS)]);
  try {
    o.show();
    await o.sleep(NOTICE_MS);
  } catch {
    // A window that could not be drawn is no reason to leave the update undone.
  }
  await noted;
  try {
    o.install();
  } catch {
    o.recover();
  }
}
