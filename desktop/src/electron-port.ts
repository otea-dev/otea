// electron-updater behind UpdaterPort (updates.ts). What it does with its files matters here: it
// keeps one download, empties it before it fetches another version, and installs on quit (Windows,
// AppImage) only while `autoInstallOnAppQuit` is on. On a Mac a download with it on is handed to
// Squirrel, which then applies it at the next quit whatever comes after, so it stays off there: the
// Mac app hands the file over only when it is installed (main.ts).
import type { UpdaterPort } from './updates.ts';

// The part of electron-updater's autoUpdater this needs.
export type AutoUpdater = {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean;
    updateInfo: { version: string };
  } | null>;
  downloadUpdate(): Promise<unknown>;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
};

export function electronPort(auto: AutoUpdater, platform: NodeJS.Platform): UpdaterPort {
  const onQuit = platform !== 'darwin';
  auto.autoDownload = false;
  auto.autoInstallOnAppQuit = onQuit;
  let said: ((percent: number) => void) | undefined;
  // Registered before any download: electron-updater reports only when someone already listens.
  auto.on('download-progress', (progress) => said?.(progress.percent));
  return {
    check: async () => {
      const result = await auto.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : undefined;
    },
    download: async (progress) => {
      said = progress;
      try {
        await auto.downloadUpdate();
      } finally {
        said = undefined;
      }
    },
    installOnQuit: (allowed) => {
      auto.autoInstallOnAppQuit = allowed && onQuit;
    },
  };
}
