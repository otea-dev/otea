import { afterEach, describe, expect, it } from 'vitest';
import { NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { renderIn, testApp } from '../../shell/test-app.ts';
import type { ProjectOverview } from '../../types.ts';
import { ProjectsPage } from './ProjectsPage.tsx';

// «Proyectos» (#/projects/list): what each project has going on, in the words the desk says it.

afterEach(() => setLanguage('en'));

const project = (over: Partial<ProjectOverview> = {}): ProjectOverview => ({
  id: 'shop',
  name: 'Shop',
  storage: 'common',
  current: false,
  paths: [],
  waiting: [],
  asking: [],
  withAgents: 0,
  open: 0,
  ...over,
});

const render = (projects: ProjectOverview[]) =>
  renderIn(
    testApp({ projects, route: { view: 'projects', list: true }, now: NOW }),
    <ProjectsPage />,
  );

describe('the agents of each project', () => {
  it('says a quiet one is without news, as its stuck row does, never «ausente»', () => {
    setLanguage('es');
    const html = render([project({ agents: [{ name: 'kiln', status: 'silent', holding: 0 }] })]);
    expect(html).toContain('>sin noticias<');
    expect(html).not.toContain('ausente');
  });
});
