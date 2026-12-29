import { describe, expect, it } from 'vitest';
import { captionsOf } from './captions.ts';

// One column of boxes, as a phone stands a short way.
const column = { x: 0, y: 0, w: 216, h: 400 };

describe('the words round a drawing with a story, on a phone', () => {
  it('stay within its width, so framing what a step names never cuts them', () => {
    const { title, why } = captionsOf(
      { title: 'Cómo llega una nota', why: 'Es un camino de una sola ida.', told: true },
      column,
      true,
    );
    for (const words of [title, why]) {
      expect(words?.x).toBeGreaterThanOrEqual(column.x);
      expect((words?.x ?? 0) + (words?.w ?? 0)).toBeLessThanOrEqual(column.x + column.w);
    }
  });

  it('are as wide as ever with no story', () => {
    expect(captionsOf({ title: 'Cómo llega una nota' }, column, true).title?.w).toBe(300);
  });
});
