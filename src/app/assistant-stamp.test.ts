import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant, emitAssistantSignal, wakeStamp } from './assistant.ts';
import { postPersonMessage } from './conversation.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

// The assistant's wait spaces its heavy look to the pace of its poll under a stream of commits, except
// for what is new to it: this is that reading, which must differ for each thing that can wake it.
describe('wakeStamp', () => {
  let project: Project;

  beforeEach(() => {
    project = projectOf('/nowhere', memoryContext());
    declareAssistant(project.db, 'sol');
  });

  afterEach(() => project.db.close());

  it('is the same while nothing new reaches the assistant', () => {
    expect(wakeStamp(project.db)).toBe(wakeStamp(project.db));
  });

  it('changes for a message of the person’s, and for a signal', () => {
    const before = wakeStamp(project.db);

    postPersonMessage(project, { text: 'hello' });
    const afterMessage = wakeStamp(project.db);
    emitAssistantSignal(project.db, { kind: 'escalation', ref: 'CHA-1', text: 'stuck' });
    const afterSignal = wakeStamp(project.db);

    expect(afterMessage).not.toBe(before);
    expect(afterSignal).not.toBe(afterMessage);
  });
});
