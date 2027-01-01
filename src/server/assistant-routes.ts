import type { DatabaseSync } from 'node:sqlite';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { signedOut } from '../app/assistant-account.ts';
import { linkRecord, rememberedHarness, storeCheck, storedCheck } from '../app/assistant-link.ts';
import type { Project } from '../app/project.ts';
import {
  HARNESSES,
  type HarnessFound,
  LINK_MODES,
  type LiveEvent,
  PERMISSIONS,
} from '../core/assistant-link.ts';
import { HarnessError } from '../harness/types.ts';
import type { AssistantHost } from './assistant-host.ts';
import { servePicture } from './assistant-picture.ts';
import type { Cuts } from './cuts.ts';
import { RejectedRequest } from './errors.ts';
import type { Harnesses } from './harnesses.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertConfigurable, assertDesk, assertSignedIn, assertWritable } from './writes.ts';

// How the desk and the phone set up and follow an assistant Otea holds (core/assistant-link.ts).

// A page that does not read is let go rather than written to for ever.
const MOST_UNREAD = 500;
const SMALL = 16 * 1024;

const Link = z.object({
  mode: z.enum(LINK_MODES),
  harness: z.enum(HARNESSES).optional(),
  command: z.string().max(2000).optional(),
});
const Settings = z.object({
  model: z.string().min(1).max(200).optional(),
  effort: z.string().min(1).max(50).optional(),
  permission: z.enum(PERMISSIONS).optional(),
  renew: z.boolean().optional(),
});
const Check = z.object({
  harness: z.enum(HARNESSES),
  kind: z.enum(['quick', 'full']),
  // Another agent's, before it is the one chosen.
  command: z.string().max(2000).optional(),
  // The account of Claude Code to try; the chosen one when none is said.
  account: z.string().min(1).max(100).optional(),
});
const Account = z.object({
  account: z.string().min(1).max(100),
  // The agents at work inside the program the person accepts to end, if not to wait for them.
  endAgents: z.union([z.number().int().min(1).max(99), z.literal('all')]).optional(),
});
const AccountName = z.object({ name: z.string().min(1).max(100) });
const Answer = z.object({ yes: z.boolean() });
const Stop = z.object({ turn: z.string().max(100).optional() });

async function read<T>(c: Context, shape: z.ZodType<T>, expected: string): Promise<T> {
  const parsed = shape.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', `Expected ${expected}`);
  return parsed.data;
}

export type AssistantRoutes = {
  auth: Session;
  cuts: Cuts;
  host: AssistantHost;
  harnesses: Harnesses;
  machine: DatabaseSync;
  env: NodeJS.ProcessEnv;
};

// The words as they are written, to a page that looks. Nothing of them is stored.
function live(c: Context, host: AssistantHost, auth: Session, cuts: Cuts): Response {
  const keeps = auth.keeps(c);
  return streamSSE(c, async (stream) => {
    const { promise: ended, resolve } = Promise.withResolvers<void>();
    let unread = 0;
    let over = false;
    let leave = () => {};
    let forget = () => {};
    const end = () => {
      if (over) return;
      over = true;
      leave();
      forget();
      resolve();
    };
    const send = (event: LiveEvent) => {
      if (over) return;
      unread += 1;
      if (unread > MOST_UNREAD) {
        end();
        return;
      }
      void stream.writeSSE({ event: 'live', data: JSON.stringify(event) }).then(() => {
        unread -= 1;
      });
    };
    forget = cuts.add(keeps, end);
    stream.onAbort(end);
    leave = host.subscribe(send, end);
    if (over) leave();
    await ended;
  });
}

