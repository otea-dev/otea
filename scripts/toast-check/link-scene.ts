import type { AssistantLink, LiveEvent } from '../../src/core/assistant-link.ts';
import type { App } from '../../ui/src/app/context.tsx';
import type { Message } from '../../ui/src/conversation.ts';
import { type Live, liveAfter, setLive } from '../../ui/src/live.ts';
import { NOW, setThread, version } from './scenes.ts';

// The conversation where Otea holds the assistant (`?link=<state>`, link-talk-check.mjs): its
// connection, a thread, and hooks to say what the live stream would. Not part of the product.

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const EFFORTS = ['low', 'medium', 'high', 'max'];
const READY: AssistantLink = {
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  state: 'ready',
  models: [
    { id: 'opus', name: 'Opus 5.6', about: 'El más capaz, y el que más gasta', efforts: EFFORTS },
    { id: 'sonnet', name: 'Sonnet 5.6', about: 'Equilibrado, para casi todo', efforts: EFFORTS },
    { id: 'haiku', name: 'Haiku 5.5', about: 'Rápido y barato, para consultas', efforts: [] },
  ],
  model: 'sonnet',
  effort: 'medium',
  permission: 'auto',
  permissions: ['ask', 'edits', 'auto', 'full'],
};

const failed = (kind: NonNullable<AssistantLink['failure']>['kind'], said?: string) => ({
  ...READY,
  state: 'failed' as const,
  failure: { kind, at: ago(1), ...(said ? { said } : {}) },
});

const LINKS: Record<string, AssistantLink> = {
  rest: READY,
  write: { ...READY, state: 'working' },
  ask: {
    ...READY,
    state: 'working',
    asks: [{ id: 'a1', what: 'npm run logs:clean -- --before 2026-11-01', since: ago(1) }],
  },
  stop: READY,
  later: { ...READY, state: 'working', permission: 'ask', later: true },
  elsewhere: { ...READY, elsewhere: true },
  md: READY,
  none: { ...READY, state: 'resting' },
  fail: failed('ended'),
  workers: { ...failed('ended'), workers: 2 },
  refused: failed('refused', 'You have reached your weekly limit. It resets on Friday.'),
};

export const WORDS =
  'Ya miré los dos cambios. Los timeouts quedan en un solo archivo y los logs de depuración se van de estos lugares:\n\n| Archivo | Logs |\n| --- | ---: |\n| `cola.ts` | 7 |\n| `reparto.ts` | 4 |\n| `webhook.ts` | 2 |';

const LONG = [
  'Quedó así: los timeouts salen de un solo archivo y cada servicio lo lee al arrancar.',
  '',
  '## Qué cambió',
  '',
  '- `config/timeouts.ts` es el único lugar con valores.',
  '- Los cuatro servicios lo importan; CAM-1 tiene el detalle.',
  '- **Nada** cambió de valor: el diff solo mueve líneas.',
  '',
  '```ts',
  'export const timeouts = { pagos: 8_000, reparto: 5_000, webhook: 3_000, cola: 30_000 };',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  C[config/timeouts.ts] --> P[pagos]',
  '  C --> R[reparto]',
  '  C --> W[webhook]',
  '```',
  '',
  '![La pantalla de estado](docs/estado.png)',
  '',
  'La guía está en https://example.com/timeouts y ninguna imagen de fuera se carga: ![x](https://example.com/x.png)',
].join('\n');

type Line = Partial<Message> & { id: number; author: Message['author'] };

const BEFORE: Line[] = [
  { id: 1, author: 'assistant', text: 'Hecho: los dos tests pasan.', at: ago(70) },
  {
    id: 2,
    author: 'person',
    text: 'Y los timeouts, ¿los dejamos en un solo lugar?',
    at: ago(55),
  },
  {
    id: 3,
    author: 'assistant',
    text: 'Conviene juntarlos: hoy están repetidos en cuatro archivos.',
    replyTo: 2,
    root: 2,
    at: ago(50),
  },
  {
    id: 4,
    author: 'person',
    text: 'Bien, hazlo. Y limpia también los logs de depuración.',
    at: ago(2),
  },
];

const reply = (id: number, text: string, more: Partial<Message> = {}): Line => ({
  id,
  author: 'assistant',
  text,
  replyTo: 4,
  root: 4,
  at: ago(0),
  ...more,
});

const AFTER: Record<string, Line[]> = {
  rest: [
    reply(
      5,
      'Las dos cosas están listas. Los timeouts te esperan para revisar; los logs ya entraron.',
    ),
  ],
  fail: [],
  none: [],
  stop: [
    reply(
      5,
      'El agente de los logs quiso reescribir el historial de main y el modo auto lo frenó. ¿Cómo seguimos?',
      { options: ['Que los quite en un commit nuevo', 'Lo hago yo a mano'], recommended: 1 },
    ),
  ],
  md: [reply(5, LONG)],
};

type Hooks = {
  liveSay: (event: LiveEvent) => void;
  record: (id: number, text: string) => void;
};

export function linkScene(kind: string | null): () => Partial<App> {
  const link = kind === null ? undefined : LINKS[kind];
  if (kind === null || link === undefined) return () => ({});
  const answered = AFTER[kind] ?? [];
  // with the connection lost the last message still waits to be read
  const thread: Line[] = [
    ...BEFORE.map((line) =>
      line.id === 4 && answered.length === 0 ? { ...line, delivery: 'pending' as const } : line,
    ),
    ...answered,
  ];
  setThread(thread);
  let live: Live = { turn: null };
  const hooks = window as unknown as Hooks;
  hooks.liveSay = (event) => {
    live = liveAfter(live, event);
    setLive(live);
  };
  hooks.record = (id, text) => setThread([...thread, reply(id, text)]);
  // nothing waits and the phone is paired, so the thread has the page
  return () => ({
    assistantLink: link,
    version: version(),
    pending: { count: 0, entries: [], blocks: [], queues: [], assistant: null },
    phoneOffer: { paired: true },
  });
}
