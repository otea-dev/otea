import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject, type Project } from '../app/project.ts';
import { type Flow, startFlow } from '../cli/merge-flow-testing.ts';
import { createServer, type OteaServer } from './server.ts';
import { TOKEN } from './testing.ts';

const SLOW = { timeout: 180_000 };

// The merge of main into approved work is checked by the desk's server in the background, never
// inside the agent's `otea handoff` (judge finding 5): the agent's call returns at once, and the
// server's checker takes the round from the project's database as it is written.
describe('the desk’s server checks a merge of main in the background', () => {
  let flow: Flow;
  let project: Project;
  let server: OteaServer;

  beforeEach(async () => {
    flow = await startFlow();
  }, 120_000);
  afterEach(() => {
    server?.close();
    project?.db.close();
    flow.remove();
  });

  it(
    'carries the approval over the merge with no call of the agent waiting for it',
    SLOW,
    async () => {
      await flow.setCheck('node -e "setTimeout(() => {}, 6000)"');
      const first = await flow.change('uno', 2);
      const second = await flow.change('dos', 9);
      flow.approve(first);
      flow.approve(second);
      await flow.landFirst(first);
      project = openProject(flow.repo.dir);
      server = createServer(project, { token: TOKEN, mergeCheckTickMs: 100 });

      const began = Date.now();
      await flow.mergeBack(second);
      // The handoff came back before the check could end: it is the server's, not the call's.
      expect(Date.now() - began).toBeLessThan(60_000);
      expect(flow.item(second).mergeCheck).toMatchObject({ checking: true });

      const deadline = Date.now() + 90_000;
      while (!flow.onLandStep(second) && Date.now() < deadline)
        await new Promise((done) => setTimeout(done, 250));

      expect(flow.onLandStep(second)).toBe(true);
      await server.checkerOf(project.identity.id)?.settled();
    },
  );
});
