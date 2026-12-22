import { Hono } from 'hono';
import { z } from 'zod';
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
const Restore = z.union([
  z.object({ item: z.string().min(1).max(100) }),
  z.object({ evidence: z.number().int().positive() }),
]);

export function diskApi(project: Project, doors: DiskDoors): Hono<OteaEnv> {
  return new Hono<OteaEnv>()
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