export function assistantRoutes(
  project: Project,
  { auth, cuts, host, harnesses, machine, env }: AssistantRoutes,
): Hono<OteaEnv> {
  return (
    new Hono<OteaEnv>()
      .use('/assistant/*', bodyLimit({ maxSize: SMALL }))
      .get('/assistant/harnesses', async (c) => {
        assertDesk(c, auth);
        const last = rememberedHarness(machine);
        const found: HarnessFound[] = (await harnesses.found(host.envFor(), project.root)).map(
          (harness) => {
            const check = storedCheck(machine, harness.id);
            return check && check.version === harness.version ? { ...harness, check } : harness;
          },
        );
        // The one chosen last is offered first.
        found.sort((a, b) => Number(b.id === last) - Number(a.id === last));
        return c.json({ harnesses: found });
      })
      .get('/assistant/live', (c) => {
        assertSignedIn(c, auth, 'follow the assistant');
        return live(c, host, auth, cuts);
      })
      .get('/assistant/picture', (c) => {
        assertSignedIn(c, auth, 'open the pictures of the project');
        return servePicture(c, project.root, c.req.query('path') ?? '');
      })
      .post('/assistant/link', async (c) => {
        assertConfigurable(c, auth);
        const { mode, harness, command } = await read(c, Link, '{"mode", "harness"?, "command"?}');
        return c.json({ link: await host.switchTo(mode, harness, command) });
      })
      .post('/assistant/link/set', async (c) => {
        assertWritable(c, auth);
        const { model, effort, permission, renew } = await read(
          c,
          Settings,
          '{"model"?, "effort"?, "permission"?, "renew"?}',
        );
        // Asking nothing at all is allowed from this computer only.
        if (permission === 'full') assertConfigurable(c, auth);
        const link = await host.set({
          ...(model === undefined ? {} : { model }),
          ...(effort === undefined ? {} : { effort }),
          ...(permission === undefined ? {} : { permission }),
          ...(renew === undefined ? {} : { renew }),
        });
        return c.json({ link });
      })
      .post('/assistant/link/check', async (c) => {
        assertConfigurable(c, auth);
        const asked = await read(c, Check, '{"harness", "kind": "quick" | "full", "command"?}');
        const { harness, kind } = asked;
        let use: Awaited<ReturnType<AssistantHost['accountFor']>> | undefined;
        try {
          // Another agent is the command the person gives, else the one this project has.
          const { command: chosen } = linkRecord(project.db);
          const command = asked.command?.trim() || chosen;
          // Only Claude Code has accounts: the check runs in the one asked about.
          if (harness === 'claude') use = await host.accountFor(asked.account);
          const check = await harnesses.check({
            harness,
            kind,
            command,
            env: use?.env ?? env,
            root: project.root,
          });
          const why = check.steps.find((s) => s.step === 'start' && s.result === 'broken')?.said;
          // Nobody signed in says nothing of the version; a quick one that did not start checked none.
          if (why?.startsWith('signed-out') && use?.added)
            throw new RejectedRequest(409, 'harness_failed', signedOut(use.name).message);
          if (why !== undefined && (kind === 'quick' || why.startsWith('signed-out')))
            throw new RejectedRequest(409, 'harness_failed', why);
          const last = storedCheck(machine, harness);
          // A whole check of the same version says more; a command only tried is nobody's agent yet.
          const less = kind === 'quick' && last?.kind === 'full' && last.version === check.version;
          if (!less && (harness !== 'custom' || command === chosen))
            storeCheck(machine, harness, check);
          return c.json({ check });
        } catch (error) {
          if (!(error instanceof HarnessError)) throw error;
          // Its message starts with the kind of failure (`signed-out: ...`).
          throw new RejectedRequest(409, 'harness_failed', error.message);
        } finally {
          await use?.end();
        }
      })
      // The account of Claude Code the assistant runs in, of the signed-in desk alone.
      .get('/assistant/account', async (c) => {
        assertDesk(c, auth);
        return c.json(await host.accounts(c.req.query('signing')));
      })
      .post('/assistant/account', async (c) => {
        assertConfigurable(c, auth);
        const { account, endAgents } = await read(c, Account, '{"account", "endAgents"?}');
        await host.chooseAccount(account, endAgents);
        return c.json({ ...(await host.accounts()), link: host.view() });
      })
      .post('/assistant/accounts', async (c) => {
        assertConfigurable(c, auth);
        const { name } = await read(c, AccountName, '{"name"}');
        await host.addAccount(name);
        return c.json(await host.accounts());
      })
      .post('/assistant/accounts/remove', async (c) => {
        assertConfigurable(c, auth);
        const { name } = await read(c, AccountName, '{"name"}');
        await host.removeAccount(name);
        return c.json(await host.accounts());
      })
      .post('/assistant/link/retry', (c) => {
        assertWritable(c, auth);
        return c.json({ link: host.retry() });
      })
      .post('/assistant/stop', async (c) => {
        assertWritable(c, auth);
        const { turn } = await read(c, Stop, '{"turn"?: string}');
        return c.json({ stopped: await host.stop(turn) });
      })
      .post('/assistant/asks/:id', async (c) => {
        assertWritable(c, auth);
        const { yes } = await read(c, Answer, '{"yes": boolean}');
        return c.json({ link: host.answer(c.req.param('id'), yes) });
      })
  );
}
