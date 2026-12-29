import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ago, inMinutes, item, NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import type { Agent } from '../presence.ts';
import type { ProjectOverview } from '../types.ts';
import { AgentsMenuBody, ProjectMenuBody, Topbar } from './Topbar.tsx';
import { renderIn, testApp } from './test-app.ts';
import { agentRows, pillSummary, projectRows } from './topbar-model.ts';

afterEach(() => setLanguage('en'));

const opus = { harness: 'claude-code', model: 'opus', effort: 'high', family: 'opus' };

const agent = (name: string, o: Partial<Agent> = {}): Agent => ({
  name,
  harness: null,
  holding: [],
  lastSeen: ago(1),
  live: true,
  ...o,
});
const overview = (o: Partial<ProjectOverview> & { id: string }): ProjectOverview => ({
  name: o.id,
  storage: 'common',
  current: false,
  paths: [{ path: `/repos/${o.id}`, missing: false }] as ProjectOverview['paths'],
  waiting: [],
  withAgents: 0,
  open: 0,
  ...o,
});
const waiting = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `W-${i}` })) as unknown as ProjectOverview['waiting'];

const topbar = (o: Parameters<typeof testApp>[0] = {}) =>
  renderIn(testApp(o), createElement(Topbar));
const agentsMenu = (
  rows: ReturnType<typeof agentRows>,
  o: Partial<Parameters<typeof AgentsMenuBody>[0]> = {},
) =>
  renderIn(
    testApp(),
    createElement(AgentsMenuBody, {
      rows,
      canChange: true,
      now: NOW,
      onOpen: () => undefined,
      onActivity: () => undefined,
      onConnect: () => undefined,
      onPerformance: () => undefined,
      ...o,
    }),
  );

