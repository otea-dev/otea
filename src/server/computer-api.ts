import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { computerView } from '../app/computer-view.ts';
import type { Env } from '../app/project.ts';
import { freeTurn, setTurns, type TurnsSystem, turnsSettings } from '../app/turns.ts';
import { RejectedRequest } from './errors.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertConfigurable, assertSignedIn, assertWritable } from './writes.ts';

// The computer's turns (app/turns.ts, app/computer-view.ts). Read by the signed-in desk and a paired
// phone; the switch is the desk's alone; the mode and freeing a turn are the desk's and a paired
// phone's. No agent has a route to any of it, and no command or tool writes the switch or the mode.

export type ComputerDoors = {
  auth: Session;
  env: Env;
  turns: TurnsSystem;
  projectName(id: string): string | null;
  // The switch or the mode changed: every open desk reads it again.
  changed(): void;
  // The person used the switch: the guide has nothing to tell them of it any more.
  switched(): void;
};

const SwitchBody = z.object({ on: z.boolean() });
const ModeBody = z.object({ mode: z.enum(['present', 'all']) });
const TurnId = z.coerce.number().int().positive();

async function body<T>(c: Context, schema: z.ZodType<T>, expected: string): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', `Expected ${expected}`);
  return parsed.data;
}

// What the turns file cannot do is said as that, never as a fault of the request.
function onFile<T>(use: () => T): T {
  try {
    return use();
  } catch (error) {
    throw new RejectedRequest(
      409,
      'turns_unreadable',
      `Otea cannot use its turns file (${(error as Error).message})`,
    );
  }
}

export function computerApi(doors: ComputerDoors): Hono<OteaEnv> {
  const { auth, env, turns } = doors;
  const view = () => computerView(env, turns, (id) => doors.projectName(id));
  return new Hono<OteaEnv>()
    .get('/computer', async (c) => {
      // A read: signed in here or paired (a page's own GET sends no Origin, so no origin check).
      assertSignedIn(c, auth);
      return c.json(await view());
    })
    .post('/computer/switch', async (c) => {
      assertConfigurable(c, auth);
      const { on } = await body(c, SwitchBody, '{"on": boolean}');
      onFile(() => setTurns(env, { enabled: on }));
      doors.switched();
      doors.changed();
      return c.json(await view());
    })
    .post('/computer/mode', async (c) => {
      assertWritable(c, auth);
      const { mode } = await body(c, ModeBody, '{"mode": "present" | "all"}');
      if (!onFile(() => turnsSettings(env)).enabled) {
        throw new RejectedRequest(409, 'turns_off', 'Turns for the computer are off');
      }
      onFile(() => setTurns(env, { mode }));
      doors.changed();
      return c.json(await view());
    })
    .post('/computer/turns/:id/free', async (c) => {
      assertWritable(c, auth);
      const id = TurnId.safeParse(c.req.param('id'));
      if (!id.success) throw new RejectedRequest(400, 'invalid_query', 'Expected a turn number');
      const done = await freeTurn(env, turns, id.data);
      if (done === 'held') {
        throw new RejectedRequest(
          409,
          'turn_held',
          'Whoever asked for this turn is still there: it gives it back when it ends',
        );
      }
      return c.json(await view());
    });
}
