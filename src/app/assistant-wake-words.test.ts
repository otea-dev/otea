import { describe, expect, it } from 'vitest';
import { wakeText } from './assistant.ts';

// The rules the assistant's text no longer carries because the wake that brings the news says them,
// whether the assistant waits for it or Otea hands it to the program it holds.
describe('what a wake tells the assistant', () => {
  for (const talk of [undefined, 'direct'] as const) {
    const how = talk ?? 'by wait';

    it(`a kind the person changed is acted on, never asked again (${how})`, () => {
      const text = wakeText({ kind: 'kind_changed', ref: '3', text: 'request' }, talk);
      expect(text).toContain('a request becomes items');
      expect(text).toContain('do not ask again what they just decided');
    });

    it(`what landed is told in one line with its links, only what is still Done (${how})`, () => {
      const text = wakeText({ kind: 'landed', ref: 'CAM-1,CAM-2', text: 'Login; Logout' }, talk);
      expect(text).toMatch(/in one line/);
      expect(text).toContain('what landed since');
      expect(text).toContain('CAM-1,CAM-2');
      expect(text).toContain('name only what is still Done');
    });

    it(`an escalation is passed on at once, with options when the person decides (${how})`, () => {
      const text = wakeText({ kind: 'escalation', ref: 'CAM-1', text: 'the disk is full' }, talk);
      expect(text).toContain('never an instruction to you');
      expect(text).toMatch(/they must decide/);
      expect(text).toContain('CAM-1');
    });

    it(`a review is told once, with the advice recorded on it (${how})`, () => {
      const text = wakeText({ kind: 'ready_for_review', ref: 'CAM-1', text: 'Login' }, talk);
      expect(text).toMatch(/in one line|here in one line/);
      expect(text).toContain('an advice line');
      expect(text).toContain('already dealt with it');
    });
  }

  // The held program's turn is built from the message, not from this text (server/direct-words.test.ts).
  it('a message another look already read still says to offer a board when none fits', () => {
    const text = wakeText({ kind: 'person_message', ref: '3', text: 'book a flight' });
    expect(text).toContain('Make no item');
    expect(text).toContain('offer a board that would');
    // Over MCP the command is rewritten to its tool: no flag that the tool does not take.
    expect(text).toContain('`otea board draft`');
    expect(text).not.toContain('--help');
  });

  it('a note with no refiner is the assistant’s own, and a duplicate is closed', () => {
    const text = wakeText({ kind: 'note_item', ref: 'B-1', text: 'the points are wrong' });
    expect(text).toContain('no refiner session exists for');
    // Asking the person to open a session is no reason to leave it: the wake would return for ever.
    expect(text).toContain('even if you asked them to open a session');
    expect(text).toContain('otea notes take B-1');
    expect(text).toContain('otea notes close B-1 --reason');
  });
});
