// The desktop app's own faults, kept with the server's (src/app/fault-log.ts): what its main process
// threw, a promise nothing handled and a window's page process that died. It only listens: what the
// app does with each stays as it was.
import { keepFault } from '../../src/app/fault-log.ts';

type Listens = { on(event: string, listener: (...given: never[]) => void): unknown };

export type FaultPorts = {
  // Electron's app, and the process.
  app: Listens;
  process: Listens;
  home: string;
  version: string;
  // The app's folder: the bundle's frames are kept relative to it.
  root: string;
};

const GONE = [
  'abnormal-exit',
  'killed',
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
  'memory-eviction',
];

export function watchDesktopFaults({ app, process, home, version, root }: FaultPorts): void {
  const keep = (error: unknown) =>
    keepFault({ home, where: 'desktop', version, root, fault: { error } });
  process.on('uncaughtExceptionMonitor', (error: Error) => keep(error));
  // Electron's main process only warns of a rejection nothing handled, and a listener of the
  // rejection itself would silence that: the warning is listened to, which changes nothing. Its
  // first warning is the reason's stack; the second is Node's own explanation.
  process.on('warning', (warning: Error) => {
    if (warning.name !== 'UnhandledPromiseRejectionWarning') return;
    const stack = String(warning.message);
    if (stack.startsWith('Unhandled promise rejection.')) return;
    const [, name, message] = /^([A-Za-z]+): ([^\n]*)/.exec(stack) ?? [];
    keep({ name, message, stack });
  });
  app.on('render-process-gone', (_event: never, _contents: never, details: never) => {
    const { reason, exitCode } = details as { reason?: string; exitCode?: number };
    if (reason === 'clean-exit') return;
    const why = GONE.find((known) => known === reason) ?? 'unknown';
    const code = Number.isInteger(exitCode) ? `, exit code ${exitCode}` : '';
    keepFault({
      home,
      where: 'desktop',
      version,
      fault: { own: { name: 'RendererGoneError', message: `the page's process ${why}${code}` } },
    });
  });
}
