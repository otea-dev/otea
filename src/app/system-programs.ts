import { existsSync } from 'node:fs';
import { join } from 'node:path';

// The system's own programs that tell what runs, by their own path and never through the caller's
// PATH: a process sets its own environment, so a fake `ps` or `powershell.exe` first on it (or in the
// folder the program runs from, where Windows looks first) would hand Otea a table of its making, a
// command «under the session», or on macOS a harness marked a zombie, which is then unbound.

// Windows PowerShell, from the system folder.
export function powershellProgram(): string {
  const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

// Where the system keeps `ps`: macOS and the BSDs in /bin, Linux (procps, busybox) in /bin or /usr/bin.
const PS_PROGRAMS = ['/bin/ps', '/usr/bin/ps'];

// The system's `ps`; undefined when there is none at the places the system keeps it (a container
// without procps): Otea then cannot read the processes, and says so.
export function psProgram(): string | undefined {
  return PS_PROGRAMS.find((path) => existsSync(path));
}
