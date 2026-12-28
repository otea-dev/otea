// The desk's own faults (app/fault-log.ts): a page says that it broke, and a report's preview reads
// what would go with it. The signed-in desk and a paired phone only, as every call under /api; no
// command or tool of an agent reaches either, and neither sends anything off the computer.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { z } from 'zod';
import { keepFault } from '../app/fault-log.ts';
import { oteaHome } from '../app/home.ts';
import type { Env } from '../app/project.ts';
import { reportData } from '../app/report-data.ts';
import { OTEA_VERSION } from '../cli/version.ts';
import { viewName } from '../core/fault.ts';
import { RejectedRequest } from './errors.ts';
import { clientOf, type OteaEnv, type Session } from './session.ts';
import { assertWritable } from './writes.ts';

const MAX_FAULT_BYTES = 16 * 1024;

const PageFault = z.object({
  name: z.string().max(100),
  message: z.string().max(1000),
  stack: z.string().max(8000).optional(),
  view: z.string().max(40).optional(),
});

// What the server itself could not answer: its own route pattern says where, with no id in it.
export function keepRouteFault(env: Env, c: Context, error: unknown): void {
  // A middleware's refusal carries its status: what the caller did wrong is no fault of Otea's.
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number' && status < 500) return;
  keepFault({
    home: oteaHome(env),
    where: 'server',
    version: OTEA_VERSION,
    fault: { error },
    route: `${c.req.method} ${routePath(c).replace(/^\/p\/[^/]+/, '')}`,
  });
}

export function faultsApi(env: Env, auth: Session, uiDir: string): Hono<OteaEnv> {
  const tooLarge = () => {
    throw new RejectedRequest(413, 'too_large', 'This is too large to keep');
  };
  return new Hono<OteaEnv>()
    .post('/errors', bodyLimit({ maxSize: MAX_FAULT_BYTES, onError: tooLarge }), async (c) => {
      assertWritable(c, auth);
      const said = PageFault.safeParse(await c.req.json().catch(() => undefined));
      if (!said.success)
        throw new RejectedRequest(400, 'invalid_body', 'The body is not what this asks for');
      const { view, ...error } = said.data;
      keepFault({
        home: oteaHome(env),
        where: 'page',
        version: OTEA_VERSION,
        fault: { error },
        built: (file) => existsSync(join(uiDir, file)),
        route: viewName(view),
      });
      return c.body(null, 204);
    })
    .get('/report-data', (c) => {
      const number = (name: string) => {
        const given = c.req.query(name);
        return given === undefined ? undefined : Number(given);
      };
      return c.json(
        reportData({
          home: oteaHome(env),
          version: OTEA_VERSION,
          phone: clientOf(c).kind === 'device',
          userAgent: c.req.header('user-agent') ?? '',
          view: viewName(c.req.query('view')),
          item: c.req.query('item') !== undefined,
          width: number('width'),
          height: number('height'),
          errors: number('errors'),
        }),
      );
    });
}
