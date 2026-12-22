// electron-port.ts puts the cancel token on electron-updater's delta steps by their names, which are
// not part of its public interface: an upgrade that renames one must fail here, not leave a stalled
// download that never ends. Only where the desktop package is installed (CI's desktop job runs it).
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { DELTA } from './electron-port.ts';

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
});