describe('the topbar', () => {
  it('holds the search only on the phone: on the desk it is the rail\u2019s', () => {
    expect(topbar()).not.toContain('data-search');
    expect(topbar({ phone: true })).toContain('data-search');
  });

  it('names the project on its pill, with its monogram on the tile', () => {
    setLanguage('es');
    const html = topbar();
    expect(html).toContain('aria-label="Hollowmere, cambiar de proyecto"');
    expect(html).toContain('<span class="tile" aria-hidden="true">Ho</span>');
    // A name longer than the pill is read in its tooltip.
    expect(html).toContain('<span class="nm" title="Hollowmere">Hollowmere</span>');
  });

  it('says what waits in other projects, only when something does', () => {
    setLanguage('es');
    const projects = [
      overview({ id: 'hm', current: true }),
      overview({ id: 'a', waiting: waiting(2) }),
      overview({ id: 'b', waiting: waiting(1) }),
    ];
    const html = topbar({ projects });
    // In the project's button, beside its name, and nowhere else: the bar holds no line of its own,
    // where a notice rises.
    const button = /<button[^>]*class="pill"[\s\S]*?<\/button>/.exec(html)?.[0] ?? '';
    // Said as the others', never a bare number beside this project's name.
    expect(button.replace(/<!-- -->/g, '')).toMatch(
      /class="pelse"[^>]*>\+3<span class="pelse-w"> en otros</,
    );
    expect(button).toMatch(/aria-label="[^"]*3 más te tocan en 2 proyectos/);
    expect(html.replace(button, '')).not.toContain('más te tocan');
    expect(topbar({ projects: [overview({ id: 'hm', current: true })] })).not.toContain(
      'class="pelse"',
    );
  });

  // Field study 3: «1 más te espera en 1 proyecto» was hidden on the phone, and a question of
  // another project waited 20 minutes. The project pill carries the count there.
  it('says on the phone, on the project pill, that something waits in another project', () => {
    setLanguage('es');
    const projects = [
      overview({ id: 'hm', current: true }),
      overview({ id: 'a', waiting: waiting(2) }),
    ];
    const html = topbar({ projects, phone: true });
    expect(html.replace(/<!-- -->/g, '')).toMatch(/class="pelse"[^>]*>\+2</);
    expect(html).toContain('2 más te tocan en 1 proyecto');
    expect(
      topbar({ projects: [overview({ id: 'hm', current: true })], phone: true }),
    ).not.toContain('class="pelse"');
  });

  it('keeps you in Hablar when you switch project', () => {
    const projects = [
      overview({ id: 'hm', current: true }),
      overview({ id: 'other', name: 'Other' }),
    ];
    const here = { id: 'hm', name: 'Hollowmere' } as Parameters<typeof projectRows>[0];
    const stay = projectRows(here, projects, 0, true, '#/hablar').rows.find((r) => !r.current);
    expect(stay?.href).toBe('/p/other/#/hablar');
    const plain = projectRows(here, projects, 0, true).rows.find((r) => !r.current);
    expect(plain?.href).toBe('/p/other/#/');
  });

  it('fills the mark’s o while something is yours, and turns its orbit while an agent works', () => {
    const quiet = topbar({ all: [item({ id: 'A', turn: 'agent' })] });
    expect(quiet).toContain('class="brand"');
    const busy = topbar({
      all: [
        item({ id: 'A', turn: 'human' }),
        item({ id: 'B', turn: 'agent', lease: { holder: 'Scout', expiresAt: inMinutes(20) } }),
      ],
    });
    expect(busy).toContain('class="brand yours working"');
  });

  it('says how many work and who, the halo breathing behind the orbit', () => {
    setLanguage('es');
    const html = topbar({
      agents: [
        agent('Scout', { holding: ['X'], profile: opus }),
        agent('Quill', { profile: opus }),
        agent('Old', { live: false }),
      ],
    });
    expect(html).toContain('<span>1 trabajando</span><span class="ap-who" aria-hidden="true">');
    // Who is at work, not who is only connected.
    expect(html.match(/class="mk"/g)).toHaveLength(1);
    // Its name is what it shows, then what it is (WCAG 2.5.3): no label that hides the words.
    expect(html).not.toMatch(/class="apill"[^>]*aria-label=/);
    expect(html).toContain('<span class="visually-hidden"> · Agentes</span>');
    expect(html).toContain('class="amw pulse"');
    expect(html).toContain('class="orb"');
  });

  // An agent on a long command-line step gave no sign for a while: the pill said «Sin agentes»
  // over a menu that did not list it. Through the real wiring, pill and menu now say the same.
  // R2 (field study 4, design): «sin señal» in warn read as a dead agent when the process was most
  // likely at a long step. The pill and the menu say it softly («sin novedades», the words of «sin
  // novedades hace N min»), in ink, never the warn colour: that is for an item stuck.
  it('says «sin novedades» softly on the pill and in the menu for an agent holding a lease that went silent', () => {
    setLanguage('es');
    const silent = agent('Mender', {
      live: false,
      status: 'silent',
      holding: ['ERR-231'],
      profile: opus,
    });
    const html = topbar({ agents: [silent] });
    expect(html).toContain('<span>1 sin noticias</span>');
    expect(html).not.toContain('sin señal');
    expect(html).not.toContain('Sin agentes');
    // Beside a working agent it is the small grey datum, never in warn.
    const busy = topbar({
      agents: [silent, agent('Scout', { holding: ['X'], profile: opus })],
      all: [item({ id: 'X', turn: 'agent', lease: { holder: 'Scout', expiresAt: inMinutes(20) } })],
    });
    expect(busy).toContain('<small class="wl">1 sin noticias</small>');
    expect(busy).not.toContain('warn-t');
    // A datum to read takes the chips' place.
    expect(busy).not.toContain('ap-who');

    const menu = agentsMenu(agentRows([silent], [], NOW));
    expect(menu).toContain('data-agent="Mender"');
    expect(menu).toContain('ERR-231</b><small>opus · sin novedades</small>');
    expect(menu).not.toContain('sin señal');
    expect(menu).not.toContain('warn');
    expect(menu).not.toContain('Ninguno trabajando');
  });

  // D-n4#F1: the Notes refiner was alive and waiting for notes, and the menu listed only the worker
  // («1 listening») without saying why the refiner was not there: it is no worker, so it has its own
  // line under the workers, with what it is doing.
  it('says that the Notes refiner is there, apart from the workers', () => {
    const rows = agentRows([agent('claude-n4-changes', { waiting: true, profile: opus })], [], NOW);
    const refiner = agent('claude-n4-refiner', {
      role: 'refiner',
      status: 'listening',
      waiting: true,
    });
    const draw = (refiners: Agent[]) => agentsMenu(rows, { refiners });
    const menu = draw([refiner]);
    expect(menu).toContain('Notes refiner: claude-n4-refiner, listening');
    expect(menu).not.toContain('data-agent="claude-n4-refiner"');
    expect(draw([])).not.toContain('Notes refiner');
    setLanguage('es');
    expect(draw([refiner])).toContain('Refinador de Notas: claude-n4-refiner, escuchando');
  });

  it('says how many wait when nobody works, and that one has no profile', () => {
    setLanguage('es');
    const html = topbar({ agents: [agent('Scout', { profile: opus }), agent('Quill')] });
    expect(html).toContain('<span>2 escuchando</span><small class="wl">1 sin perfil</small>');
    expect(html).not.toContain('pulse');
  });

  it('says Sin agentes with nobody connected', () => {
    setLanguage('es');
    expect(topbar({ agents: [] })).toContain('<span>Sin agentes</span>');
  });

  it('quiets and disables the agents pill while the stream is down', () => {
    setLanguage('es');
    const html = topbar({ connection: 'reconnecting', agents: [agent('Scout')] });
    expect(html).toContain('Sin conexión');
    expect(html).toMatch(/class="apill"[^>]*disabled=""/);
  });

  // Field study 7: on the phone the line under the bar said «Sin conexión» (with the hour and
  // Reintentar) and the pill above it said the same: the pill gives way and keeps the agents as they
  // were last known, dimmed. The desk has no such line, so its pill keeps saying it.
  it('gives the pill’s «Sin conexión» to the offline line on the phone, keeping the agents dimmed', () => {
    setLanguage('es');
    const down = {
      connection: 'reconnecting' as const,
      sync: { offline: true, syncedAt: NOW },
      agents: [agent('Scout', { profile: opus, holding: ['X'] })],
      all: [item({ id: 'X', turn: 'agent', lease: { holder: 'Scout', expiresAt: inMinutes(20) } })],
    };
    const phone = topbar({ ...down, phone: true });
    expect(phone).not.toContain('Sin conexión');
    expect(phone).toContain('1 trabajando');
    expect(phone).toMatch(/class="apill"[^>]*data-stale="true"/);
    expect(phone).toMatch(/class="apill"[^>]*disabled=""/);
    // Never before the server has said who is there.
    expect(topbar({ ...down, agents: undefined, phone: true })).not.toContain('apill');
    expect(topbar({ ...down, phone: false })).toContain('Sin conexión');
  });

  // P1-R2-8: the header said «Sin conexión» for the first seconds of every page load.
  it('never says Sin conexión while the page first connects', () => {
    setLanguage('es');
    const waiting = topbar({ connection: 'connecting', agents: undefined });
    expect(waiting).not.toContain('Sin conexión');
    expect(waiting).not.toContain('Sin agentes');
    const known = topbar({ connection: 'connecting', agents: [agent('Scout', { profile: opus })] });
    expect(known).not.toContain('Sin conexión');
    expect(known).toContain('1 escuchando');
    // A stream that cannot open says so, even before the agents are known.
    expect(topbar({ connection: 'reconnecting', agents: undefined })).toContain('Sin conexión');
  });

  it('has no agents pill on a server without presence', () => {
    expect(topbar({ agents: null })).not.toContain('apill');
  });
});

