// The `otea wait` and `otea mcp` of agents that run from the desktop app's own files
// (desktop/src/cut.ts): which a restart into the update cuts, said before it, and which it ended
// are not running again, said after. Only what main read from the system is said: before a restart a
// list that did not arrive is said to be unknown, never taken for none; after it, it says nothing.
import { useCallback, useEffect, useRef, useState } from 'react';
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
// What the person had on the screen when they pressed «Restart and update»: how many of each.
const seen = new Map<string, number>();
const UNSEEN = '?';
export const sawCut = ({ lines, unknown }: Cut): void => {
  for (const line of lines) seen.set(key(line), Math.max(line.count, seen.get(key(line)) ?? 0));
  if (unknown) seen.set(UNSEEN, 1);
};
export const unseenCut = ({ lines, unknown }: Cut): boolean =>
  (unknown === true && !seen.has(UNSEEN)) ||
  lines.some((line) => line.count > (seen.get(key(line)) ?? 0));
// Something to put on the screen before a restart.
export const hasCut = ({ lines, unknown }: Cut): boolean => unknown === true || lines.length > 0;

// The list for the window about the new version: asked when `ask` turns true and when `again`
// changes. `read` asks once more and puts the answer on the screen: what a restart ends is what
// runs when it is pressed.
export function useCut(
  ask: boolean,
  again?: unknown,
): { cut: Cut | undefined; read: () => Promise<Cut> } {
  const [cut, setCut] = useState<Cut>();
  const read = useCallback(async () => {
    const now = await (askCut() ?? Promise.resolve(NOTHING));
    setCut(now);
    return now;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` only asks once more
  useEffect(() => {
    if (ask) void read();
  }, [ask, again, read]);
  return { cut, read };
}

// A press that reads the list first takes seconds, and what was pressed may be gone by the answer:
// `looking` stands meanwhile, and `look` answers nothing for a place that was left or a page out of
// sight.
export function useLook() {
  const [looking, setLooking] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const look = useCallback(async <T,>(ask: () => T | Promise<T>) => {
    setLooking(true);
    const read = await ask();
    setLooking(false);
    return here.current && document.visibilityState !== 'hidden' ? { read } : undefined;
  }, []);
  return { looking, look };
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
