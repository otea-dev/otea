import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { addProject, checkFolder } from '../app/add-project.ts';
import { findProject, listProjects, withRegistry } from '../app/home.ts';
import type { Env, Project } from '../app/project.ts';
import { factsOf } from '../app/removal.ts';
import {
  isBusy,
  keptProjects,
  parkedCopyOf,
  purgeKept,
  type RemovalMode,
  registryBusy,
  removeProject,
  restoreProject,
  tidyTrash,
  trashed,
} from '../app/trash.ts';
import { OteaError } from '../core/errors.ts';
import { RejectedRequest } from './errors.ts';
import type { ProjectSource } from './hub.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertConfigurable, assertSignedIn } from './writes.ts';

// Adding a project, and deleting one, on the desk: the signed-in browser of this computer only
// (assertConfigurable): a paired phone neither adds nor deletes, and an agent has no such route.

export type ProjectsDoors = {
  auth: Session;
  env: Env;
  source: ProjectSource;
  // Lets go of everything this server holds of a project (its feed, notifier and database).
  release(id: string): void;
  // Every open desk and phone is told that something changed.
  changed(): void;
};

// The registry's lock stayed taken by another process: nothing was changed, and it can be tried again.
const busy = () =>
  new RejectedRequest(
    503,
    'registry_busy',
    'The list of projects is busy with another program. Nothing was deleted: try again in a moment',
    { kind: 'registry_busy' },
  );
const refuseWhenBusy = (env: Env) => {
  if (registryBusy(env)) throw busy();
};

// Reading what only the desk may change: the computer's signed-in browser, with no body to check.
export function assertDesk(c: Context, auth: Session): void {
  assertSignedIn(c, auth);
  if (!auth.canConfigure(c)) {
    throw new RejectedRequest(
      403,
      'forbidden',
      'Only the browser on this computer, signed in with "otea open", sees this',
      {
        kind: 'desk_only',
      },
    );
  }
}

const RemovalBody = z.object({
  mode: z.enum(['keep', 'now']),
  // The project's name, typed, for deleting for good.
  name: z.string().optional(),
  // «Yes, agents are at work in it»: the second tap.
  withAgents: z.boolean().optional(),
});

const FolderBody = z.object({ path: z.string().max(2000) });
// `network`: the person asked, with a tap, to look at a folder on the network.
const CheckBody = FolderBody.extend({ network: z.boolean().optional() });
const AddBody = FolderBody.extend({
  here: z.boolean().optional(),
  network: z.boolean().optional(),
});
const NameBody = z.object({ name: z.string().optional() });

async function body<T extends z.ZodType>(c: { req: { json(): Promise<unknown> } }, shape: T) {
  const parsed = shape.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success)
    throw new RejectedRequest(400, 'invalid_body', 'The body is not what this asks for');
  return parsed.data as z.infer<T>;
}

// The project served that the page can go to when this one is gone: the first other one.
const elsewhere = (doors: ProjectsDoors, id: string) =>
  doors.source.list().find((each) => each.id !== id && each.project !== undefined)?.id ?? null;

