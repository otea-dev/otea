// The `otea wait` and `otea mcp` of agents that run from the desktop app's own files
// (desktop/src/cut.ts): which a restart into the update cuts, said before it, and which it ended
// are not running again, said after. Only what main read from the system is said: before a restart a
// list that did not arrive is said to be unknown, never taken for none; after it, it says nothing.
import { useEffect, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { desktopUpdate } from './view.ts';

export type CutLine = { kind: 'wait' | 'mcp'; who?: string; count: number };
export type Cut = { ends: boolean; lines: CutLine[]; unknown?: true };

const NOTHING: Cut = { ends: false, lines: [] };
const UNKNOWN: Cut = { ...NOTHING, unknown: true };
// The longest the page waits for the list: shorter than main waits for the page's answer to
// «restart now?».
const WAIT_MS = 4_000;

function readLines(raw: unknown): CutLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).flatMap((line: Partial<CutLine> | null) => {
    if (!line || (line.kind !== 'wait' && line.kind !== 'mcp')) return [];
    const { kind, who, count } = line;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return [];
    return [{ kind, count, ...(typeof who === 'string' && who ? { who: who.slice(0, 60) } : {}) }];
  });
}

const soon = <T,>(asked: Promise<unknown>, read: (raw: unknown) => T, or: T): Promise<T> =>
  new Promise((done) => {
    const timer = setTimeout(() => done(or), WAIT_MS);
    void asked.then(
      (raw) => {
        clearTimeout(timer);
        done(read(raw));
      },
      () => {
        clearTimeout(timer);
        done(or);
      },
    );
  });

// What a restart now would cut; undefined with no app to ask.
export function askCut(): Promise<Cut> | undefined {
  const asked = desktopUpdate()?.cut?.();
  return (
    asked &&
    soon(
      asked,
      (raw) => {
        const cut = raw as Partial<Cut> | null;
        const read: Cut = { ends: cut?.ends === true, lines: readLines(cut?.lines) };
        return cut?.unknown === true ? { ...read, unknown: true } : read;
      },
      UNKNOWN,
    )
  );
}

const key = (line: CutLine) => `${line.kind} ${line.who ?? ''}`;
// What the person had on the screen when they pressed «Restart and update».
const seen = new Set<string>();
const UNSEEN = '?';
export const sawCut = ({ lines, unknown }: Cut): void => {
  for (const line of lines) seen.add(key(line));
  if (unknown) seen.add(UNSEEN);
};
export const unseenCut = ({ lines, unknown }: Cut): boolean =>
  (unknown === true && !seen.has(UNSEEN)) || lines.some((line) => !seen.has(key(line)));
// Something to put on the screen before a restart.
export const hasCut = ({ lines, unknown }: Cut): boolean => unknown === true || lines.length > 0;

// The list for the window about the new version: asked when `ask` turns true. `read` is the same
// question, for a press that comes before the answer.
export function useCut(ask: boolean): { cut: Cut | undefined; read: () => Promise<Cut> } {
  const [state, setState] = useState<{ cut?: Cut; asked?: Promise<Cut> }>({});
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const asked = askCut() ?? Promise.resolve(NOTHING);
    setState({ asked });
    void asked.then((cut) => live && setState({ asked, cut }));
    return () => {
      live = false;
    };
  }, [ask]);
  return { cut: state.cut, read: () => state.asked ?? Promise.resolve(NOTHING) };
}

// Those the update ended that are not running again: asked for the window that says Otea was
// updated.
export function useStopped(ask: boolean): CutLine[] {
  const [lines, setLines] = useState<CutLine[]>([]);
  useEffect(() => {
    const asked = ask ? desktopUpdate()?.stopped?.() : undefined;
    if (!asked) return;
    let live = true;
    void soon(asked, readLines, []).then((read) => live && setLines(read));
    return () => {
      live = false;
    };
  }, [ask]);
  return ask ? lines : [];
}

export function CutList({ title, lines }: { title: string; lines: readonly CutLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="wn-cut" role="status">
      <p className="wn-warn">{title}</p>
      <ul>
        {lines.map((line) => (
          <li key={key(line)}>
            {t(`update.cut.${line.kind}`, {
              who: line.who ?? t('update.cut.agent'),
              count: line.count,
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
