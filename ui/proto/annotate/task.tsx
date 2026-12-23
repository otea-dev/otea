// The task's page of the prototype: the real ItemSheet (PhoneItem on a phone) over a sample item,
// with a stand-in for the calls it makes. The item and its board are what a throwaway desk answered
// (virtual:anotar); what is attached and marked lives in this page and goes nowhere.

import data from 'virtual:anotar';
import { useState, useSyncExternalStore } from 'react';
import type { MarksInput } from '../../../src/core/marks.ts';
import { AppTestProvider } from '../../src/app/context.tsx';
import { StoredMarkHost } from '../../src/components/mark/StoredMarkHost.tsx';
import { EvidenceFiles } from '../../src/evidence-files.ts';
import { testApp } from '../../src/shell/test-app.ts';
import type { AgentPresence, CollectionView, Evidence, ItemView } from '../../src/types.ts';
import { ItemSheet } from '../../src/views/detail/ItemSheet.tsx';

const recorded = (data.task ?? {}) as Record<string, unknown>;
const ITEM = '/api/items/PEN-1';
const WORKER = 'luna';
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const files = new Map<number, string>();
const watchers = new Set<() => void>();
let next = 1;

const agents = () => {
  const said = recorded['/api/agents'] as { agents: AgentPresence[] } | undefined;
  return (said?.agents ?? []).map((agent) => ({
    ...agent,
    lastSeen: soon(0),
    actedAt: soon(0),
    connectedAt: soon(-5),
  }));
};

const start = (): ItemView | null => {
  const item = recorded[ITEM] as ItemView | undefined;
  if (!item) return null;
  return {
    ...item,
    createdAt: soon(-4),
    updatedAt: soon(-2),
    lease: { holder: WORKER, expiresAt: soon(14) },
    events: [],
    evidence: [],
  };
};
let item = start();

const put = (evidence: Evidence[]) => {
  if (!item) return;
  item = { ...item, evidence, updatedAt: soon(0) };
  for (const listener of watchers) listener();
};

function store(name: string, type: string, size: number, url: string): Evidence {
  const id = next++;
  files.set(id, url);
  return {
    id,
    itemId: 'PEN-1',
    role: 'single',
    module: null,
    kind: 'image',
    filename: name,
    contentType: type,
    size,
    sha256: String(id).padStart(64, '0'),
    caption: null,
    createdAt: soon(0),
    actor: { kind: 'human', name: 'human' },
    channel: 'ui',
    markable: true,
  };
}

// The samples, already on the item: what the phone's page starts with, as it has no «Adjuntar».
export function seedSamples(): void {
  put([
    ...(item?.evidence ?? []),
    ...data.samples.map((sample) =>
      store(sample.name, 'image/png', Math.round((sample.url.length * 3) / 4), sample.url),
    ),
  ]);
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// The answer to a call of the task's page; undefined: not one of them.
export async function taskFetch(
  url: string,
  init: RequestInit | undefined,
  real: typeof fetch,
): Promise<Response | undefined> {
  const path = url.slice(url.indexOf('/api/')).split('?')[0] ?? '';
  const file = /^\/api\/evidence\/(\d+)\/file$/.exec(path);
  if (file) {
    const at = files.get(Number(file[1]));
    return at ? real(at) : json({}, 404);
  }
  if (init?.method === 'POST') {
    if (path === `${ITEM}/evidence` && init.body instanceof FormData) {
      const added = (init.body.getAll('file') as File[]).map((f) =>
        store(f.name, f.type, f.size, URL.createObjectURL(f)),
      );
      put([...(item?.evidence ?? []), ...added]);
      return json({});
    }
    const marked = /^\/api\/items\/PEN-1\/evidence\/(\d+)\/marks$/.exec(path);
    if (marked) {
      const { marks, version } = JSON.parse(String(init.body)) as {
        marks: MarksInput | null;
        version: number;
      };
      const id = Number(marked[1]);
      let kept: Evidence | undefined;
      put(
        (item?.evidence ?? []).map((entry) => {
          if (entry.id !== id) return entry;
          const { marks: _, marksSeen: __, ...bare } = entry;
          kept = {
            ...bare,
            marksVersion: version + 1,
            ...(marks
              ? {
                  marks: {
                    ...marks,
                    over: true,
                    marks: marks.marks.map((m, at) => ({ ...m, n: at + 1 })),
                  },
                  marksSeen: { state: 'next' as const, agent: WORKER },
                }
              : {}),
          };
          return kept;
        }),
      );
      return json(kept ?? {});
    }
    if (path === `${ITEM}/opened`) return json({ evidence: [] });
    return undefined;
  }
  if (path === `${ITEM}/opened`) return json({ evidence: [] });
  if (path === ITEM) return json(item);
  if (path === '/api/agents') return json({ agents: agents() });
  if (path in recorded) return json(recorded[path]);
  return undefined;
}

export function Task({ phone }: { phone: boolean }) {
  const now = useSyncExternalStore(
    (listener) => {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    () => item,
  );
  const [started] = useState(() => Date.now());
  if (!now) return null;
  const collections = (recorded['/api/collections'] ?? []) as CollectionView[];
  const app = testApp({
    phone,
    now: Math.max(Date.now(), started),
    project: { id: 'anotar-proto', name: 'Harbor', icon: null },
    route: { view: 'toca', item: 'PEN-1' },
    collections: Array.isArray(collections) ? collections : [],
    all: [now],
    agents: agents(),
  });
  return (
    <AppTestProvider value={app}>
      <EvidenceFiles.Provider value={(entry) => files.get(entry.id) ?? ''}>
        <div className="px-sheet">
          <article className="sheet full">
            <div className="sheet-in">
              <ItemSheet
                item={now}
                full
                nav={{ prev: false, next: false }}
                onNav={() => undefined}
                onFull={() => undefined}
                onClose={() => undefined}
              />
            </div>
          </article>
        </div>
      </EvidenceFiles.Provider>
      {/* The editor of a stored picture stands outside the item, as in the app. */}
      <StoredMarkHost />
    </AppTestProvider>
  );
}
