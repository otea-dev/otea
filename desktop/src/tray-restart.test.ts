import { describe, expect, it } from 'vitest';
import { shell as windowEn } from '../../ui/src/i18n/en/shell.ts';
import { shell as windowEs } from '../../ui/src/i18n/es/shell.ts';
import { COPY } from './copy.ts';
import type { Coming } from './cut.ts';
import { cutMessage, trayRestart } from './tray-restart.ts';

const coming = (lines: Coming['lines'], extra: Partial<Coming> = {}): Coming => ({
  ends: true,
  lines,
  ...extra,
});
const ONE = coming([{ kind: 'wait', who: 'worker-a', count: 1 }]);
const TWO = coming([
  { kind: 'wait', who: 'worker-a', count: 1 },
  { kind: 'mcp', who: 'worker-b', count: 1 },
]);

// One tray tap: `lists` is what the system answers each time it is asked, `taps` what the person
// presses on each dialog.
async function tap(o: { desk: boolean; lists: Coming[]; taps?: boolean[] }) {
  const shown: Coming[] = [];
  let page = 0;
  let raised = 0;
  let read = 0;
  const go = await trayRestart({
    desk: o.desk,
    before: async () => o.lists[Math.min(read++, o.lists.length - 1)] as Coming,
    show: () => {
      raised += 1;
    },
    askPage: async () => {
      page += 1;
      return true;
    },
    askDialog: async (list) => {
      shown.push(list);
      return o.taps?.[shown.length - 1] ?? false;
    },
  });
  return { go, shown, page, raised };
}

describe('the tray’s restart', () => {
  it('shows the list in a dialog when no desk page is showing', async () => {
    const no = await tap({ desk: false, lists: [ONE], taps: [false] });
    expect(no).toEqual({ go: false, shown: [ONE], page: 0, raised: 1 });
    expect((await tap({ desk: false, lists: [ONE], taps: [true] })).go).toBe(true);
  });

  it('asks the desk page where there is one', async () => {
    expect(await tap({ desk: true, lists: [ONE] })).toEqual({
      go: true,
      shown: [],
      page: 1,
      raised: 1,
    });
  });

  it('shows nothing when there is known to be nothing to cut', async () => {
    const none = await tap({ desk: false, lists: [coming([])] });
    expect(none).toEqual({ go: true, shown: [], page: 0, raised: 0 });
    const unknown = coming([], { unknown: true });
    expect((await tap({ desk: false, lists: [unknown] })).shown).toEqual([unknown]);
  });

  it('asks again over an agent that came while the dialog was up', async () => {
    const stays = await tap({ desk: false, lists: [ONE, TWO], taps: [true, false] });
    expect([stays.go, stays.shown]).toEqual([false, [ONE, TWO]]);
    // One that ended asks nothing again.
    const goes = await tap({ desk: false, lists: [TWO, ONE], taps: [true] });
    expect([goes.go, goes.shown]).toEqual([true, [TWO]]);
  });

  it('says in the dialog what the window says', () => {
    const lines: Coming['lines'] = [
      { kind: 'wait', who: 'worker-a', count: 2 },
      { kind: 'mcp', count: 1 },
    ];
    for (const [lang, window] of [
      ['en', windowEn],
      ['es', windowEs],
    ] as const) {
      const two = window['update.cut.wait'].other
        .replace('{who}', 'worker-a')
        .replace('{count}', '2');
      const one = window['update.cut.mcp'].one.replace('{who}', window['update.cut.agent']);
      expect(cutMessage(COPY[lang], coming(lines))).toEqual({
        message: window['update.cut.ends'],
        detail: `${two}\n${one}`,
      });
      expect(cutMessage(COPY[lang], coming(lines, { ends: false })).message).toBe(
        window['update.cut.stays'],
      );
      expect(cutMessage(COPY[lang], coming([], { unknown: true }))).toEqual({
        message: window['update.cut.unknown'],
      });
      expect(COPY[lang].restartUpdate).toBe(window['update.restart']);
    }
  });
});
