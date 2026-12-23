// The data of the `link-*` scenes (link-shell-check.mjs): the assistant's connection in each of its
// states, over one of the harness's own scenes.

import type {
  AssistantLink,
  ContractStep,
  HarnessCheck,
  HarnessFound,
} from '../../src/core/assistant-link.ts';
import { CONTRACT_STEPS } from '../../src/core/assistant-link.ts';
import type { App } from '../../ui/src/app/context.tsx';
import { NOW } from './scenes.ts';

const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

const check = (version: string, o: Partial<Record<ContractStep, 'missing' | 'broken'>> = {}) =>
  ({
    version,
    at: at(-60),
    kind: 'full',
    steps: CONTRACT_STEPS.map((step) => ({ step, result: o[step] ?? 'ok' })),
  }) satisfies HarnessCheck;

const found = (claude: HarnessCheck, installed = true): HarnessFound[] => [
  {
    id: 'claude',
    name: 'Claude Code',
    installed: true,
    version: claude.version,
    check: claude,
    brings: ['.claude/settings.json', '.mcp.json'],
  },
  {
    id: 'codex',
    name: 'Codex',
    installed,
    version: '0.172.0',
    untried: true,
    writesHome: true,
  },
  {
    id: 'agy',
    name: 'Antigravity',
    installed,
    version: '1.6.2',
    check: check('1.6.2', { plan: 'missing' }),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    installed,
    ownPermissions: true,
    ...(installed
      ? { version: '2.4.5', check: check('2.4.5', { plan: 'missing', auto: 'missing' }) }
      : { site: 'https://opencode.ai' }),
  },
];

const held = (used: number, o: Partial<AssistantLink> = {}): AssistantLink => ({
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  version: '2.1.356',
  state: 'ready',
  plan: {
    windows: [
      { minutes: 7 * 24 * 60, percent: used, resetsAt: at(3 * 24 * 60) },
      { minutes: 300, percent: 18, resetsAt: at(210) },
    ],
  },
  ...o,
});

const SETTINGS: Record<string, { link: AssistantLink; claude: HarnessCheck }> = {
  'link-set-ok': { link: held(62), claude: check('2.1.356') },
  'link-set-changed': {
    link: held(62, { version: '2.1.402' }),
    claude: check('2.1.402', { plan: 'broken' }),
  },
  'link-set-broken': {
    link: held(62, { version: '2.1.402' }),
    claude: check('2.1.402', { talk: 'broken' }),
  },
  'link-set-out': {
    link: held(62, { state: 'failed', failure: { kind: 'signed-out', at: at(-2) } }),
    claude: check('2.1.356'),
  },
  // A command of the person's own: no plan is known of it.
  'link-set-custom': {
    link: {
      mode: 'direct',
      chosen: true,
      harness: 'custom',
      harnessName: 'goose',
      version: '1.2.0',
      state: 'ready',
    },
    claude: check('2.1.356'),
  },
  'link-set-elsewhere': { link: held(62, { elsewhere: true }), claude: check('2.1.356') },
  'link-set-workers': { link: held(62, { workers: 2 }), claude: check('2.1.356') },
  'link-set-hand': {
    link: { mode: 'manual', chosen: true, harness: 'claude', harnessName: 'Claude Code' },
    claude: check('2.1.356'),
  },
};

const worker = (name: string, item: string, model: string) => ({
  name,
  harness: 'claude-code',
  holding: [item],
  live: true,
  status: 'working',
  lastSeen: at(-1),
  profile: { harness: 'claude-code', model, effort: 'high', family: 'claude' },
});

function atWork(base: Partial<App>): Partial<App> {
  const doing: Record<string, string> = { 'CAM-1': 'edita cola.ts', 'CAM-2': 'corre los tests' };
  const all = (base.all ?? []).map((item, i) => {
    const does = doing[item.id];
    if (!does) return item;
    return {
      ...item,
      turn: 'agent' as const,
      // With no claim in the feed (atWork empties it), how long it has held the item is read from this.
      updatedAt: at(-7),
      lease: { holder: i ? 'kilo-logs' : 'kitop-cambios', expiresAt: at(30) },
      notice: { doing: does, at: at(-7), until: at(30) },
    };
  });
  return {
    all,
    feed: [],
    items: { status: 'ready', value: all },
    agents: [
      worker('kitop-cambios', 'CAM-1', 'Sonnet 5.6'),
      worker('kilo-logs', 'CAM-2', 'Haiku 5.5'),
    ] as unknown as App['agents'],
  };
}

export type LinkScene = {
  // The harness's own scene it stands on.
  over: string;
  app: (base: Partial<App>) => Partial<App>;
  harnesses: HarnessFound[];
};

// A paired phone is not the signed-in desk: it may not change how the assistant is connected.
const asServed = (scene: LinkScene): LinkScene => ({
  ...scene,
  app: (base) => ({
    ...scene.app(base),
    ...(base.phone
      ? { session: { canWrite: true, canConfigure: false, canManageDevices: false } }
      : {}),
  }),
});

export function linkShellScene(name: string): LinkScene | null {
  const scene = stateOf(name);
  return scene && asServed(scene);
}

function stateOf(name: string): LinkScene | null {
  if (!name.startsWith('link-')) return null;
  const limit = { mode: 'yes' as const, max: 3 };
  const settings = SETTINGS[name];
  if (settings) {
    return {
      over: 'settings',
      app: () => ({ assistantLink: settings.link, agentsLimit: limit, agents: [] }),
      harnesses: found(settings.claude),
    };
  }
  if (name === 'link-none') {
    return {
      over: 'hablar-none',
      app: () => ({ assistantLink: { mode: 'manual', chosen: false }, agentsLimit: limit }),
      harnesses: found(check('2.1.356')),
    };
  }
  const link = held(name === 'link-low' ? 92 : 62);
  return {
    over: 'toca',
    app: (base) => ({
      assistantLink: link,
      agentsLimit: limit,
      ...(name === 'link-work' ? atWork(base) : { agents: [] }),
    }),
    harnesses: found(check('2.1.356')),
  };
}

// The routes these scenes add to the harness's fetch.
export function installLinkFetch(scene: LinkScene): void {
  const served = window.fetch;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, location.href).pathname;
    if (path.endsWith('/assistant/harnesses')) return json({ harnesses: scene.harnesses });
    // Trying one before it is saved: nobody is signed in to Codex here, the others answer.
    if (path.endsWith('/assistant/link/check')) {
      const { harness } = JSON.parse(String(init?.body)) as { harness: string };
      await new Promise((done) => setTimeout(done, 400));
      if (harness === 'codex')
        return new Response(
          JSON.stringify({ error: { code: 'harness_failed', message: 'signed-out: log in' } }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      return json({ check: { ...check('1.6.2'), kind: 'quick' } });
    }
    if (path.endsWith('/project/settings') && (init?.method ?? 'GET') === 'GET') {
      const answer = await served(input, init);
      return json({ ...(await answer.json()), assistantAgents: 'yes' });
    }
    return served(input, init);
  };
}
