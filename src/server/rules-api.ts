import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireItem } from '../app/items.ts';
import type { Project } from '../app/project.ts';
import { askReview, reviewView } from '../app/review-due.ts';
import {
  addRule,
  editRule,
  moveRule,
  removeRule,
  rulesView,
  setRuleBatch,
  undoNeedsDesk,
  undoRuleAct,
} from '../app/rules.ts';
import { commentsOf } from '../app/rules-log.ts';
import { itemRules } from '../app/task-rules.ts';
import { RejectedRequest } from './errors.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertConfigurable, assertDesk, assertWritable } from './writes.ts';

// The person's rules on the desk and the phone (app/rules.ts). Both read; only this computer's
// signed-in browser writes, and a paired phone may undo what was done to the project's list. No
// command of an agent reaches these routes.

export type RulesDoors = {
  auth: Session;
  machine: DatabaseSync;
  // The project's page changed; `general`: every project's did.
  changed(general: boolean): void;
};

const Where = z.object({
  boards: z.array(z.string()).optional(),
  topics: z.array(z.string()).optional(),
});
const New = z.object({
  list: z.enum(['general', 'project']),
  text: z.string().min(1),
  where: Where.optional(),
});
const Change = z.object({
  text: z.string().min(1).optional(),
  where: Where.optional(),
  // What the person saw as they wrote: refused when it is not what there is.
  was: z
    .object({
      text: z.string(),
      where: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('always') }),
        z.object({ kind: z.literal('boards'), boards: z.array(z.string()) }),
        z.object({ kind: z.literal('topics'), topics: z.array(z.string()) }),
      ]),
    })
    .optional(),
});
const Undo = z.object({ list: z.enum(['general', 'project']), act: z.number().int().positive() });
const Settings = z.object({ batchAt: z.number().int() });

async function bodyOf<T>(request: { json(): Promise<unknown> }, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', 'Unexpected body');
  return parsed.data;
}

export function rulesApi(project: Project, doors: RulesDoors): Hono<OteaEnv> {
  const { auth, machine } = doors;
  const done = <T extends { undo: { list: 'general' | 'project' } }>(written: T) => {
    doors.changed(written.undo.list === 'general');
    return written;
  };
  return (
    new Hono<OteaEnv>()
      .get('/rules', (c) => c.json(rulesView(project, machine)))
      .get('/rules/log', (c) => c.json({ comments: commentsOf(project).reverse() }))
      .get('/items/:id/rules', (c) => {
        const item = requireItem(project.db, c.req.param('id'));
        return c.json({ received: itemRules(project, item.id) });
      })
      .post('/rules', async (c) => {
        assertConfigurable(c, auth);
        const body = await bodyOf(c.req, New);
        return c.json(done(addRule(project, machine, body)), 201);
      })
      .post('/rules/undo', async (c) => {
        assertWritable(c, auth);
        const body = await bodyOf(c.req, Undo);
        // The list of all projects is the computer's alone.
        if (undoNeedsDesk(project, body)) assertDesk(c, auth);
        const rule = undoRuleAct(project, machine, body);
        doors.changed(true);
        return c.json({ rule });
      })
      // The clash review: when it was last done and what it left open, and the button that asks for
      // one (the phone's too: it changes nothing but what the assistant is asked).
      .get('/rules/review', (c) => c.json(reviewView(project)))
      .post('/rules/review', (c) => {
        assertWritable(c, auth);
        askReview(project);
        doors.changed(false);
        return c.json(reviewView(project));
      })
      .post('/rules/settings', async (c) => {
        assertConfigurable(c, auth);
        const { batchAt } = await bodyOf(c.req, Settings);
        const kept = setRuleBatch(project, batchAt);
        doors.changed(false);
        return c.json({ batchAt: kept });
      })
      .post('/rules/:ref/move', (c) => {
        assertConfigurable(c, auth);
        const written = moveRule(project, machine, c.req.param('ref'));
        doors.changed(true);
        return c.json(written);
      })
      .put('/rules/:ref', async (c) => {
        assertConfigurable(c, auth);
        const body = await bodyOf(c.req, Change);
        return c.json(done(editRule(project, machine, c.req.param('ref'), body)));
      })
      .delete('/rules/:ref', (c) => {
        assertConfigurable(c, auth);
        return c.json(done(removeRule(project, machine, c.req.param('ref'))));
      })
  );
}
