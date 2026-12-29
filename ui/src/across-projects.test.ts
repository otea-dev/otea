import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPerformance } from './api.ts';
import { setLanguage } from './i18n/i18n.ts';
import { agentsAcross } from './projects.ts';
import type { ProjectAgent, ProjectOverview } from './types.ts';
import { ProjectLine } from './views/all/ProjectsPage.tsx';

// P6-F3: the agents of every project in «Proyectos», and Rendimiento over all of them.
// The status of each agent is the server's; nothing here works one out.

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

const agent = (name: string, status: ProjectAgent['status'], holding = 0): ProjectAgent => ({
  name,
  status,
  holding,
});

const project = (name: string, over: Partial<ProjectOverview> = {}): ProjectOverview => ({
  id: `${name.toLowerCase()}-aaaaaa`,
  name,
  storage: 'common',
  current: false,
  paths: [],
  waiting: [],
  withAgents: 0,
  open: 0,
  ...over,
});

const projects = [
  project('Alfa', {
    current: true,
    agents: [agent('kiln', 'working', 2), agent('scout', 'listening')],
  }),
  project('Beta', {
    agents: [agent('kiln', 'silent', 1), agent('quill', 'connected'), agent('ghost', 'away')],
  }),
  project('Gamma', { unavailable: 'missing', agents: [agent('lost', 'working')] }),
  project('Delta'),
];

describe('the agents across projects', () => {
  it('lists each agent the server gives for each project, away ones too, those that need a look first', () => {
    expect(agentsAcross(projects).map((a) => `${a.name}@${a.project.name}:${a.status}`)).toEqual([
      'kiln@Beta:silent',
      'ghost@Beta:away',
      'kiln@Alfa:working',
      'scout@Alfa:listening',
      'quill@Beta:connected',
    ]);
  });

  it('says on each project’s line who works there, with the server’s word for each', () => {
    setLanguage('es');
    const line = (each: ProjectOverview | undefined) =>
      renderToStaticMarkup(createElement(ProjectLine, { project: each as ProjectOverview }));
    const beta = line(projects[1]);
    expect(beta).toContain('<a href="/p/beta-aaaaaa/#/">Beta</a>');
    expect(beta).toMatch(/data-status="silent"[^>]*>.*kiln.*sin novedades/);
    expect(beta).toMatch(/data-status="away"[^>]*>.*ghost.*ausente/);
    expect(line(projects[0])).toContain('con 2 ítems');
    expect(line(projects[3])).toContain('Nadie trabaja aquí ahora.');
    // One that cannot be read says so, and no agent of it.
    const gone = line(projects[2]);
    expect(gone).toContain('Gamma: no se pudieron leer sus ítems. No se encontraron sus datos.');
    expect(gone).not.toContain('lost');
  });
});

describe('Rendimiento across projects', () => {
  const asked = () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response('{}', { status: 200 });
      }),
    );
    return urls;
  };

  it('asks the server for every project, and never sends a board it cannot mean', async () => {
    const urls = asked();
    const signal = new AbortController().signal;
    await fetchPerformance({ board: 'Bugs', since: '30d', all: true }, signal);
    await fetchPerformance({ board: 'Bugs', since: '30d' }, signal);
    expect(urls[0]).toContain('projects=all');
    expect(urls[0]).not.toContain('board=');
    expect(urls[1]).toContain('board=Bugs');
    expect(urls[1]).not.toContain('projects=');
  });
});
