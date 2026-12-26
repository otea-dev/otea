// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { addMark } from './transition.ts';

// The count of notes left in the reader is drawn on the card it was opened from. Opened from
// «Review delivery», it lay over that button's words.

const origin = (html: string) => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
};
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the mark of what was left, on what the reader was opened from', () => {
  it('is not drawn over the words of a button', () => {
    const button = origin('<button type="button">Review delivery</button>');
    addMark(button, 1);
    expect(button.textContent).toBe('Review delivery');
    expect(button.querySelector('.rv-origin-mark')).toBeNull();
  });

  it('is drawn on a picture or a card', () => {
    for (const html of [
      '<button type="button"><img alt="" src="a.png"></button>',
      '<div class="ev-stage"><p>notes.md</p></div>',
      '<button type="button" data-ev-ids="3">notes.md</button>',
    ]) {
      const card = origin(html);
      addMark(card, 2);
      expect(card.querySelector('.rv-origin-mark b')?.textContent).toBe('2');
    }
  });
});
