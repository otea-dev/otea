import { describe, expect, it } from 'vitest';
import {
  type Candidate,
  judge,
  keptFor,
  needOf,
  reasonText,
  STARVED_MS,
  type Verdict,
} from './turns-judge.ts';

// The rules of who goes next, with the computer and its load passed in: none needs a computer under
// load to be told.
const computer = { cores: 16, ramGb: 32 };
const quiet = { cpuBusy: 0, ramFreeGb: 32 };

const ask = (id: number, over: Partial<Candidate> = {}): Candidate => ({
  id,
  cpu: 1,
  ram: 1,
  gpu: false,
  waitedMs: 0,
  ...over,
});

const admitted = (verdicts: Map<number, Verdict>) =>
  [...verdicts].filter(([, verdict]) => verdict.admitted).map(([id]) => id);

const why = (verdicts: Map<number, Verdict>, id: number) => {
  const verdict = verdicts.get(id);
  return verdict === undefined || verdict.admitted ? undefined : verdict.reason.why;
};

const judged = (
  waiting: Candidate[],
  over: Partial<Parameters<typeof judge>[0]> = {},
): Map<number, Verdict> =>
  judge({ computer, mode: 'all', running: [], waiting, load: quiet, ...over });

describe('what each mode keeps for the person', () => {
  it('keeps a quarter while the person uses the computer, and one core and 2 GB otherwise', () => {
    expect(keptFor(computer, 'present')).toEqual({ cpu: 4, ram: 8 });
    expect(keptFor(computer, 'all')).toEqual({ cpu: 1, ram: 2 });
  });

  it('never keeps less in the person\u2019s mode than in the other, on a small computer', () => {
    expect(keptFor({ cores: 2, ramGb: 4 }, 'present')).toEqual({ cpu: 1, ram: 1 });
    expect(keptFor({ cores: 2, ramGb: 4 }, 'all')).toEqual({ cpu: 1, ram: 1 });
  });
});

describe('what a request asks for', () => {
  const asks = (...given: Parameters<typeof needOf>) => {
    const { least: _least, ...need } = needOf(...given);
    return need;
  };

  it('is medium with no estimate, small one core, large half the computer', () => {
    expect(asks(computer, {})).toEqual({ cpu: 4, ram: 4, gpu: false });
    expect(asks(computer, { size: 'small', gpu: true })).toEqual({ cpu: 1, ram: 1, gpu: true });
    expect(asks(computer, { size: 'large' })).toEqual({ cpu: 8, ram: 16, gpu: false });
  });

  it('takes the numbers given over the size\u2019s', () => {
    expect(asks(computer, { size: 'small', cpu: 6 })).toEqual({ cpu: 6, ram: 1, gpu: false });
  });

  it('lets a size be cut down to small, and a number given not at all', () => {
    expect(needOf(computer, { size: 'large' }).least).toEqual({ cpu: 1, ram: 1 });
    expect(needOf(computer, { size: 'large', cpu: 6 }).least).toEqual({ cpu: 6, ram: 1 });
  });

  it('takes at most a quarter of the computer with no size asked for', () => {
    expect(asks({ cores: 8, ramGb: 16 }, {})).toEqual({ cpu: 2, ram: 4, gpu: false });
    expect(asks({ cores: 4, ramGb: 8 }, {})).toEqual({ cpu: 1, ram: 2, gpu: false });
    expect(asks({ cores: 2, ramGb: 4 }, {})).toEqual({ cpu: 1, ram: 1, gpu: false });
    // The number not given is still a quarter at most.
    expect(asks({ cores: 8, ramGb: 16 }, { cpu: 6 })).toEqual({ cpu: 6, ram: 4, gpu: false });
  });

  it('fits a size that was asked for to what the person\u2019s mode leaves', () => {
    expect(asks({ cores: 4, ramGb: 8 }, { size: 'medium' })).toEqual({
      cpu: 3,
      ram: 4,
      gpu: false,
    });
  });
});

