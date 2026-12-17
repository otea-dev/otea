// How a quit, or an update that restarts the app, treats npm replacing the terminal's otea
// (terminal-sync.ts). Waiting is for a short time and once: long enough for a normal install, short
// enough never to hold the person's choice. If npm is still running after it, it is left to finish
// or be cut, and the marker it wrote tells the next start to look and repair.
//
// The update's own quit is never swallowed: tapping «Restart and update» waits once, then
// quitAndInstall really runs, and the `before-quit` it raises must not wait again or turn into a
// plain quit (the app would close with no update applied).

export const SYNC_WAIT_MS = 30_000;

// Resolves once npm is not running, or the time is up: whichever comes first, once.
export async function waitForSync(o: {
  busy(): boolean;
  idle(): Promise<unknown>;
  sleep(ms: number): Promise<void>;
  waitMs?: number;
}): Promise<void> {
  if (!o.busy()) return;
  await Promise.race([o.idle(), o.sleep(o.waitMs ?? SYNC_WAIT_MS)]);
}

// What `before-quit` does: wait (once, holding the quit) or let it go. An update's restart is let go:
// it waited before it started.
//
// While the person has asked for the update (`updateAsked`, from the tap until the installer starts or
// fails), any other quit (the tray's, a window closing on Windows) is held: the update that is being
// waited for applies it, and a plain quit here would close the app with nothing applied.
export function quitDecision(o: {
  restarting: boolean;
  updateAsked?: boolean;
  busy: boolean;
  waited: boolean;
}): 'wait' | 'hold' | 'go' {
  if (o.restarting) return 'go';
  if (o.updateAsked) return 'hold';
  if (o.waited || !o.busy) return 'go';
  return 'wait';
}
