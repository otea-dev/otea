// The tray's «Restart to update» is a restart nobody has read the window for: with agents'
// processes to cut, they are listed first. The desk's page lists them where it shows; on the
// project picker, or with the connection lost, a dialog of the system's says the same words.
import type { Copy } from './copy.ts';
import type { Coming } from './cut.ts';

export function cutMessage(copy: Copy, coming: Coming): { message: string; detail?: string } {
  if (coming.unknown) return { message: copy.cutUnknown };
  return {
    message: coming.ends ? copy.cutEnds : copy.cutStays,
    detail: coming.lines
      .map((line) => copy.cutLine(line.kind, line.who ?? copy.cutAgent, line.count))
      .join('\n'),
  };
}

// An agent the dialog did not show.
function unseen(now: Coming, shown: Coming): boolean {
  if (now.unknown) return !shown.unknown;
  return now.lines.some((line) => {
    const before = shown.lines.find((old) => old.kind === line.kind && old.who === line.who);
    return line.count > (before?.count ?? 0);
  });
}

// True: go on with the restart.
export async function trayRestart(o: {
  desk: boolean;
  before(): Promise<Coming>;
  show(): void;
  askPage(): Promise<boolean>;
  askDialog(coming: Coming): Promise<boolean>;
}): Promise<boolean> {
  let coming = await o.before();
  // None to cut, and known to be none: nothing to show first.
  if (coming.lines.length === 0 && !coming.unknown) return true;
  o.show();
  if (o.desk) return o.askPage();
  for (;;) {
    if (!(await o.askDialog(coming))) return false;
    // What a restart ends is what runs when it is pressed.
    const now = await o.before();
    if (!unseen(now, coming)) return true;
    coming = now;
  }
}