// The project the page is on: what deleting it would take (the same numbers the CLI prints), and the
// delete itself.
export function removalApi(project: Project, doors: ProjectsDoors): Hono<OteaEnv> {
  const { id, name } = project.identity;
  // The folders it is linked to: what the desktop app forgets of it when it goes.
  const folders = () =>
    withRegistry(doors.env, listProjects)
      ?.find((each) => each.id === id)
      ?.paths.map(({ path }) => path) ?? [];
  const registered = () => withRegistry(doors.env, (registry) => findProject(registry, id));
  return new Hono<OteaEnv>()
    .get('/project/removal', (c) => {
      assertDesk(c, doors.auth);
      const found = registered();
      if (!found || found.storage !== 'common') {
        return c.json({ id, name, canDelete: false, reason: 'local' as const });
      }
      return c.json({
        id,
        name,
        canDelete: true,
        facts: factsOf(doors.env, found),
        paths: folders(),
        olderCopy: parkedCopyOf(doors.env, id),
      });
    })
    .post('/project/removal', async (c) => {
      assertConfigurable(c, doors.auth);
      refuseWhenBusy(doors.env);
      const asked = await body(c, RemovalBody);
      const found = registered();
      if (!found)
        throw new RejectedRequest(404, 'not_found', `${name} is not a registered project`);
      if (asked.mode === 'now' && (asked.name ?? '').trim() !== name) {
        throw new RejectedRequest(
          403,
          'forbidden',
          "The name does not match the project's: nothing was deleted",
        );
      }
      const facts = factsOf(doors.env, found);
      const paths = folders();
      const working = facts.agents ?? [];
      if (working.length > 0 && asked.withAgents !== true) {
        throw new RejectedRequest(
          409,
          'agents_at_work',
          `${working.map((agent) => agent.name).join(', ')} work in ${name} now: nothing was deleted`,
        );
      }
      const mode: RemovalMode = asked.mode;
      try {
        const removal = removeProject(doors.env, id, {
          mode,
          facts: () => facts,
          release: doors.release,
        });
        doors.changed();
        return c.json({ ...removal, facts, paths, next: elsewhere(doors, id) });
      } catch (error) {
        if (isBusy(error)) throw busy();
        if (error instanceof OteaError) throw new RejectedRequest(409, error.code, error.message);
        throw error;
      }
    });
}

// What belongs to the computer rather than to one project: the kept projects, and a new one.
export function projectsApi(doors: ProjectsDoors): Hono<OteaEnv> {
  const kept = () => {
    tidyTrash(doors.env);
    return keptProjects(doors.env);
  };
  return (
    new Hono<OteaEnv>()
      .get('/projects/kept', (c) => {
        assertDesk(c, doors.auth);
        return c.json(kept());
      })
      .post('/projects/kept/:id/restore', (c) => {
        assertConfigurable(c, doors.auth);
        refuseWhenBusy(doors.env);
        try {
          const restored = restoreProject(doors.env, c.req.param('id'));
          doors.changed();
          return c.json(restored);
        } catch (error) {
          if (isBusy(error)) throw busy();
          if (error instanceof OteaError) throw new RejectedRequest(409, error.code, error.message);
          throw error;
        }
      })
      .post('/projects/kept/:id/purge', async (c) => {
        assertConfigurable(c, doors.auth);
        refuseWhenBusy(doors.env);
        const id = c.req.param('id');
        const found = trashed(doors.env).find((each) => each.id === id && each.state === 'kept');
        if (!found) throw new RejectedRequest(404, 'not_found', `No kept project ${id}`);
        const { name } = await body(c, NameBody);
        if ((name ?? '').trim() !== found.name) {
          throw new RejectedRequest(403, 'forbidden', "The name does not match the project's");
        }
        try {
          return c.json(purgeKept(doors.env, id));
        } catch (error) {
          if (isBusy(error)) throw busy();
          throw error;
        }
      })
      // What would be made at a folder the person typed: nothing is written, nothing listed.
      .post('/projects/check', async (c) => {
        assertConfigurable(c, doors.auth);
        const { path, network } = await body(c, CheckBody);
        return c.json(await checkFolder(doors.env, path, network === true));
      })
      .post('/projects', async (c) => {
        assertConfigurable(c, doors.auth);
        const { path, here, network } = await body(c, AddBody);
        const check = await checkFolder(doors.env, path, network === true);
        if (check.state === 'has_project')
          return c.json({ id: check.id, name: check.name, created: false });
        if (check.state !== 'new' && !(check.state === 'inside_project' && here === true)) {
          throw new RejectedRequest(
            409,
            'cannot_add',
            `Nothing can be made at that folder (${check.state})`,
          );
        }
        const added = await addProject(doors.env, path, here === true, network === true);
        // The server serves it from now on, and every open desk learns of it.
        doors.source.list();
        doors.changed();
        return c.json({ ...added, created: true }, 201);
      })
  );
}
