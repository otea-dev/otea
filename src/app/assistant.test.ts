import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LISTEN_WINDOW_MS } from '../core/agent-status.ts';
import { UNHEARD_GRACE_MS } from '../core/notify/signals.ts';
import { saveRole, selectStretches } from '../store/assistant.ts';
import { insertMessage } from '../store/conversation.ts';
import {
  ASSISTANT_HELD_MS,
  ackAssistantReturns,
  addAssistantSource,
  assistantName,
  assistantNameFor,
  assistantStatus,
  assistantWake,
  declareAssistant,
  emitAssistantSignal,
  freeAssistant,
  requireAssistant,
  startAssistantWait,
} from './assistant.ts';
import { BETWEEN_ITEMS_MS } from './board-workers.ts';
import { addCollection } from './collections.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import {
  endProcess,
  endWaiter,
  endWaiting,
  forgetGoneHarness,
  listAgents,
  noteHarness,
  renewLeases,
  seeAgent,
  waitBeat,
} from './presence.ts';
import { memoryContext } from './testing.ts';
import { unheardOf } from './unheard.ts';

const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const stamp = (ms: number) => () => new Date(ms).toISOString();
const iso = (ms: number) => new Date(ms).toISOString();

const running = () => true;
const gone = () => false;

describe('the assistant', () => {
  let ctx: Context;

  beforeEach(() => {
    ctx = memoryContext();
    addCollection(ctx, { name: 'tasks' });
  });

  afterEach(() => ctx.db.close());

  // An agent in otea wait: heard, and noted waiting, through a process of its own.
  const wait = (agent: string, ms: number, waiter = 101) =>
    waitBeat(ctx.db, { agent, channel: 'cli', waiter }, stamp(ms)).run();

  const newTask = (ms: number) =>
    createItem(
      ctx,
      {
        collection: 'tasks',
        title: 'Write the docs',
        fields: { description: 'Now' },
        actor: { kind: 'agent', name: 'claude' },
      },
      stamp(ms),
    ).id;

  describe('one per project', () => {
    it('refuses a second assistant while the first is connected', () => {
      wait('sol', T0);
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      wait('luna', T0, 202);

      expect(() => declareAssistant(ctx.db, 'luna', stamp(T0), running)).toThrow(
        expect.objectContaining({ code: 'assistant_taken' }),
      );
      expect(assistantName(ctx.db)).toBe('sol');
    });

    it('lets a new session take over from an assistant whose session ended', () => {
      wait('sol', T0);
      declareAssistant(ctx.db, 'sol', stamp(T0), running);

      const later = T0 + LISTEN_WINDOW_MS + 60_000;
      const declared = declareAssistant(ctx.db, 'luna', stamp(later), gone);

      expect(declared).toEqual({ agent: 'luna', role: 'assistant', replaced: 'sol' });
      expect(assistantName(ctx.db)).toBe('luna');
      const roles = listAgents(ctx.db, stamp(later), gone).map(({ name, role }) => [name, role]);
      expect(roles).toContainEqual(['sol', null]);
    });

    // A command-line assistant has no process once its wait returned: it works for minutes before it
    // waits again, and is neither offline nor replaceable for that.
    describe('right after its wait returned', () => {
      beforeEach(() => {
        wait('sol', T0);
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        endWaiting(ctx.db, 'sol', iso(T0));
        endWaiter(ctx.db, 'sol', 101);
        endProcess(ctx.db, 101);
      });

      it('holds the role past the listening window', () => {
        const later = T0 + LISTEN_WINDOW_MS + 60_000;
        wait('luna', later, 202);

        expect(() => declareAssistant(ctx.db, 'luna', stamp(later), gone)).toThrow(
          expect.objectContaining({ code: 'assistant_taken' }),
        );
        expect(assistantName(ctx.db)).toBe('sol');
      });

      it('reads as connected, not offline, past the listening window', () => {
        const later = T0 + LISTEN_WINDOW_MS + 60_000;

        expect(assistantStatus(ctx.db, stamp(later), gone)).toMatchObject({
          name: 'sol',
          state: 'connected',
          since: null,
        });
      });

      it('is replaced, and reads offline, once it has not been heard for the held window', () => {
        const later = T0 + ASSISTANT_HELD_MS + 1000;

        expect(assistantStatus(ctx.db, stamp(later), gone)).toMatchObject({
          state: 'offline',
          since: iso(T0),
        });
        expect(declareAssistant(ctx.db, 'luna', stamp(later), gone).replaced).toBe('sol');
      });

      // D-c5b92d (rc14, u2): «disconnected since 15:19» under an answer of the assistant's dated
      // 15:20: a sighting is written at most every 30 s, so what it said can be newer than it. It
      // was heard when it spoke.
      it('is offline since the last thing it said, when that is newer than its last sighting', () => {
        const said = T0 + 20_000;
        insertMessage(ctx.db, { author: 'assistant', name: 'sol', text: 'Hecho.', at: iso(said) });

        expect(assistantStatus(ctx.db, stamp(T0 + ASSISTANT_HELD_MS + 1000), gone)).toMatchObject({
          state: 'offline',
          since: iso(said),
        });
      });

      // G1: harnessOf may pick an intermediary that lives one command (bwrap, docker exec, ssh):
      // trusting it at once would read the assistant offline between two waits.
      describe('with a process seen by one wait only', () => {
        const only = (pid: number) => (other: number) => other === pid;

        it('is no proof that its session ended: it may be an intermediary that ended with its command', () => {
          noteHarness(ctx.db, 'sol', 4242, stamp(T0));

          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)?.state).toBe('connected');
        });

        it('is the session once the next wait found the same process above it', () => {
          noteHarness(ctx.db, 'sol', 4242, stamp(T0));
          noteHarness(ctx.db, 'sol', 4242, stamp(T0 + 1000));

          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)?.state).toBe('offline');
          expect(assistantStatus(ctx.db, stamp(T0 + 3000), only(4242))?.state).toBe('connected');
        });

        it('is the session at once when it is a harness known by name, so a killed session reads offline fast', () => {
          noteHarness(ctx.db, 'sol', 4242, stamp(T0), true);

          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)?.state).toBe('offline');
        });

        it('stays unproven while every wait finds another process', () => {
          noteHarness(ctx.db, 'sol', 4242, stamp(T0));
          noteHarness(ctx.db, 'sol', 4243, stamp(T0 + 1000));

          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)?.state).toBe('connected');
        });
      });

      // Its harness session (noted by its wait) is the one process left to ask about.
      describe('with the harness session it runs under noted', () => {
        const harness = 4242;
        // Noted by two waits: the same process above both (see above).
        beforeEach(() => {
          noteHarness(ctx.db, 'sol', harness, stamp(T0));
          noteHarness(ctx.db, 'sol', harness, stamp(T0));
        });
        const only = (pid: number) => (other: number) => other === pid;

        // A harness id that runs may be another process's by now (Windows hands ids out within
        // seconds): it means the session only while something of the assistant noted it lately.
        it('is no session once its id runs but nothing of the assistant noted it for a long while', () => {
          const later = T0 + 40 * 60_000;
          seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(later));

          expect(assistantStatus(ctx.db, stamp(later), only(harness))?.state).toBe('offline');
        });

        it('is kept as the session by what the assistant does: a command notes it again', () => {
          const later = T0 + 40 * 60_000;
          seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(later - 1000));
          forgetGoneHarness(ctx.db, 'sol', only(harness), stamp(later - 1000));

          expect(assistantStatus(ctx.db, stamp(later), only(harness))?.state).toBe('connected');
        });

        it('never overrides a listener of it that runs', () => {
          wait('sol', T0 + 1000, 101);

          // The wait (101) runs; the harness id does not.
          expect(assistantStatus(ctx.db, stamp(T0 + 2000), only(101))?.state).toBe('listening');
        });

        it('holds while that session lives', () => {
          const later = T0 + 10 * 60_000;

          expect(assistantStatus(ctx.db, stamp(later), only(harness))).toMatchObject({
            state: 'connected',
          });
        });

        // D-54862d (rc11, u8): the name stayed with a session that never waited again, and Talk
        // said «conectado» as if it were just between two waits. The status says who holds the post
        // and since when it last listened, so the desk can say it is not listening.
        it('says which session holds the post and when it last listened', () => {
          expect(assistantStatus(ctx.db, stamp(T0 + 10 * 60_000), only(harness))).toMatchObject({
            state: 'connected',
            session: harness,
            heardAt: iso(T0),
          });
        });

        it('says it never listened when it held the post without ever waiting', () => {
          const other = memoryContext();
          declareAssistant(other.db, 'sol', stamp(T0), running);
          noteHarness(other.db, 'sol', harness, stamp(T0), true);
          seeAgent(other.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0));

          // Past the window in which a session that runs commands is at work (ASSISTANT_ACTING_MS).
          const status = assistantStatus(other.db, stamp(T0 + 15 * 60_000), only(harness));

          expect(status).toMatchObject({
            state: 'connected',
            acting: false,
            session: harness,
            heardAt: null,
          });
          other.db.close();
        });

        // D-2aeeed (truth audit rc12, four personas): Talk said «sin escuchar desde las 05:45» and
        // offered «Liberar el puesto» while the assistant was at work on the person's message (it is
        // out of its wait then, and is not gone). «Not listening» is said only of a session that
        // neither waits nor acts: one that ran an otea command within ASSISTANT_ACTING_MS of its wait
        // last returning is working.
        describe('while it works on what its wait returned', () => {
          it('reads as acting, with no «since» to say and nothing to free', () => {
            seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0 + 4 * 60_000));

            const status = assistantStatus(ctx.db, stamp(T0 + 5 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: true });
            expect(status).not.toHaveProperty('heardAt');
          });

          it('reads as acting right after its wait returned, before it ran anything else', () => {
            const status = assistantStatus(ctx.db, stamp(T0 + 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: true });
            expect(status).not.toHaveProperty('heardAt');
          });

          // rc13 (D-00a36f, D-f8ea8d): another shell kept saying and advising under the assistant's
          // name from a session that never waits, and the desk said «claude-a está trabajando»
          // with no way to free the post while the person's messages waited. Commands are the work
          // of what its wait returned for the window after that wait, never a reason to go on
          // being «at work» for as long as they come.
          it('reads as quiet when it acts but has not listened for the window, however often it acts', () => {
            seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0 + 14 * 60_000));

            const status = assistantStatus(ctx.db, stamp(T0 + 15 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: false, heardAt: iso(T0) });
          });

          // The honest assistant that works longer than the window on one message, running otea
          // commands from its own session without returning to its wait, is at work, not silent
          // (D-2aeeed); the guard proved those commands come from the session noted for its name.
          it('stays acting while its own bound session runs commands, past the window of its wait', () => {
            for (const minute of [4, 9, 14, 19]) {
              seeAgent(
                ctx.db,
                { agent: 'sol', channel: 'cli', call: true, bound: true },
                stamp(T0 + minute * 60_000),
              );
            }

            const status = assistantStatus(ctx.db, stamp(T0 + 20 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: true });
            expect(status).not.toHaveProperty('heardAt');
          });

          // B3: the desk judges how long ago the assistant did something by the last command proven to
          // come from its own session, whatever it was and whatever the name; none is no sign.
          it('says when its bound session last ran a command, and nothing when none is proven', () => {
            expect(assistantStatus(ctx.db, stamp(T0 + 60_000), only(harness))).not.toHaveProperty(
              'workedAt',
            );
            seeAgent(
              ctx.db,
              { agent: 'sol', channel: 'cli', call: true, bound: true },
              stamp(T0 + 4 * 60_000),
            );
            seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0 + 5 * 60_000));

            const status = assistantStatus(ctx.db, stamp(T0 + 6 * 60_000), only(harness));

            expect(status).toMatchObject({ workedAt: iso(T0 + 4 * 60_000) });
          });

          it('reads as quiet once its bound session stopped acting for the window too', () => {
            seeAgent(
              ctx.db,
              { agent: 'sol', channel: 'cli', call: true, bound: true },
              stamp(T0 + 14 * 60_000),
            );

            const status = assistantStatus(ctx.db, stamp(T0 + 25 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: false, heardAt: iso(T0) });
          });

          // Commands another session ran under the name interleave with the real one's: they are
          // seen, but they never move the window.
          it('is not kept acting by an impostor’s commands under its name, whatever the bound one did before', () => {
            seeAgent(
              ctx.db,
              { agent: 'sol', channel: 'cli', call: true, bound: true },
              stamp(T0 + 2 * 60_000),
            );
            for (const minute of [10, 14, 18]) {
              seeAgent(
                ctx.db,
                { agent: 'sol', channel: 'cli', call: true },
                stamp(T0 + minute * 60_000),
              );
            }

            const status = assistantStatus(ctx.db, stamp(T0 + 19 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: false });
          });

          // rc15 (u8, D-abff15): a name declared in the empty post that never waits and whose
          // commands nothing proves to come from a session of its own (the guard could not tie them
          // to the noted one) kept the real assistant out, and for the whole window the desk said
          // «trabajando» with no way to free the post.
          it('reads as quiet at once when it never listened and none of its commands is proven its own', () => {
            const decoy = memoryContext();
            declareAssistant(decoy.db, 'sol', stamp(T0), running);
            noteHarness(decoy.db, 'sol', harness, stamp(T0), true);
            seeAgent(decoy.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0 + 60_000));

            const status = assistantStatus(decoy.db, stamp(T0 + 2 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: false, heardAt: null });
            decoy.db.close();
          });

          it('stays at work when it never listened but its own session runs commands', () => {
            const honest = memoryContext();
            declareAssistant(honest.db, 'sol', stamp(T0), running);
            noteHarness(honest.db, 'sol', harness, stamp(T0), true);
            seeAgent(
              honest.db,
              { agent: 'sol', channel: 'cli', call: true, bound: true },
              stamp(T0 + 60_000),
            );

            const status = assistantStatus(honest.db, stamp(T0 + 5 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: true });
            expect(status).not.toHaveProperty('heardAt');
            honest.db.close();
          });

          it('reads as quiet again once it neither listened nor acted for the window', () => {
            seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true }, stamp(T0 + 60_000));

            const status = assistantStatus(ctx.db, stamp(T0 + 12 * 60_000), only(harness));

            expect(status).toMatchObject({ state: 'connected', acting: false, heardAt: iso(T0) });
          });
        });

        // The person frees the post: a session that holds the name and does not listen is not the
        // only way out «until it ends or 30 minutes pass».
        it('is freed by the person: the role goes and the name is bound to no session', () => {
          const alive = only(harness);
          expect(() => declareAssistant(ctx.db, 'luna', stamp(T0 + 60_000), alive)).toThrow(
            expect.objectContaining({ code: 'assistant_taken' }),
          );
          expect(noteHarness(ctx.db, 'sol', 9999, stamp(T0 + 60_000), true, undefined, alive)).toBe(
            false,
          );

          expect(freeAssistant(ctx.db, stamp(T0 + 60_000))).toEqual({ freed: 'sol' });

          expect(assistantName(ctx.db)).toBeUndefined();
          expect(assistantStatus(ctx.db, stamp(T0 + 60_000), alive)).toBeUndefined();
          // Another session may take the role, under any name, while the old process still runs.
          expect(noteHarness(ctx.db, 'sol', 9999, stamp(T0 + 60_000), true, undefined, alive)).toBe(
            true,
          );
          expect(declareAssistant(ctx.db, 'luna', stamp(T0 + 60_000), alive).replaced).toBeNull();
        });

        it('has nothing to free once the project has no assistant', () => {
          freeAssistant(ctx.db, stamp(T0 + 60_000));

          expect(() => freeAssistant(ctx.db, stamp(T0 + 60_000))).toThrow(
            expect.objectContaining({ code: 'not_found' }),
          );
        });

        it('reads offline at once when that session is gone, with no window to wait for', () => {
          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)).toMatchObject({
            state: 'offline',
            since: iso(T0),
          });
          expect(declareAssistant(ctx.db, 'luna', stamp(T0 + 3000), gone).replaced).toBe('sol');
        });

        it('stops holding it after the held window even while the session lives', () => {
          const later = T0 + ASSISTANT_HELD_MS + 1000;

          expect(assistantStatus(ctx.db, stamp(later), only(harness))?.state).toBe('offline');
        });

        it('is a new session once it speaks again after that one is gone', () => {
          forgetGoneHarness(ctx.db, 'sol', gone);

          expect(assistantStatus(ctx.db, stamp(T0 + 3000), gone)).toMatchObject({
            state: 'connected',
          });
        });
      });
    });

    it('is idempotent for the same agent', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      expect(declareAssistant(ctx.db, 'sol', stamp(T0), running).replaced).toBeNull();
    });

    it('lets only the assistant wait as the assistant', () => {
      expect(() => requireAssistant(ctx.db, 'sol')).toThrow(/has none yet/);
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      expect(() => requireAssistant(ctx.db, 'luna')).toThrow(/sol is/);
      expect(() => requireAssistant(ctx.db, 'sol')).not.toThrow();
    });
  });

  describe('the boards do not count it as listening', () => {
    it('stays connected, not listening, while it waits, and still reads as attending', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      wait('sol', T0);

      const sol = listAgents(ctx.db, stamp(T0), running).find(({ name }) => name === 'sol');
      expect(sol).toMatchObject({ role: 'assistant', attending: true, waiting: false });
      expect(sol?.status).toBe('connected');
    });

    it('leaves an item unheard while only the assistant waits, and heard once a worker does', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      const id = newTask(T0);
      const item = { turn: 'agent' as const, lease: null };
      wait('sol', T0);

      const agents = () => listAgents(ctx.db, stamp(T0), running);
      expect(unheardOf(item, agents(), new Date(T0).toISOString(), false)).toBe(true);

      wait('worker', T0, 202);
      expect(unheardOf(item, agents(), new Date(T0).toISOString(), false)).toBe(false);
      expect(id).toBe('TASKS-1');
    });
  });

  describe('its wait wakes on', () => {
    // One wait, begun `began` ms after the start: what each of its looks finds, `ms` after it.
    const newWait = (began = 0) => {
      const wait = startAssistantWait(stamp(T0 + began));
      return (ms: number) => assistantWake(ctx, wait, stamp(T0 + ms), running);
    };

    it('a message from the person, a Bandeja capture and an escalated question, oldest first, once each', () => {
      emitAssistantSignal(ctx.db, { kind: 'person_message', ref: 'm-1', text: 'hola' }, stamp(T0));
      emitAssistantSignal(ctx.db, { kind: 'note_item', ref: 'b-1' }, stamp(T0 + 1));
      emitAssistantSignal(ctx.db, { kind: 'escalation', ref: 'TASKS-4' }, stamp(T0 + 2));
      const look = newWait();

      expect(look(10)).toMatchObject({ kind: 'person_message', ref: 'm-1' });
      expect(look(10)).toMatchObject({ kind: 'note_item', ref: 'b-1' });
      expect(look(10)).toMatchObject({ kind: 'escalation', ref: 'TASKS-4' });
      expect(look(10)).toBeUndefined();
    });

    it('refuses a signal of a kind it does not know', () => {
      expect(() => emitAssistantSignal(ctx.db, { kind: 'gossip' as never }, stamp(T0))).toThrow(
        /Unknown assistant signal/,
      );
    });

    it('what a source derived from the state of its own records says is pending', () => {
      let pending = true;
      const remove = addAssistantSource(() =>
        pending ? { kind: 'person_message', ref: 'm-9' } : undefined,
      );
      try {
        const look = newWait();
        expect(look(0)).toMatchObject({ kind: 'person_message', ref: 'm-9' });
        // Still pending on the next look: nothing was lost with a signal.
        expect(look(10)).toMatchObject({ kind: 'person_message', ref: 'm-9' });
        pending = false;
        expect(look(20)).toBeUndefined();
      } finally {
        remove();
      }
    });

    describe('a signal returned to a wait that was killed', () => {
      beforeEach(() => {
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        emitAssistantSignal(ctx.db, { kind: 'person_message', ref: 'm-1' }, stamp(T0));
      });

      it('is returned again to the next wait, until the assistant acts', () => {
        expect(newWait(0)(10)).toMatchObject({ kind: 'person_message', ref: 'm-1' });

        expect(newWait(1000)(1010)).toMatchObject({ kind: 'person_message', ref: 'm-1' });
      });

      it('is not returned again once the assistant acted', () => {
        expect(newWait(0)(10)).toMatchObject({ ref: 'm-1' });
        ackAssistantReturns(ctx.db, 'sol', stamp(T0 + 500));

        expect(newWait(1000)(1010)).toBeUndefined();
      });

      it('is returned again once, never more, and is not an ack from another agent', () => {
        expect(newWait(0)(10)).toMatchObject({ ref: 'm-1' });
        ackAssistantReturns(ctx.db, 'luna', stamp(T0 + 500));
        expect(newWait(1000)(1010)).toMatchObject({ ref: 'm-1' });

        expect(newWait(2000)(2010)).toBeUndefined();
      });

      it('is not returned to a wait that began before it was returned, which is one of its own', () => {
        const first = newWait(0);
        const second = newWait(0);

        expect(first(10)).toMatchObject({ ref: 'm-1' });
        expect(second(20)).toBeUndefined();
      });
    });

    it('goes to one of two waits that look at the same time', () => {
      emitAssistantSignal(ctx.db, { kind: 'note_item', ref: 'b-1' }, stamp(T0));
      const first = newWait(0);
      const second = newWait(0);

      const found = [first(10), second(10)].filter((wake) => wake !== undefined);

      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ kind: 'note_item', ref: 'b-1' });
    });

    describe('a board with work and nobody listening', () => {
      it('once it stayed so for the grace, and told once for the stretch', () => {
        const id = newTask(T0);
        const look = newWait();
        // The grace counts from the first look.
        expect(look(0)).toBeUndefined();
        expect(look(UNHEARD_GRACE_MS - 6000)).toBeUndefined();

        expect(look(UNHEARD_GRACE_MS)).toMatchObject({ kind: 'unheard', items: [id] });
        expect(look(UNHEARD_GRACE_MS + 5000)).toBeUndefined();
      });

      it('with the grace held across waits that end and begin again', () => {
        const id = newTask(T0);
        newWait(0)(0);

        expect(newWait(30_000)(UNHEARD_GRACE_MS)).toMatchObject({ kind: 'unheard', items: [id] });
      });

      it('told again to a later wait if the assistant did not act, but not once it did', () => {
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        const id = newTask(T0);
        newWait(0)(0);
        expect(newWait(0)(UNHEARD_GRACE_MS)).toMatchObject({ items: [id] });

        expect(newWait(UNHEARD_GRACE_MS + 1000)(UNHEARD_GRACE_MS + 6000)).toMatchObject({
          items: [id],
        });
        ackAssistantReturns(ctx.db, 'sol', stamp(T0 + UNHEARD_GRACE_MS + 7000));
        expect(newWait(UNHEARD_GRACE_MS + 8000)(UNHEARD_GRACE_MS + 13_000)).toBeUndefined();
      });

      // D-bbe4f3 (truth audit rc12, u6): the board's work waited with nobody on it and the assistant
      // was told nothing, because a worker waiting for another board counted as someone listening.
      it('for a board whose only listener waits for another board', () => {
        const id = newTask(T0);
        const look = newWait();
        waitBeat(
          ctx.db,
          { agent: 'worker', channel: 'cli', waiter: 202 },
          stamp(T0 + UNHEARD_GRACE_MS - 1000),
          true,
          'bugs',
        ).run();
        look(0);

        expect(look(UNHEARD_GRACE_MS)).toMatchObject({ kind: 'unheard', items: [id] });
      });

      it('not for work a worker is listening for, which ends its stretch', () => {
        newTask(T0);
        const look = newWait();
        look(0);
        wait('worker', T0 + UNHEARD_GRACE_MS - 1000, 202);

        expect(look(UNHEARD_GRACE_MS)).toBeUndefined();
        expect(selectStretches(ctx.db).size).toBe(0);
      });

      // F2 (field study 3): «nobody is listening» was told while a worker the assistant had
      // launched was busy, and the assistant launched a second one that did the same item.
      describe('with a worker of the board at work', () => {
        const at = (ms: number) => stamp(T0 + ms);
        const worker = { kind: 'agent' as const, name: 'ana-tasks' };

        it('not while it holds another item of the board, however long its step runs', () => {
          const busy = newTask(T0);
          newTask(T0);
          const look = newWait();
          claimItem(ctx, { id: busy, actor: worker }, at(0));
          look(0);
          // A step of several minutes with no otea call: working, never «nobody».
          const quiet = UNHEARD_GRACE_MS + 60_000;
          renewLeases(ctx.db, 'ana-tasks', at(quiet - 30_000));
          seeAgent(ctx.db, { agent: 'ana-tasks', channel: 'cli', call: true }, at(0));

          expect(look(UNHEARD_GRACE_MS)).toBeUndefined();
          expect(look(quiet)).toBeUndefined();
        });

        it('not while it is between two items, just after it handed one off or let it go', () => {
          const first = newTask(T0);
          newTask(T0);
          const look = newWait();
          claimItem(ctx, { id: first, actor: worker }, at(0));
          releaseItem(ctx, { id: first, actor: worker }, at(60_000));
          const sign = () =>
            seeAgent(
              ctx.db,
              { agent: 'ana-tasks', channel: 'cli', call: true },
              at(UNHEARD_GRACE_MS + 30_000),
            );
          look(0);
          sign();

          expect(look(UNHEARD_GRACE_MS + 30_000)).toBeUndefined();
        });

        it('but told once it went quiet: only a worker that is still there is waited for', () => {
          const first = newTask(T0);
          newTask(T0);
          const look = newWait();
          claimItem(ctx, { id: first, actor: worker }, at(0));
          seeAgent(ctx.db, { agent: 'ana-tasks', channel: 'cli', call: true }, at(1000));
          releaseItem(ctx, { id: first, actor: worker }, at(1000));
          // Looked at every half minute for a quarter of an hour; the worker never comes back.
          let told: number | undefined;
          for (let ms = 0; ms <= 15 * 60_000 && told === undefined; ms += 30_000) {
            if (look(ms)?.kind === 'unheard') told = ms;
          }

          // Not while it was there (its last call, and the window after it), and then it is told.
          expect(told).toBeGreaterThan(LISTEN_WINDOW_MS);
          expect(told).toBeLessThanOrEqual(BETWEEN_ITEMS_MS + UNHEARD_GRACE_MS);
        });
      });

      it('begins again when a listener came and went while nobody looked', () => {
        const id = newTask(T0);
        newWait(0)(0);
        // A worker listened for a moment in between, and its window has run out by the next look.
        wait('worker', T0 + 30_000, 202);
        const later = T0 + 30_000 + LISTEN_WINDOW_MS + 1000;
        const look = newWait(later - T0 - 1000);

        expect(look(later - T0)).toBeUndefined();
        // The stretch began at that look, so the grace counts from it.
        expect(look(later - T0 + UNHEARD_GRACE_MS)).toMatchObject({ items: [id] });
      });

      it('begins again when nobody looked for a long while', () => {
        const id = newTask(T0);
        newWait(0)(0);
        const long = 10 * 60_000;
        const look = newWait(long);

        expect(look(long)).toBeUndefined();
        expect(look(long + UNHEARD_GRACE_MS)).toMatchObject({ items: [id] });
      });

      it('while only the assistant itself waits', () => {
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        const id = newTask(T0);
        wait('sol', T0);
        const look = newWait();
        look(0);
        wait('sol', T0 + UNHEARD_GRACE_MS);

        expect(look(UNHEARD_GRACE_MS)).toMatchObject({ items: [id] });
      });

      it('is looked at every few seconds, not on every look', () => {
        newTask(T0);
        const look = newWait();
        look(0);
        newTask(T0 + 1000);

        look(1000);
        expect(selectStretches(ctx.db).size).toBe(1);
        look(5000);
        expect(selectStretches(ctx.db).size).toBe(2);
      });
    });

    it('a signal first, and the unheard board after it', () => {
      const id = newTask(T0);
      const look = newWait();
      look(0);
      emitAssistantSignal(ctx.db, { kind: 'person_message', ref: 'm-2' }, stamp(T0));

      expect(look(UNHEARD_GRACE_MS)).toMatchObject({ kind: 'person_message' });
      expect(look(UNHEARD_GRACE_MS + 5000)).toMatchObject({ kind: 'unheard', items: [id] });
    });
  });

  describe('its status', () => {
    it('is none until an assistant is declared', () => {
      expect(assistantStatus(ctx.db, stamp(T0), running)).toBeUndefined();
    });

    it('says listening in its wait, connected out of it, and what waits for it', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      wait('sol', T0);
      emitAssistantSignal(ctx.db, { kind: 'person_message' }, stamp(T0));

      expect(assistantStatus(ctx.db, stamp(T0), running)).toEqual({
        name: 'sol',
        state: 'listening',
        since: null,
        pending: 1,
      });
    });

    // T1a: its wait beats more often than a sighting is written: offline since its last beat, not
    // since the sighting before it (up to a wait's length earlier).
    it('says offline since the last beat of its wait', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      wait('sol', T0);
      wait('sol', T0 + 20_000);

      expect(assistantStatus(ctx.db, stamp(T0 + 21_000), gone)?.since).toBe(iso(T0 + 20_000));
    });

    // D-17baf2 (truth audit rc12, six personas): a restarted assistant took the name of a worker
    // that had authored work (`whoami` handed out «the agent that worked here before» for the same
    // folder and harness), so Talk said «kitop-436b5a-changes-2 is listening» while the Agents menu
    // listed other agents and Activity said «changes-2 updated CAM-6». The assistant's name comes
    // from one place: its own earlier name, else a new one; never another agent's.
    describe('its name', () => {
      const worker = { kind: 'agent' as const, name: 'ana-tasks' };
      // A worker that took an item, handed it on and is gone: the name `whoami` reuses.
      const workerWhoWorked = () => {
        const id = newTask(T0);
        claimItem(ctx, { id, actor: worker }, stamp(T0));
        seeAgent(ctx.db, { agent: worker.name, channel: 'cli', call: true }, stamp(T0));
        releaseItem(ctx, { id, actor: worker }, stamp(T0 + 1000));
      };

      it('is never the name of an agent that took items', () => {
        workerWhoWorked();

        expect(() => declareAssistant(ctx.db, worker.name, stamp(T0 + 2000), gone)).toThrow(
          expect.objectContaining({ code: 'name_in_use' }),
        );
        expect(assistantName(ctx.db)).toBeUndefined();
      });

      it('is never the name of the project’s refiner either', () => {
        seeAgent(ctx.db, { agent: 'refi', channel: 'cli', call: true }, stamp(T0));
        saveRole(ctx.db, 'refi', 'refiner', iso(T0));

        expect(() => declareAssistant(ctx.db, 'refi', stamp(T0 + 2000), gone)).toThrow(
          expect.objectContaining({ code: 'name_in_use' }),
        );
      });

      it('is the same when the assistant declares again, whatever it did before', () => {
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        const id = newTask(T0);
        claimItem(ctx, { id, actor: { kind: 'agent', name: 'sol' } }, stamp(T0));

        expect(declareAssistant(ctx.db, 'sol', stamp(T0 + 1000), running).agent).toBe('sol');
      });

      it('is told by whoami as the assistant’s own earlier name once it is offline, no other', () => {
        workerWhoWorked();
        declareAssistant(ctx.db, 'sol', stamp(T0), running);
        wait('sol', T0);

        // Connected: no second session takes the name, and no worker's name is handed out.
        expect(assistantNameFor(ctx.db, stamp(T0 + 1000), running)).toEqual({ name: null });
        expect(assistantNameFor(ctx.db, stamp(T0 + 1000), gone)).toEqual({
          name: 'sol',
          since: iso(T0),
        });
      });

      it('is told as none while the project has no assistant', () => {
        workerWhoWorked();

        expect(assistantNameFor(ctx.db, stamp(T0 + 1000), gone)).toEqual({ name: null });
      });
    });

    it('says offline since the last time it was heard, once its session ended', () => {
      declareAssistant(ctx.db, 'sol', stamp(T0), running);
      wait('sol', T0);

      // Its wait process is gone: the session ended, no window to wait for.
      expect(assistantStatus(ctx.db, stamp(T0 + 1000), gone)).toEqual({
        name: 'sol',
        state: 'offline',
        since: iso(T0),
        pending: 0,
      });
    });
  });
});
