import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sameStart } from './session-bound.ts';

// Which session was given Otea's guide whole, by agent name: the process it runs under and when that
// process started, which is how Otea tells sessions apart. Kept in a file of the project's data
// folder: losing it, or a write lost to another at the same moment, only prints the guide once more.
export type ReadingSession = { pid: number; started: number };

type Told = ReadingSession & { at: string };

const fileOf = (dataDir: string) => join(dataDir, 'guide-told.json');

function read(dataDir: string): Record<string, Told> {
  try {
    const kept = JSON.parse(readFileSync(fileOf(dataDir), 'utf8')) as unknown;
    return kept !== null && typeof kept === 'object' ? (kept as Record<string, Told>) : {};
  } catch {
    return {};
  }
}

function write(dataDir: string, told: Record<string, Told>): void {
  const part = `${fileOf(dataDir)}.${process.pid}.part`;
  try {
    writeFileSync(part, JSON.stringify(told));
    renameSync(part, fileOf(dataDir));
  } catch {
    // Not kept: the next read of the guide is whole again.
  }
}

export function noteGuidePrinted(
  dataDir: string,
  agent: string,
  session: ReadingSession,
  at: string,
): void {
  write(dataDir, { ...read(dataDir), [agent]: { ...session, at } });
}

// When the guide was printed to this very session under this name; undefined when it was not.
export function guidePrintedAt(
  dataDir: string,
  agent: string,
  session: ReadingSession,
): string | undefined {
  const told = read(dataDir)[agent];
  if (told === undefined || told.pid !== session.pid) return undefined;
  return sameStart(told.started, session.started) ? told.at : undefined;
}

// A name that declares itself again may be a new session or a subagent in the same process: what was
// printed before is not taken as read by it.
export function forgetGuide(dataDir: string, agent: string): void {
  const told = read(dataDir);
  if (told[agent] === undefined) return;
  delete told[agent];
  write(dataDir, told);
}
