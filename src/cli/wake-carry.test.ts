import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import {
  commitRead,
  listConversation,
  postPersonMessage,
  readAsAssistant,
} from '../app/conversation.ts';
import type { Project } from '../app/project.ts';
import { memoryContext, projectOf } from '../app/testing.ts';

// What a wake prints is never less than the message it woke for, and a message is marked read only when
// its words were written out: a failure on the way leaves it as it was, to be given again whole.
const failing = vi.hoisted(() => ({ on: false }));
vi.mock('../app/conversation.ts', async (original) => {
  const real = await original<typeof import('../app/conversation.ts')>();
  return {
    ...real,
    conversationText: (...args: Parameters<typeof real.conversationText>) => {
      if (failing.on) throw new Error('composing failed');
      return real.conversationText(...args);
    },
  };
});

const { carryWake } = await import('./wake-carry.ts');

describe('carryWake', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-wake-carry-'));
    project = projectOf(root, memoryContext());
    declareAssistant(project.db, 'sol');
    failing.on = false;
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const carry = (wake: Parameters<typeof carryWake>[2]) =>
    carryWake(
      project,
      {
        cwd: root,
        me: 'sol',
        performer: { actor: { kind: 'agent', name: 'sol' }, channel: 'cli' },
        view: (item) => item,
      },
      wake,
    );
  const delivery = (id: number) =>
    listConversation(project).messages.find((message) => message.id === id)?.delivery;
  const LONG = `A long question. ${'It goes on and on. '.repeat(20)}THE END`;

  it('marks nothing read itself: the words are written first, and then commitRead marks them', () => {
    const { message } = postPersonMessage(project, { text: LONG });

    const carried = carry({ kind: 'person_message', ref: String(message.id), text: 'wrote' });

    expect(carried.text).toContain('THE END');
    expect(delivery(message.id)).toBe('pending');
    expect(carried.commit).toBeDefined();
    commitRead(project, carried.commit as NonNullable<typeof carried.commit>);
    expect(delivery(message.id)).toBe('read');
  });

  it('a failure while it composes leaves the message unread, and the next look gives it whole', () => {
    const { message } = postPersonMessage(project, { text: LONG });
    failing.on = true;

    const failed = carry({ kind: 'person_message', ref: String(message.id), text: 'wrote' });

    expect(failed.commit).toBeUndefined();
    expect(delivery(message.id)).toBe('pending');
    failing.on = false;
    expect(
      carry({ kind: 'person_message', ref: String(message.id), text: 'wrote' }).text,
    ).toContain('THE END');
  });

  it('a wake for a message that another wait read meanwhile still gives it whole', () => {
    const { message } = postPersonMessage(project, { text: LONG });
    // The other wait: its look and its commit came between this wait's look and its reading.
    const other = readAsAssistant(project, { agent: 'sol', defer: true });
    commitRead(project, other.commit as NonNullable<typeof other.commit>);
    expect(delivery(message.id)).toBe('read');

    const carried = carry({
      kind: 'person_message',
      ref: String(message.id),
      text: `The person wrote to you (${message.id}): A long question.`,
    });

    expect(carried.text).toContain('THE END');
    expect(carried.text).toContain(`[${message.id}] person`);
  });
});