describe('who goes next', () => {
  it('gives the card to one at a time, the first that asked', () => {
    const verdicts = judged([ask(1, { gpu: true }), ask(2, { gpu: true })]);
    expect(admitted(verdicts)).toEqual([1]);
    expect(why(verdicts, 2)).toBe('card');
    const held = judged([ask(3, { gpu: true })], { running: [{ cpu: 1, ram: 1, gpu: true }] });
    expect(why(held, 3)).toBe('card');
  });

  it('admits what fits what is not reserved, and lets a smaller one pass a big one', () => {
    const verdicts = judged([ask(2, { cpu: 8 }), ask(3, { cpu: 2 })], {
      running: [{ cpu: 10, ram: 4, gpu: false }],
    });
    expect(why(verdicts, 2)).toBe('cpu');
    expect(admitted(verdicts)).toEqual([3]);
  });

  it('needs the memory to be really free too, keeping the 2 GB headroom', () => {
    const verdicts = judged([ask(1, { ram: 4 })], { load: { cpuBusy: 0, ramFreeGb: 5 } });
    expect(why(verdicts, 1)).toBe('ram_others');
    expect(admitted(judged([ask(1, { ram: 3 })], { load: { ramFreeGb: 5 } }))).toEqual([1]);
  });

  it('counts what a running turn reserved as still to come while nothing measures it', () => {
    const running = [{ cpu: 8, ram: 8, gpu: false }];
    const memory = judged([ask(1, { ram: 8 })], { running, load: { ramFreeGb: 12 } });
    expect(why(memory, 1)).toBe('ram');
    const cores = judged([ask(2, { cpu: 6 })], { running, load: { cpuBusy: 4 } });
    expect(why(cores, 2)).toBe('cpu');
  });

  it('keeps no cores or memory for one that waits for another turn\u2019s card', () => {
    const running = [{ cpu: 1, ram: 1, gpu: true }];
    const big = ask(1, { cpu: 14, gpu: true, waitedMs: STARVED_MS });
    const verdicts = judged([big, ask(2)], { running });
    expect(why(verdicts, 1)).toBe('card');
    expect(admitted(verdicts)).toEqual([2]);
  });

  it('needs the cores to be really free too', () => {
    const verdicts = judged([ask(1, { cpu: 4 })], { load: { cpuBusy: 13, ramFreeGb: 32 } });
    expect(why(verdicts, 1)).toBe('cpu_others');
  });

  it('counts a reading it could not take as no limit of its own', () => {
    expect(admitted(judged([ask(1, { cpu: 4, ram: 4 })], { load: {} }))).toEqual([1]);
  });

  it('counts a running turn once: what it reserved or what it uses, the larger', () => {
    // 8 reserved and 8 used by that very turn: 8 cores are left, not 0.
    const running = [{ cpu: 8, ram: 8, gpu: false, used: { cpu: 8, ram: 8 } }];
    const load = { cpuBusy: 8, ramFreeGb: 24 };
    expect(admitted(judged([ask(1, { cpu: 7, ram: 8 })], { running, load }))).toEqual([1]);
    // It uses more than it asked for: what it uses counts.
    const over = [{ cpu: 2, ram: 2, gpu: false, used: { cpu: 10, ram: 2 } }];
    const verdicts = judged([ask(2, { cpu: 8 })], {
      running: over,
      load: { cpuBusy: 10, ramFreeGb: 30 },
    });
    expect(why(verdicts, 2)).toBe('cpu');
    // It has not used what it asked for yet: it is kept for it.
    const early = [{ cpu: 2, ram: 20, gpu: false, used: { cpu: 0, ram: 1 } }];
    const later = judged([ask(3, { ram: 12 })], { running: early, load: { ramFreeGb: 31 } });
    expect(why(later, 3)).toBe('ram');
  });

  // With nothing measuring the turns, one that has run a while is using what it uses: it is in the
  // load already, and counting all it reserved as still to come would count it twice for ever.
  it('counts what an unmeasured turn reserved as still to come only while it starts', () => {
    const ran = (ageMs: number) => [{ cpu: 4, ram: 4, gpu: false, ageMs }];
    const computer = { cores: 8, ramGb: 16 };
    const load = { cpuBusy: 4, ramFreeGb: 10 };
    const asking = [ask(2, { cpu: 2, ram: 6 })];
    const young = judged(asking, { computer, running: ran(1000), load });
    expect(why(young, 2)).toBe('cpu');
    const settled = judged(asking, { computer, running: ran(5 * 60_000), load });
    expect(admitted(settled)).toEqual([2]);
    // What it reserved stays its own however little it uses.
    const idle = judged([ask(3, { cpu: 5 })], { computer, running: ran(5 * 60_000), load: {} });
    expect(why(idle, 3)).toBe('cpu');
  });

  it('counts what the person uses inside what is kept for them', () => {
    const running = [{ cpu: 4, ram: 4, gpu: false, used: { cpu: 4, ram: 4 } }];
    // The person uses 2 of their 4 cores: 8 of 12 are free.
    const little = { cpuBusy: 6, ramFreeGb: 26 };
    expect(
      admitted(judged([ask(1, { cpu: 8 })], { mode: 'present', running, load: little })),
    ).toEqual([1]);
    // They use 6: that is what is kept, and 6 are free.
    const more = { cpuBusy: 10, ramFreeGb: 26 };
    const verdicts = judged([ask(1, { cpu: 8 })], { mode: 'present', running, load: more });
    expect(why(verdicts, 1)).toBe('cpu');
  });

  // Every surface says these numbers: two rows that told a different amount left of one resource at
  // one moment would leave the person not knowing which is true.
  it('says one amount left for each resource to every one that waits for it', () => {
    // Of 16 cores and 32 GB the turns left 6 and 26; really free are 5.4 and 18.
    const running = [{ cpu: 9, ram: 4, gpu: false, used: { cpu: 9, ram: 4 } }];
    const load = { cpuBusy: 10.6, ramFreeGb: 20 };
    const verdicts = judged(
      [
        ask(1, { cpu: 8 }),
        ask(2, { cpu: 3 }),
        ask(3, { cpu: 6 }),
        ask(4, { ram: 20 }),
        ask(5, { ram: 30 }),
        ask(6, { cpu: 12 }),
        ask(7, { cpu: 4 }),
      ],
      { running, load },
    );
    const said = (id: number) => {
      const verdict = verdicts.get(id);
      return verdict?.admitted === false ? verdict.reason : undefined;
    };
    expect(admitted(verdicts)).toEqual([2]);
    for (const id of [1, 3, 6]) expect(said(id)).toMatchObject({ why: 'cpu', has: 5 });
    for (const id of [4, 5]) expect(said(id)).toMatchObject({ why: 'ram', has: 18 });
    // It fits what is left, not what one that asked before is about to take.
    expect(said(7)).toEqual({ why: 'behind' });
    // The same number decides: what is said to be left is let in.
    expect(admitted(judged([ask(8, { cpu: 5, ram: 18 })], { running, load }))).toEqual([8]);
  });

  it('keeps the person\u2019s quarter in their mode, and says it waits for the mode', () => {
    const verdicts = judged([ask(1, { cpu: 14 })], { mode: 'present' });
    expect(why(verdicts, 1)).toBe('mode');
    expect(admitted(judged([ask(1, { cpu: 14 })]))).toEqual([1]);
  });

  it('starts keeping room for one that waited 10 minutes, and only then', () => {
    const running = [{ cpu: 10, ram: 4, gpu: false }];
    const big = ask(1, { cpu: 8, waitedMs: STARVED_MS - 1 });
    const small = ask(2, { cpu: 2 });
    expect(admitted(judged([big, small], { running }))).toEqual([2]);
    const verdicts = judged([{ ...big, waitedMs: STARVED_MS }, small], { running });
    expect(admitted(verdicts)).toEqual([]);
    expect(why(verdicts, 2)).toBe('kept');
  });

  it('puts the one that waited long first, whoever asked before', () => {
    const verdicts = judged([ask(1, { gpu: true }), ask(2, { gpu: true, waitedMs: STARVED_MS })]);
    expect(admitted(verdicts)).toEqual([2]);
  });

  it('keeps no room for one the mode never lets in, so it does not stop the rest', () => {
    const big = ask(1, { cpu: 14, waitedMs: STARVED_MS });
    const running = [{ cpu: 2, ram: 2, gpu: false }];
    expect(admitted(judged([big, ask(2)], { mode: 'present', running }))).toEqual([2]);
  });

  it('keeps no room while no turn runs: what holds it back then is not Otea\u2019s to free', () => {
    const big = ask(1, { ram: 16, waitedMs: STARVED_MS });
    const verdicts = judged([big, ask(2)], { load: { ramFreeGb: 10 } });
    expect(admitted(verdicts)).toEqual([2]);
  });

  it('does not wait for one that stopped looking', () => {
    const gone = ask(1, { gpu: true, silent: true });
    expect(admitted(judged([gone, ask(2, { gpu: true })]))).toEqual([2]);
  });
});