describe('the project menu', () => {
  const projects = [
    overview({ id: 'hm', name: 'Hollowmere', current: true }),
    overview({
      id: 'mirefall',
      name: 'Mirefall',
      waiting: waiting(2),
    }),
    overview({ id: 'quiet', name: 'Quiet', unavailable: 'missing' }),
  ];
  const menu = (phone = false) => {
    setLanguage('es');
    const app = testApp({ projects, phone });
    const { rows, total } = projectRows(
      app.project ?? { id: '', name: '', icon: null },
      projects,
      3,
    );
    return renderIn(
      app,
      createElement(ProjectMenuBody, {
        project: 'Hollowmere',
        rows,
        total,
        onClose: () => undefined,
      }),
    );
  };

  // The number of every project leaves out one that cannot be read: the chip says so, closed.
  it('marks the selector’s chip and names the project it cannot read', () => {
    setLanguage('es');
    const html = topbar({ projects });
    expect(html).toContain('unread-mark');
    expect(html).toMatch(/aria-label="[^"]*No se pudo leer Quiet\./);
  });

  it('leads with every project’s row and its total, then the projects', () => {
    const html = menu();
    expect(html.indexOf('Todo lo que te toca')).toBeLessThan(
      html.indexOf('Estado de los proyectos'),
    );
    expect(html).toContain('en todos los proyectos');
    expect(html).toContain('<span class="visually-hidden">5 te tocan</span>');
  });

  it('ticks the project open now, opens another in this window, keeps an unreadable one inert', () => {
    const html = menu();
    expect(html).toMatch(/class="prow cur"[^>]*aria-current="page"/);
    expect(html).toContain('<span class="visually-hidden">3 te tocan</span>');
    expect(html).not.toContain('<span class="pl">3 te tocan');
    expect(html).toContain('class="tick"');
    expect(html).toContain('<a class="prow" data-i="" href="/p/mirefall/#/">');
    expect(html).not.toContain('_blank');
    expect(html).toMatch(/class="prow inert" data-i="" aria-disabled="true"/);
    expect(html).toContain('No se encontraron sus datos.');
  });

  it('ends with the project’s settings and how to start another', () => {
    const html = menu();
    expect(html).toContain('configuración de Hollowmere');
    expect(html).toContain('proyecto nuevo: <code>otea init</code> en un repo');
  });

  it('ends the list with Agregar un proyecto on the computer, and the phone says where it is done', () => {
    const desk = menu();
    const phone = menu(true);

    expect(desk).toMatch(/class="prow add"[\s\S]*Agregar un proyecto/);
    expect(desk.indexOf('Agregar un proyecto')).toBeGreaterThan(desk.indexOf('Mirefall'));
    expect(desk.indexOf('Agregar un proyecto')).toBeLessThan(
      desk.indexOf('configuración de Hollowmere'),
    );
    expect(phone).not.toContain('Agregar un proyecto');
    expect(phone).toContain('Agregar y borrar proyectos se hace desde el equipo.');
  });

  it('leaves the settings out on the phone: they are on the computer', () => {
    const html = menu(true);
    expect(html).not.toContain('configuración de Hollowmere');
    expect(html).toContain('proyecto nuevo: <code>otea init</code> en un repo');
  });
});

