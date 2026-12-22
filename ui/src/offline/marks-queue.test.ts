// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { editMarks, flushMarks, holdMarks, marksKey, takeLost, verdictsIn } from './marks-queue.ts';

// A verdict the computer has not taken goes from wherever the app is, on the hand-in it was said on.

const key = marksKey('p1', 'CAM-3');
const say = () =>
  editMarks(key, (waiting) =>
    waiting.set(3, { seen: true, verdict: 'fix', round: 2, handoff: 'todo:2', held: true }),
  );

const posted: { url: string; body: unknown }[] = [];
const computer = (status: number, code?: string): typeof fetch =>
  (async (url: string, init?: RequestInit) => {
    posted.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(code ? { error: { code } } : {}), { status });
  }) as typeof fetch;

beforeEach(() => {
  localStorage.clear();
  posted.length = 0;
});

describe('verdicts waiting on the phone', () => {
  it('go with no review open, saying which hand-in they were said on', async () => {
    say();
    expect(verdictsIn('p1', 'CAM-3')).toBe(1);

    await flushMarks(computer(200));

    expect(posted).toEqual([
      {
        url: '/p/p1/api/items/CAM-3/review-marks',
        body: { evidence: 3, seen: true, verdict: 'fix', round: 2, handoff: 'todo:2' },
      },
    ]);
    expect(verdictsIn('p1', 'CAM-3')).toBe(0);
  });

  it('are kept while the computer does not answer', async () => {
    say();
    await flushMarks(computer(503));
    expect(verdictsIn('p1', 'CAM-3')).toBe(1);
    await flushMarks(computer(200));
    expect(verdictsIn('p1', 'CAM-3')).toBe(0);
  });

  it('are said as not saved, until the review is opened, when another delivery arrived', async () => {
    say();
    await flushMarks(computer(409, 'hand_in_moved'));

    // Never tried again, and not forgotten in silence.
    await flushMarks(computer(200));
    expect(posted).toHaveLength(1);
    expect(verdictsIn('p1', 'CAM-3')).toBe(1);
    expect(takeLost('p1', 'CAM-3')).toBe(1);
    expect(verdictsIn('p1', 'CAM-3')).toBe(0);
  });

  it('are left to the review that is open', async () => {
    say();
    const release = holdMarks(key);
    await flushMarks(computer(200));
    expect(posted).toEqual([]);
    release();
    await flushMarks(computer(200));
    expect(posted).toHaveLength(1);
  });
});
