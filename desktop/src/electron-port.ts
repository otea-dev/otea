// electron-updater behind UpdaterPort (updates.ts). What it does with its files matters here: it
// keeps one download, empties it before it fetches another version, and installs on quit (Windows,
// AppImage) only while `autoInstallOnAppQuit` is on, through a handler that a download adds when it
// ends with the flag on. On a Mac a download with it on is handed to Squirrel, which then applies it
// at the next quit whatever comes after, so it stays off there: the Mac app hands the file over only
// when it is installed (main.ts).
import type { UpdaterPort } from './updates.ts';

// electron-updater's CancellationToken, which its downloads listen to.
export type Token = {
  cancel(): void;
  createPromise<T>(
    run: (done: (value: T) => void, failed: (error: Error) => void) => void,
  ): Promise<T>;
};

// The part of electron-updater's autoUpdater this needs.
export type AutoUpdater = {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string };
  } | null>;
  downloadUpdate(token: never): Promise<unknown>;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
};

// The steps of a delta download (NsisUpdater and MacUpdater; AppImageUpdater), which do not listen
// to the token: a stalled one would be «already in progress» until the app is closed.
export const DELTA = ['differentialDownloadInstaller', 'downloadDifferential'] as const;

export function electronPort(
  auto: AutoUpdater,
  platform: NodeJS.Platform,
  newToken: () => Token,
): UpdaterPort {
  const onQuit = platform !== 'darwin';
  auto.autoDownload = false;
  auto.autoInstallOnAppQuit = onQuit;
  let said: ((percent: number) => void) | undefined;
  // Registered before any download: electron-updater reports only when someone already listens.
  auto.on('download-progress', (progress) => said?.(progress.percent));
  // The token of the download under way, and whether one has added the quit handler.
  let current: Token | undefined;
  let handled = false;
  const steps = auto as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>;
  for (const name of DELTA) {
    const step = steps[name];
    if (typeof step !== 'function') continue;
    steps[name] = (...args: unknown[]) => {
      const run = () => step.apply(auto, args) as Promise<unknown>;
      if (!current) return run();
      return current.createPromise<unknown>((done, failed) => void run().then(done, failed));
    };
  }
  return {
    check: async () => {
      // updates.ts never looks twice at once: one still held is a request that never answered.
      (auto as unknown as { checkForUpdatesPromise?: unknown }).checkForUpdatesPromise = null;
      const result = await auto.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : undefined;
    },
    download: async (progress, signal) => {
      const token = newToken();
      const cancel = () => token.cancel();
      signal?.addEventListener('abort', cancel);
      current = token;
      said = progress;
      // Only a download that ends with it on adds the quit handler. Before there is one nothing can
      // be installed at a quit; once there is, off until updates.ts says the file is whole.
      auto.autoInstallOnAppQuit = onQuit && !handled;
      try {
        await auto.downloadUpdate(token as never);
        if (auto.autoInstallOnAppQuit) handled = true;
      } finally {
        said = undefined;
        current = undefined;
        signal?.removeEventListener('abort', cancel);
      }
    },
    installOnQuit: (allowed) => {
      auto.autoInstallOnAppQuit = allowed && onQuit;
    },
  };
}
