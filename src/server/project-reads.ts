import { Hono } from 'hono';
import { paperworkView } from '../app/paperwork.ts';
import type { Env, Project } from '../app/project.ts';
import { remotesAddedLater } from '../app/repos.ts';
import { projectSettings } from './projects.ts';
import type { OteaEnv } from './session.ts';

// What the desk reads of the project's setup. The settings run git, walk folders and read every item,
// which holds the server: only Settings and what needs the project's folder ask for them. What the
// note and the offer read on a change of the project comes alone, and the remotes, which run git,
// seldom (ui/src/components/PaperworkProposal.tsx).
export function projectReads(project: Project, env: Env) {
  return new Hono<OteaEnv>()
    .get('/project/settings', (c) => c.json(projectSettings(project, env)))
    .get('/project/paperwork', (c) => c.json(paperworkView(project)))
    .get('/project/paperwork/remote-added', (c) =>
      c.json({ remoteAdded: remotesAddedLater(project, env) }),
    );
}
