// electron-port.ts puts the cancel token on electron-updater's delta steps by their names, which are
// not part of its public interface: an upgrade that renames one must fail here, not leave a stalled
// download that never ends. Only where the desktop package is installed (CI's desktop job runs it).
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { DELTA } from './electron-port.ts';
import { restartInstall } from './update-restart.ts';

const require = createRequire(new URL('../package.json', import.meta.url));
const installed = (() => {
  try {
    require.resolve('electron-updater');
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!installed)('the installed electron-updater', () => {
  it.each([
    ['NsisUpdater', 'differentialDownloadInstaller'],
    ['MacUpdater', 'differentialDownloadInstaller'],
    ['AppImageUpdater', 'downloadDifferential'],
  ] as const)('%s still downloads its delta through %s', (name, step) => {
    const Updater = require(`electron-updater/out/${name}`)[name];
    expect(DELTA).toContain(step);
    expect(typeof Updater.prototype[step]).toBe('function');
    // And its download still goes through it.
    expect(String(Updater.prototype.doDownloadUpdate)).toContain(`this.${step}(`);
  });

  // What the installer is started with, through the updater's own methods: the installer is shown
  // and reopens Otea after a restart, and is silent after a quit (build/installer.nsh reads these).
  describe('starting the Windows installer', () => {
    const started = (run: (updater: object) => void) => {
      const args: string[][] = [];
      const { BaseUpdater } = require('electron-updater/out/BaseUpdater');
      const { NsisUpdater } = require('electron-updater/out/NsisUpdater');
      const updater = {
        _logger: { info() {}, warn() {} },
        autoInstallOnAppQuit: true,
        autoRunAppAfterInstall: true,
        installerPath: 'setup.exe',
        app: { onQuit: (quit: (code: number) => void) => quit(0) },
        spawnLog: async (_: string, given: string[]) => {
          args.push(given);
          return true;
        },
        // BaseUpdater.install, less its bookkeeping. False: nothing here goes on to quit.
        install(isSilent: boolean, isForceRunAfter: boolean) {
          NsisUpdater.prototype.doInstall.call(this, { isSilent, isForceRunAfter });
          return false;
        },
      };
      run(Object.setPrototypeOf(updater, BaseUpdater.prototype));
      return args;
    };

    it('shows it and reopens Otea on a restart', () => {
      expect(
        started((updater) =>
          (updater as { quitAndInstall(...args: boolean[]): void }).quitAndInstall(
            ...restartInstall('win32'),
          ),
        ),
      ).toEqual([['--updated', '--force-run']]);
    });

    it('keeps it silent and closed on a quit', () => {
      expect(
        started((updater) => (updater as { addQuitHandler(): void }).addQuitHandler()),
      ).toEqual([['--updated', '/S']]);
    });
  });
});
