import { Hono } from 'hono';
import { z } from 'zod';
import {
  type CopyRefusal,
  countCopies,
  deleteCopy,
  listCopies,
  readCopy,
  sizeOfCopy,
} from '../app/copies.ts';
import { diskView, restoreFiles, setFreeAfter } from '../app/disk.ts';
import type { Env, Project } from '../app/project.ts';
import { FREE_AFTER_DAYS, type FreeAfter } from '../core/disk.ts';
import { RejectedRequest } from './errors.ts';
import { assertDesk } from './projects-api.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertConfigurable } from './writes.ts';

// Disk space on the desk (app/disk.ts): the signed-in browser of this computer only. A paired phone
// neither reads nor changes it, and no agent has a route to it.

export type DiskDoors = { auth: Session; env: Env; changed(): void };

const Body = z.object({ after: z.union([z.literal('never'), z.literal([...FREE_AFTER_DAYS])]) });
const Delete = z.object({ key: z.string().min(1).max(400), stamp: z.string().min(1).max(64) });
const REFUSED: Record<CopyRefusal, string> = {
  open: 'This is the copy of an open task: it is not deleted from here',
  changed: 'This copy is not as you saw it any more. Look again before you delete it',
  in_use: 'A program is using this folder, so nothing was touched. Close it and try again',
  holds_copies: 'Git lists another working copy inside this folder, so it was not deleted',
  left: 'A removal of an earlier copy of this name is not finished. Delete that one first',
  cannot_tell: 'Git did not answer, so Otea cannot tell whose this copy is. Nothing was deleted',
  unfinished: 'The removal was not finished: what is left stays in the list',
};
const Restore = z.union([
  z.object({ item: z.string().min(1).max(100) }),
  z.object({ evidence: z.number().int().positive() }),
]);

export function diskApi(project: Project, doors: DiskDoors): Hono<OteaEnv> {
  return new Hono<OteaEnv>()
    .get('/project/copies/count', (c) => {
      assertDesk(c, doors.auth);
      return c.json({ count: countCopies(project, doors.env) });
    })
    .get('/project/copies', async (c) => {
      assertDesk(c, doors.auth);
      return c.json({ copies: await listCopies(project, doors.env) });
    })
    .get('/project/copies/one', async (c) => {
      assertDesk(c, doors.auth);
      const copy = await readCopy(project, c.req.query('key') ?? '', doors.env);
      return c.json({ copy });
    })
    .get('/project/copies/size', async (c) => {
      assertDesk(c, doors.auth);
      const key = c.req.query('key') ?? '';
      const { bytes } = await sizeOfCopy(project, key, doors.env, c.req.raw.signal);
      return c.json({ bytes });
    })
    .post('/project/copies/delete', async (c) => {
      assertConfigurable(c, doors.auth);
      const parsed = Delete.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) {
        throw new RejectedRequest(400, 'invalid_body', 'Expected {"key": string, "stamp": string}');
      }
      const done = await deleteCopy(project, parsed.data, doors.env);
      if (!done.deleted) {
        // Part of the folder is gone by then.
        if (done.why === 'unfinished') doors.changed();
        throw new RejectedRequest(409, `copy_${done.why}`, REFUSED[done.why]);
      }
      doors.changed();
      return c.json({ deleted: true });
    })
    .get('/project/space', (c) => {
      assertDesk(c, doors.auth);
      return c.json(diskView(project, doors.env));
    })
    .post('/project/space', async (c) => {
      assertConfigurable(c, doors.auth);
      const parsed = Body.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) {
        throw new RejectedRequest(
          400,
          'invalid_body',
          'Expected {"after": "never" | 30 | 90 | 180}',
        );
      }
      const now = setFreeAfter(project, doors.env, parsed.data.after as FreeAfter);
      doors.changed();
      return c.json({ ...diskView(project, doors.env), now });
    })
    .post('/project/space/restore', async (c) => {
      assertConfigurable(c, doors.auth);
      const parsed = Restore.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) {
        throw new RejectedRequest(400, 'invalid_body', 'Expected {"item": id} or {"evidence": n}');
      }
      const restored = restoreFiles(project, doors.env, parsed.data);
      doors.changed();
      return c.json({ ...diskView(project, doors.env), restored });
    });
}