describe('a size of ours, when the computer has less', () => {
  // 16 cores and 32 GB: a large one asks for 8 and 16; 2 GB of what is free stay free.
  const large = (id: number, over: Partial<Candidate> = {}): Candidate => ({
    id,
    ...needOf(computer, { size: 'large' }),
    waitedMs: 0,
    ...over,
  });
  const given = (verdicts: Map<number, Verdict>, id: number) => {
    const verdict = verdicts.get(id);
    return verdict?.admitted ? verdict.given : undefined;
  };
  const reason = (verdicts: Map<number, Verdict>, id: number) => {
    const verdict = verdicts.get(id);
    return verdict?.admitted === false ? verdict.reason : undefined;
  };

  it('takes what is really there when no turn runs', () => {
    const memory = judged([large(1)], { load: { cpuBusy: 0, ramFreeGb: 13 } });
    expect(given(memory, 1)).toEqual({ cpu: 8, ram: 11 });
    const cores = judged([large(1)], { load: { cpuBusy: 12.5, ramFreeGb: 32 } });
    expect(given(cores, 1)).toEqual({ cpu: 3, ram: 16 });
  });

  it('never takes less than small: it waits for the other programs, and says so', () => {
    const verdicts = judged([large(1)], { load: { ramFreeGb: 2.5 } });
    expect(reason(verdicts, 1)).toEqual({ why: 'ram_others', needs: 1, has: 0.5 });
  });

  it('gives numbers asked for exactly as asked, or waits for the other programs', () => {
    const exact = large(1, needOf(computer, { ram: 16, cpu: 2 }));
    const verdicts = judged([exact], { load: { ramFreeGb: 13 } });
    expect(reason(verdicts, 1)).toEqual({ why: 'ram_others', needs: 16, has: 11 });
    const cores = judged([large(1, needOf(computer, { cpu: 4 }))], { load: { cpuBusy: 14 } });
    expect(reason(cores, 1)).toEqual({ why: 'cpu_others', needs: 4, has: 2 });
  });

  it('shrinks only the first of several, and the others wait behind it and then for it', () => {
    const load = { ramFreeGb: 13 };
    const some = (id: number) => large(id, { cpu: 4 });
    const verdicts = judged([some(1), some(2), some(3)], { load });
    expect(admitted(verdicts)).toEqual([1]);
    for (const id of [2, 3]) expect(reason(verdicts, id)).toEqual({ why: 'behind' });
    // Once it runs with what it was given, there is nothing left for the next.
    const running = [{ cpu: 4, ram: 11, gpu: false, ageMs: 0 }];
    const next = judged([some(2)], { running, load });
    expect(reason(next, 2)).toEqual({ why: 'ram', needs: 16, has: 0 });
  });

  it('says it waits behind one that is about to take the room, when no room is being kept', () => {
    const verdicts = judged([ask(1, { cpu: 14 }), large(2)]);
    expect(admitted(verdicts)).toEqual([1]);
    expect(reason(verdicts, 2)).toEqual({ why: 'behind' });
  });

  it('waits whole while a turn runs: the turn gives its room back', () => {
    const running = [{ cpu: 1, ram: 1, gpu: false, used: { cpu: 1, ram: 1 } }];
    const verdicts = judged([large(1)], { running, load: { ramFreeGb: 13 } });
    expect(reason(verdicts, 1)).toEqual({ why: 'ram', needs: 16, has: 11 });
  });
});

describe('the reason a waiting command is given', () => {
  it('tells going after one that asked first from room kept for one that waited long', () => {
    expect(why(judged([ask(1, { cpu: 15 }), ask(2)]), 2)).toBe('behind');
    const running = [{ cpu: 1, ram: 1, gpu: false }];
    const long = judged([ask(1, { cpu: 15, waitedMs: STARVED_MS }), ask(2)], { running });
    expect(why(long, 2)).toBe('kept');
    expect(reasonText({ why: 'behind' })).toBe('it goes after a task that asked before');
    expect(reasonText({ why: 'kept' })).toContain('waited longer');
  });

  it('says when only other programs can free what it needs', () => {
    expect(reasonText({ why: 'ram_others', needs: 16, has: 11 })).toContain(
      'other programs to free memory',
    );
    expect(reasonText({ why: 'cpu_others', needs: 4, has: 2 })).toContain(
      'other programs to free the processor',
    );
  });

  it('says one core as one', () => {
    expect(reasonText({ why: 'cpu', needs: 1, has: 0 })).toContain('needs 1 core and');
    expect(reasonText({ why: 'cpu', needs: 4, has: 1 })).toContain('needs 4 cores and');
  });
});