describe('the agents menu', () => {
  const items = [
    item({
      id: 'ERR-231',
      title: 'Huecos en la colisión',
      turn: 'agent',
      lease: { holder: 'Scout', expiresAt: inMinutes(30) },
    }),
    item({
      id: 'CRE-44',
      title: 'Tortuga musgosa',
      turn: 'agent',
      expiredLease: { holder: 'Kiln', expiresAt: ago(12), session: 'closed' },
    }),
  ];
  const agents = [
    agent('Scout', {
      harness: 'Claude Code',
      holding: ['ERR-231'],
      profile: opus,
      profileConfirmed: true,
      profileChangedAt: ago(20),
    }),
    agent('Quill'),
    agent('Kiln', {
      harness: 'cli',
      live: false,
      lastSeen: ago(12),
      profile: opus,
      profileConfirmed: false,
    }),
  ];
  const menu = () => {
    setLanguage('es');
    return agentsMenu(agentRows(agents, items, NOW));
  };

  // A lease alone connects no agent (#477): a listener heard, or an otea call within 150 s.
  it('counts no agent for a lease alone', () => {
    const holder = agent('Mender', { holding: ['ERR-231'], live: false, lastSeen: ago(4) });
    expect(pillSummary('live', agentRows([holder], items, NOW))).toEqual({ kind: 'none' });
  });

  it('heads each row with the item the agent is on, since when, and what it does', () => {
    expect(menu()).toMatch(
      /<b><span class="visually-hidden">Scout: <\/span>Huecos en la colisión<\/b><time>[^<]+<\/time><small>opus · trabajando<\/small>/,
    );
  });

  it('says a long step in the agent’s own words, and your turn in your colour', () => {
    setLanguage('es');
    const busy = [
      item({
        id: 'CRI-1',
        title: 'Tortuga',
        turn: 'agent',
        lease: { holder: 'Scout', expiresAt: inMinutes(30) },
        notice: { doing: 'corre los tests', at: ago(3), until: inMinutes(20) },
      }),
      item({
        id: 'CRI-2',
        title: 'Logs',
        lease: { holder: 'Kiln', expiresAt: inMinutes(30) },
        asks: { question: 1, by: 'Kiln', text: '¿Liso?', at: ago(5) },
      }),
    ];
    const html = agentsMenu(
      agentRows(
        [
          agent('Scout', { holding: ['CRI-1'], profile: opus }),
          agent('Kiln', { holding: ['CRI-2'], status: 'connected', profile: opus }),
        ],
        busy,
        NOW,
      ),
    );
    expect(html).toContain('<small>opus · corre los tests</small>');
    expect(html).toContain('<small data-tone="you">Espera tu respuesta</small>');
  });

  // The assistant is not one of the agents: with none, the menu says who would start them, as far
  // as the project lets it.
  it('says who starts agents when there are none, by what the assistant may launch', () => {
    setLanguage('es');
    const none = (mode: 'yes' | 'ask' | 'no') =>
      agentsMenu([], { assistant: 'listening', limit: { mode, max: 3 } });
    expect(none('yes')).toContain('Tu asistente los lanza cuando hay tareas.');
    expect(none('ask')).toContain('Tu asistente te pregunta antes de lanzarlos.');
    expect(none('no')).toContain('Tu asistente no lanza ninguno: los abres tú.');
    expect(agentsMenu([])).toContain('Todavía no hay agentes conectados.');
    // Where it starts them, connecting one is the second way, and says so.
    for (const mode of ['yes', 'ask'] as const) {
      expect(none(mode)).toContain('>Conectar uno a mano</button>');
    }
    expect(none('no')).toContain('>Conectar otro</button>');
    expect(agentsMenu([])).toContain('>Conectar otro</button>');
  });

  it('says at the foot how many may work at once, changed only by who may', () => {
    setLanguage('es');
    const foot = (o: Partial<Parameters<typeof AgentsMenuBody>[0]>) => agentsMenu([], o);
    const limit = { mode: 'yes' as const, max: 3 };
    expect(foot({ limit })).toContain('Hasta 3 a la vez');
    expect(foot({ limit })).toContain('aria-label="Uno menos"');
    expect(foot({ limit, canChange: false })).not.toContain('aria-label="Uno menos"');
    // It launches none: no maximum to speak of. And none is said before the server says.
    expect(foot({ limit: { mode: 'no', max: 3 } })).not.toContain('a la vez');
    expect(foot({})).not.toContain('a la vez');
  });

  // Connected by hand and out of its wait, the assistant starts nobody: the menu does not say it
  // will, and offers connecting one as the way there is.
  it('promises no agent from an assistant that does not listen', () => {
    const html = agentsMenu([], { assistant: 'connected', starter: 'idle' });

    expect(html).toContain('Your assistant is not listening now, so it starts none');
    expect(html).not.toContain('Connect one by hand');
  });

  // P5-F12: an agent that handed off and is not in otea wait is connected, a calm state; its row
  // was lit in the warning tone as if something failed.
  it('says an agent that is connected but not waiting calmly, not in warn', () => {
    setLanguage('es');
    const rows = agentRows(
      [agent('Quill', { status: 'connected', waiting: false, profile: opus })],
      items,
      NOW,
    );
    const html = agentsMenu(rows);
    // One plain statement, never «no escucha» and never in warn.
    expect(html).toContain(
      '<small>opus · conectado · libre; verá lo nuevo cuando vuelva a esperar</small>',
    );
    expect(html).not.toContain('no escucha');
  });

  it('says of an agent with no profile why it takes no step', () => {
    expect(menu()).toContain('<small>no toma pasos hasta declarar modelo y esfuerzo</small>');
  });

  // P6-F1: a lease that ran out leaves the agent away, the server's word for it: «ausente».
  it('warns of an agent away on its expired lease, in the word the server gives', () => {
    const html = menu();
    expect(html).toMatch(/<small data-tone="warn">opus · ausente desde \d\d:\d\d<\/small>/);
    expect(html).not.toContain('sin señal');
  });

  // Review of #605: the lease on CRE-44 ran out, but Kiln is connected and may still be at work on it
  // (lease-take.ts): its row said «escuchando · libre desde…» beside Reasignar.
  it('names the stuck item of a connected agent whose lease ran out, never «libre» or «sin señal»', () => {
    setLanguage('es');
    const connected = agent('Kiln', { status: 'connected', waiting: false, profile: opus });
    const html = agentsMenu(agentRows([connected], items, NOW));
    expect(html).toContain(
      'Tortuga musgosa</b><small>opus · conectado · se acabó su tiempo en CRE-44</small>',
    );
    expect(html).not.toContain('libre');
    expect(html).not.toContain('sin señal');
    const listening = { ...connected, status: 'listening' as const, waiting: true };
    expect(agentsMenu(agentRows([listening], items, NOW))).toContain(
      'opus · escuchando · se acabó su tiempo en CRE-44</small>',
    );
    setLanguage('en');
    expect(agentsMenu(agentRows([connected], items, NOW))).toContain(
      'connected · its lease on CRE-44 ran out',
    );
  });

  it('opens the agent’s sheet from its whole row', () => {
    expect(menu()).toMatch(/<button type="button" class="arow" data-i="" data-agent="Scout"/);
  });

  it('ends with the activity, the performance and how to connect another', () => {
    expect(menu()).toMatch(
      />Actividad<\/button>.*>Rendimiento<\/button>.*>Conectar otro<\/button>/,
    );
  });
});
