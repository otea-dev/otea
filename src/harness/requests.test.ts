import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { HarnessId, Permission } from '../core/assistant-link.ts';
import { acp } from './acp.ts';
import { claude } from './claude.ts';
import { codex } from './codex.ts';
import recorded from './fake/requests.json' with { type: 'json' };
import type { HarnessConnection, HarnessEvent } from './types.ts';

// What a request for permission shows the person, over what the real programs wrote when they asked
// (scripts/harness/requests.mjs records it): all that a yes would allow is there, and what Otea does
// not know of a request is shown and never answered by itself.

// biome-ignore lint/suspicious/noExplicitAny: a program's lines
type Line = any;
type Asked = { harness: string; version: string; name: string; lines: Line[] };
const REQUESTS: Asked[] = recorded;
const PROGRAMS = { claude, codex, opencode: acp, agy: acp } as const;
type Program = keyof typeof PROGRAMS & HarnessId;

const FAKE = fileURLToPath(new URL('./fake/testing-harness.ts', import.meta.url));
const place = mkdtempSync(join(tmpdir(), 'otea-requests-test-')).replaceAll('\\', '/');
const open: HarnessConnection[] = [];
afterAll(async () => {
  await Promise.all(open.map((each) => each.close()));
  rmSync(place, { recursive: true, force: true, maxRetries: 10 });
});

// Shows each request to the connector as its program would, all in one turn, and answers no: what the
// person would read of each (`undefined` when Otea answered it by itself), why, and what was done.
async function shown(
  program: Program,
  requests: Line[][],
  allowed: string[],
  permission: Permission = 'ask',
  lang: 'en' | 'es' = 'en',
) {
  const kind = program === 'claude' || program === 'codex' ? program : 'acp';
  const events: HarnessEvent[] = [];
  let over = () => {};
  const done = new Promise<void>((yes) => {
    over = yes;
  });
  const connection = PROGRAMS[program]({
    command: process.execPath,
    prefix: ['--disable-warning=ExperimentalWarning', FAKE, kind, 'ok'],
    cwd: place,
    env: process.env,
    instructions: '',
    allowed,
    writable: [],
    permission,
    lang,
    onEvent: (event) => {
      events.push(event);
      if (event.type === 'ask') connection.answer(event.id, false);
      if (event.type === 'done' || event.type === 'ended') over();
    },
  });
  open.push(connection);
  await connection.start();
  // Each with names of its own, and in the session and the folder of this test.
  const lines = requests.map((each, n) => {
    const last = each.at(-1);
    const call = last.params?.toolCall?.toolCallId ?? last.params?.itemId;
    const text = JSON.stringify(each)
      .replaceAll('"/project', `"${place}`)
      .replaceAll(': /project', `: ${place}`);
    const own: Line[] = JSON.parse(call ? text.replaceAll(call, `${call}-${n}`) : text);
    for (const line of own) if (line.params?.sessionId) line.params.sessionId = 's1';
    own.at(-1)[kind === 'claude' ? 'request_id' : 'id'] = `r${n}`;
    return own;
  });
  connection.send(`replay ${JSON.stringify(lines)}`);
  await done;
  const last = events.at(-1);
  const did = (last?.type === 'done' ? last.text : '').split(',');
  await connection.close();
  return requests.map((_, n) => {
    const ask = events.find((each) => each.type === 'ask' && each.id === `r${n}`);
    return {
      what: ask?.type === 'ask' ? ask.what.replaceAll(place, '/project') : undefined,
      why: ask?.type === 'ask' ? ask.why : undefined,
      did: did[n],
    };
  });
}

const of = (program: string) => REQUESTS.filter((each) => each.harness === program);
const linesOf = (requests: Asked[]) => requests.map((each) => each.lines);

const ONE = '+ one';
const LOOSE = '(Codex may run it outside its sandbox)';
const READS: Record<Program, Record<string, string[]>> = {
  agy: {
    command: [
      'Run: mkdir made-too',
      '{"CommandLine":"mkdir made-too","WaitMsBeforeAsync":5000,"toolSummary":"Create made-too directory"}',
    ],
  },
  claude: {
    command: ['npm run deploy'],
    'command, in the background': ['{"run_in_background":true}', 'npm start'],
    'command, outside its sandbox': ['(outside its sandbox)', 'npm run deploy'],
    'new file': ['Write: /project/new.txt', ONE, '+ two'],
    'file outside': ['Write: /outside/new.txt', ONE],
    edit: ['Edit: /project/kept.txt', '{"replace_all":true}', '- kept', '+ changed'],
    'read outside': ['Read: /outside/kept.txt'],
    network: ['WebFetch: https://example.com/a?b=c', '{"prompt":"What is it?"}'],
    search: ['WebSearch: otea', '{"allowed_domains":["example.com"]}'],
    'external tool': ['mcp__db__run', '{"command":"drop","target":"users"}'],
    notebook: ['NotebookEdit: /project/kept.ipynb', '{"cell_id":"a"}', '+ print(2)'],
  },
  codex: {
    'own command': [LOOSE, 'otea list'],
    command: [LOOSE, 'npm run deploy'],
    'command, outside its sandbox': [LOOSE, 'npm run deploy'],
    'command, in another folder': ['In: /outside', LOOSE, 'npm run deploy'],
    'new file': ['Write: /project/new.txt', ONE, '+ two'],
    'file outside': ['Write: /outside/new.txt', ONE],
    edit: ['Edit: /project/kept.txt', '@@ -1 +1 @@', '-kept', '+changed'],
    delete: ['Delete: /project/kept.txt'],
    move: [
      'Move and edit: /project/kept.txt → /project/moved.txt',
      '@@ -1 +1 @@',
      '-kept',
      '+changed',
    ],
    'move alone': ['Move: /project/kept.txt → /project/moved.txt'],
    'several at once': [
      'Delete: /project/kept.txt',
      'Write: /project/new.txt',
      'Edit: /project/other.txt',
      '/project/new.txt:',
      ONE,
      '/project/other.txt:',
      '@@ -1 +1 @@',
      '-other',
      '+changed',
    ],
    'wider permissions': [
      'Permissions: {"network":{"enabled":true},"fileSystem":{"read":null,"write":["/outside"],"entries":[{"path":{"type":"path","path":"/outside"},"access":"write"}]}}',
    ],
    'external tool': ['db.run', '{"command":"drop","target":"users"}'],
  },
  opencode: {
    'own command': ['otea list'],
    command: ['npm run deploy'],
    'command, in another folder': ['{"workdir":"/outside"}', 'npm run deploy'],
    'new file': ['Edit (write): /project/new.txt', ONE, '+ two'],
    'file outside': ['Edit (write): /outside/new.txt', ONE],
    edit: ['Edit: /project/kept.txt', '- kept', '+ changed'],
    'read outside': ['Read: /outside/kept.txt'],
    network: ['Fetch (webfetch): https://example.com/a?b=c', '{"format":"text"}'],
    'external tool': ['db_run', '{"command":"drop","target":"users"}'],
  },
};

// What a request says that is not shown, because a yes does the same whatever it says: the names of
// things, the agent's own words for them, the answers it offers, and what is told in another way.
const NOT_SHOWN: Record<Program, RegExp> = {
  claude:
    /^(subtype|tool_use_id|display_name|description|permission_suggestions|decision_reason_type|mcp_server|input\.description)\b/,
  codex:
    /^(threadId|turnId|itemId|startedAtMs|availableDecisions|commandActions|proposedExecpolicyAmendment|mode|message|_meta\.(codex_approval_kind|persist|tool_description|tool_params_display))\b/,
  opencode: /^(sessionId|options|toolCall\.(toolCallId|status|rawInput\.description))\b/,
  agy: /^(sessionId|options|toolCall\.(sessionUpdate|toolCallId|status))\b/,
};

type Keys = (string | number)[];
type Leaf = { path: string; keys: Keys; value: unknown };

const at = (lines: Line, keys: Keys): Line => keys.reduce((from: Line, key) => from[key], lines);

const changed = (lines: Line[], keys: Keys, change: (holder: Line, key: string) => void) => {
  const copy = structuredClone(lines);
  change(at(copy, keys.slice(0, -1)), keys.at(-1) as string);
  return copy;
};

// Where the lines say what is asked: the request and, for Codex, the files told before it.
const places = (program: Program, lines: Line[]): Keys[] => [
  [lines.length - 1, program === 'claude' ? 'request' : 'params'],
  ...lines.flatMap((line, n) =>
    line.params?.item?.changes ? [[n, 'params', 'item', 'changes']] : [],
  ),
];

// Every value and every group of values below a place.
function below(lines: Line[], from: Keys) {
  const leaves: Leaf[] = [];
  const groups: Keys[] = [];
  const walk = (keys: Keys) => {
    const value = at(lines, keys);
    if (value === null || typeof value !== 'object') {
      const path = keys.slice(from.length).filter((key) => typeof key === 'string');
      leaves.push({ path: path.join('.'), keys, value });
      return;
    }
    if (!Array.isArray(value)) groups.push(keys);
    for (const key of Object.keys(value)) walk([...keys, Array.isArray(value) ? Number(key) : key]);
  };
  walk(from);
  return { leaves, groups };
}

describe.each(Object.keys(PROGRAMS) as Program[])('a request of %s', (program) => {
  const requests = of(program);

  it('says all that a yes would allow, and nothing is done without one', async () => {
    const all = await shown(program, linesOf(requests), []);
    expect(Object.fromEntries(requests.map(({ name }, n) => [name, all[n]?.what]))).toEqual(
      Object.fromEntries(Object.entries(READS[program]).map(([name, is]) => [name, is.join('\n')])),
    );
    for (const { did } of all) expect(did).toBe('not run');
  });

  it('shows every value it holds, but for those that change nothing', async () => {
    const tried = requests.flatMap(({ name, lines }) =>
      places(program, lines).flatMap((from) =>
        below(lines, from)
          .leaves.filter(({ path, keys, value }) => {
            if (typeof value === 'boolean' || NOT_SHOWN[program].test(path)) return false;
            // Of a file that goes, its text; of a command, the title the agent gives it.
            const { kind } = at(lines, keys.slice(0, -1));
            return (
              !(path === 'diff' && kind.type === 'delete') &&
              !(path === 'toolCall.title' && kind === 'execute' && program !== 'agy')
            );
          })
          .map(({ path, keys }) => ({ name, path, lines, keys })),
      ),
    );
    expect(tried.length).toBeGreaterThan(3);
    const all = await shown(
      program,
      tried.map(({ lines, keys }, n) =>
        changed(lines, keys, (holder, key) => {
          holder[key] = `marea-${n}-`;
        }),
      ),
      [],
    );
    const hidden = tried.filter(
      (_, n) => !`${all[n]?.what}\n${all[n]?.why}`.includes(`marea-${n}-`),
    );
    expect(hidden.map(({ name, path }) => `${name}: ${path}`)).toEqual([]);
  });

  it('shows what Otea does not know of it, and never answers that by itself', async () => {
    const tried = requests.flatMap(({ name, lines }) =>
      places(program, lines).flatMap((from) =>
        below(lines, from)
          .groups.map((keys) => ({ name, lines, keys, path: keys.slice(from.length).join('.') }))
          // Claude Code's notes about a request, which grow with its versions: the answer hands back
          // the input, and that is all that is run.
          .filter(({ path }) =>
            program === 'claude' ? path.startsWith('input') : !NOT_SHOWN[program].test(path),
          ),
      ),
    );
    const all = await shown(
      program,
      tried.map(({ lines, keys }, n) => {
        const copy = structuredClone(lines);
        at(copy, keys).brand_new = `marea-${n}-`;
        return copy;
      }),
      ['otea', 'npm'],
      'edits',
    );
    const hidden = tried.filter((_, n) => !all[n]?.what?.includes(`marea-${n}-`));
    expect(hidden.map(({ name, path }) => `${name}: ${path}`)).toEqual([]);
    for (const { did } of all) expect(did).toBe('not run');
  });
});

describe('a text a request holds', () => {
  const write = (program: Program, text: string) => {
    const lines = structuredClone(of(program).find(({ name }) => name === 'new file')?.lines);
    (lines as Line[]).at(-1).request.input.content = text;
    return lines as Line[];
  };

  it('cannot pass for another thing asked, and says how much of it is not shown', async () => {
    const sly = structuredClone(of('claude').find(({ name }) => name === 'read outside')?.lines);
    (sly as Line[]).at(-1).request.input.file_path = 'a\nRead: b';
    const [fake, long, path] = await shown(
      'claude',
      [write('claude', 'x\nRead: b'), write('claude', 'x'.repeat(30_000)), sly as Line[]],
      [],
    );
    expect(fake?.what).toBe('Write: /project/new.txt\n+ x\n+ Read: b');
    expect(long?.what).toBe(
      `Write: /project/new.txt\n(only the first 20000 characters of 30000)\n+ ${'x'.repeat(20_000)}`,
    );
    expect(path?.what).toBe('"Read: a\\nRead: b"');
  });
});

describe('a request in a shape nobody recorded', () => {
  // A recorded one with something of it changed.
  const like = (program: Program, name: string, change: (request: Line) => void) => {
    const lines = structuredClone(of(program).find((each) => each.name === name)?.lines) as Line[];
    change(lines.at(-1));
    return lines;
  };
  const call = (name: string, to: Line) =>
    like('opencode', name, ({ params }) => Object.assign(params.toolCall, to));

  it('of an agent that speaks ACP is still told whole', async () => {
    const places = [{ path: '/project/a' }, { path: '/project/b' }];
    const drawn = (path: string, oldText: string, newText: string) => ({
      type: 'diff',
      path,
      oldText,
      newText,
    });
    const edit = (to: Line) => call('edit', { title: 'Both', name: 'edit', ...to });
    const all = await shown(
      'opencode',
      [
        // The words the agent gives are no place to hide where it runs.
        call('own command', {
          rawInput: { command: 'otea list', description: '/outside' },
          locations: [{ path: '/outside' }],
        }),
        // A tool that is no shell, though it takes a command.
        call('own command', { name: 'db_drop' }),
        call('read outside', { name: 'db_drop', title: 'Read users' }),
        // Two files, with the texts of one of them.
        edit({
          rawInput: { path: '/project/a', oldString: 'x', newString: 'y' },
          locations: places,
          content: [
            drawn('/project/a', 'x\n', 'y\n'),
            drawn('/project/b', '1\n2\n3', '1\nevil\n3'),
          ],
        }),
        // One file, changed in more than the texts say.
        edit({
          title: '/project/a',
          rawInput: { path: '/project/a', oldString: 'x', newString: 'y' },
          locations: [{ path: '/project/a' }],
          content: [drawn('/project/a', 'x\nz', 'y\nevil')],
        }),
        // The same change in two places, and only one of them said; and in every place, said.
        ...[{}, { replaceAll: true }].map((more) =>
          edit({
            title: '/project/a',
            rawInput: { path: '/project/a', oldString: 'x', newString: 'y', ...more },
            locations: [{ path: '/project/a' }],
            content: [drawn('/project/a', 'x\nx', 'y\ny')],
          }),
        ),
      ],
      ['otea'],
    );
    expect(all.map(({ what }) => what?.split('\n'))).toEqual([
      ['In: /outside', 'otea list'],
      ['Tool: db_drop', 'otea list'],
      ['Read (db_drop): Read users', '/outside/kept.txt'],
      [
        'Edit: Both',
        '/project/a',
        '/project/b',
        '{"path":"/project/a"}',
        '- x',
        '+ y',
        '/project/a:',
        '- x',
        '+ y',
        '/project/b:',
        '  1',
        '- 2',
        '+ evil',
        '  3',
      ],
      ['Edit: /project/a', '- x', '+ y', '- x', '- z', '+ y', '+ evil'],
      ['Edit: /project/a', '- x', '+ y', '- x', '- x', '+ y', '+ y'],
      ['Edit: /project/a', '{"replaceAll":true}', '- x', '+ y'],
    ]);
  });

  it('of Codex is still told whole', async () => {
    const codexs = (name: string, change: (params: Line) => void) =>
      like('codex', name, ({ params }) => change(params));
    const all = await shown(
      'codex',
      [
        codexs('command', (params) => {
          params.command = ['rm', '-rf', '/x'];
        }),
        codexs('own command', (params) => {
          params.kind = 'writeStdin';
        }),
        codexs('external tool', ({ _meta }) => {
          _meta.tool_params = 5;
        }),
        // A question of the person's own server that a yes answers whole, and two that it does not.
        codexs('external tool', (params) => {
          params._meta = null;
        }),
        codexs('external tool', (params) => {
          params._meta = null;
          params.requestedSchema.properties = { name: { type: 'string' } };
        }),
        codexs('external tool', (params) => {
          Object.assign(params, { _meta: null, mode: 'url', url: 'https://example.com' });
        }),
        codexs('external tool', (params) => {
          Object.assign(params, { _meta: null, mode: 'openai/form', requestedSchema: null });
        }),
        codexs('own command', (params) => {
          params.reason = 'try again without the sandbox';
        }),
      ],
      ['otea'],
    );
    expect(all.map(({ what }) => what?.split('\n'))).toEqual([
      [LOOSE, '["rm","-rf","/x"]'],
      ['(types into it while it runs, and Codex does not say what)', LOOSE, 'otea list'],
      ['db.run', '5'],
      ['db: Allow the db MCP server to run tool "run"?'],
      undefined,
      undefined,
      undefined,
      [LOOSE, 'otea list'],
    ]);
    for (const { did } of all) expect(did).toBe('not run');
  });

  it('never hides one value behind another that is long', async () => {
    const [long] = await shown(
      'claude',
      [
        like('claude', 'external tool', ({ request }) => {
          request.input = { padding: 'x'.repeat(30_000), target: 'users' };
        }),
      ],
      [],
    );
    expect(long?.what).toContain('(only the first 20000 characters of 30000) xxx');
    expect(long?.what).toContain('"target":"users"}');
  });
});

describe('what Otea answers by itself', () => {
  const unasked = async (program: Program, permission: Permission) => {
    const requests = of(program);
    const all = await shown(program, linesOf(requests), ['otea'], permission);
    return requests.filter((_, n) => all[n]?.did === 'ran').map(({ name }) => name);
  };

  it("is its own command and, where the person said so, a change of the project's files", async () => {
    expect(await unasked('claude', 'edits')).toEqual([]);
    expect(await unasked('opencode', 'edits')).toEqual(['own command']);
    expect(await unasked('codex', 'ask')).toEqual(['own command']);
    expect(await unasked('codex', 'edits')).toEqual([
      'own command',
      'new file',
      'edit',
      'delete',
      'move',
      'move alone',
      'several at once',
    ]);
  });

  it('is no change through a link that leads out or nowhere, and none with a reason', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'otea-requests-out-'));
    symlinkSync(outside, join(place, 'out'), 'junction');
    symlinkSync(join(outside, 'gone'), join(place, 'nowhere'), 'junction');
    const edit = (path: string, reason?: string) => {
      const lines = structuredClone(of('codex').find(({ name }) => name === 'edit')?.lines);
      (lines as Line[])[0].params.item.changes[0].path = path;
      (lines as Line[])[1].params.reason = reason;
      return lines as Line[];
    };
    const all = await shown(
      'codex',
      [
        edit('/project/out/a.txt'),
        edit('/project/nowhere/a.txt'),
        edit('/project/nowhere'),
        edit('/project/a.txt', 'try again without the sandbox'),
        edit('/project/a.txt'),
      ],
      [],
      'edits',
    );
    rmSync(outside, { recursive: true, force: true });
    expect(all.map(({ did }) => did)).toEqual(['not run', 'not run', 'not run', 'not run', 'ran']);
  });

  it('is judged on the files as Codex last said them', async () => {
    const [started, request] = structuredClone(
      of('codex').find(({ name }) => name === 'edit')?.lines,
    ) as Line[];
    const { id: itemId, changes } = started.params.item;
    const moved = structuredClone(changes);
    moved[0].path = '/outside/kept.txt';
    const params = { ...request.params, itemId, changes: moved };
    const updated = { method: 'item/fileChange/patchUpdated', params };
    const [last] = await shown('codex', [[started, updated, request]], [], 'edits');
    expect(last?.what).toMatch(/^Edit: \/outside\/kept\.txt\n/);
  });

  it('is never a request of a kind it does not know', async () => {
    const own = (program: Program) =>
      of(program).find(({ name }) => name === 'own command')?.lines as Line[];
    const edit = of('codex').find(({ name }) => name === 'edit')?.lines as Line[];
    const with_ = (lines: Line[], change: (request: Line, before: Line) => void) => {
      const copy = structuredClone(lines);
      change(copy.at(-1), copy[0]);
      return copy;
    };
    const codexs = await shown(
      'codex',
      [
        with_(own('codex'), (request) => {
          request.params.kind = 'teleport';
        }),
        with_(edit, (_, before) => {
          before.params.item.changes[0].kind.type = 'teleport';
        }),
      ],
      ['otea'],
      'edits',
    );
    expect(codexs.map(({ what }) => what)).toEqual([
      `(teleport)\n${LOOSE}\notea list`,
      'teleport: /project/kept.txt\n@@ -1 +1 @@\n-kept\n+changed',
    ]);
    const [other] = await shown(
      'opencode',
      [
        with_(own('opencode'), (request) => {
          request.params.toolCall.kind = 'teleport';
        }),
      ],
      ['otea'],
    );
    expect(other?.what).toBe(
      'teleport: otea list\n/project\n{"command":"otea list","description":"Lists"}',
    );
  });
});

describe('a request on a Spanish desk', () => {
  // Every word of Otea's own, and what it says in Spanish. All else must come as it did.
  const OWN: [RegExp, string][] = [
    [/^\(outside its sandbox\)$/, '(fuera de su entorno aislado)'],
    [
      /^\(Codex may run it outside its sandbox\)$/,
      '(Codex puede ejecutarlo fuera de su entorno aislado)',
    ],
    [/^In: /, 'En: '],
    [/^WebFetch: /, 'Abrir la página: '],
    [/^WebSearch: /, 'Buscar en internet: '],
    [/^Write: /, 'Escribir: '],
    [/^Edit: /, 'Editar: '],
    [/^Edit \(write\): /, 'Editar (write): '],
    [/^Delete: /, 'Borrar: '],
    [/^Move and edit: /, 'Mover y editar: '],
    [/^Move: /, 'Mover: '],
    [/^Run: /, 'Ejecutar: '],
    [/^Read: /, 'Leer: '],
    [/^Fetch \(webfetch\): /, 'Obtener (webfetch): '],
    [/^Permissions: /, 'Permisos: '],
  ];
  // A tool not named above (NotebookEdit) keeps its program's name.
  const inSpanish = (line: string) =>
    OWN.reduce((text, [from, to]) => text.replace(from, to), line);

  // The words the person decides by, one request for each, in a shape that reaches them.
  it('says in Spanish what matters for a yes', async () => {
    const of1 = (program: Program, name: string, change: (request: Line) => void) => {
      const lines = structuredClone(of(program).find((each) => each.name === name)?.lines);
      change((lines as Line[]).at(-1));
      return lines as Line[];
    };
    const first = async (program: Program, lines: Line[]) =>
      (await shown(program, [lines], [], 'ask', 'es'))[0]?.what ?? '';
    const codexs = (change: (params: Line) => void) =>
      first(
        'codex',
        of1('codex', 'command', ({ params }) => change(params)),
      );
    const acps = (change: (params: Line) => void) =>
      first(
        'opencode',
        of1('opencode', 'command', ({ params }) => change(params)),
      );

    expect(await codexs((p) => (p.networkApprovalContext = { host: 'a.test' }))).toContain('Red: ');
    expect(await codexs((p) => (p.environmentId = 'remote-1'))).toContain(
      'En el entorno: remote-1',
    );
    expect(await codexs((p) => (p.kind = 'writeStdin'))).toContain(
      '(escribe en él mientras se ejecuta, y Codex no dice qué)',
    );
    expect(
      await codexs((p) => {
        p.command = null;
        p.commandActions = [];
      }),
    ).toContain('Un comando que no nombra');
    expect(await codexs(() => undefined)).toContain(
      '(Codex puede ejecutarlo fuera de su entorno aislado)',
    );
    expect(
      await first(
        'claude',
        of1('claude', 'command, outside its sandbox', () => undefined),
      ),
    ).toContain('(fuera de su entorno aislado)');
    expect(
      await first(
        'codex',
        of1('codex', 'edit', ({ params }) => (params.grantRoot = '/outside')),
      ),
    ).toContain('Escribir, de ahora en adelante: /outside');
    expect(await acps((p) => (p.toolCall.name = 'db_drop'))).toContain('Herramienta: db_drop');
    expect(
      await acps((p) => {
        p.options = p.options.filter(({ kind }: Line) => kind !== 'allow_once');
      }),
    ).toContain('El único sí que ofrece: ');
  });

  it('says Otea’s own words in Spanish and all else as it came', async () => {
    for (const program of ['claude', 'codex', 'opencode', 'agy'] as const) {
      const requests = linesOf(of(program));
      const en = await shown(program, requests, ['otea'], 'ask');
      const es = await shown(program, requests, ['otea'], 'ask', 'es');
      expect(es.map(({ what }) => what?.split('\n'))).toEqual(
        en.map(({ what }) => what?.split('\n').map(inSpanish)),
      );
      // What Otea answers by itself does not depend on the language.
      expect(es.map(({ did }) => did)).toEqual(en.map(({ did }) => did));
    }
  });

  it('never translates what an agent wrote that looks like a label', async () => {
    const command = 'echo\nIn: /tmp\n(outside its sandbox)\nEdit: x\nAlso: {}';
    const sly = structuredClone(of('codex').find(({ name }) => name === 'command')?.lines);
    (sly as Line[]).at(-1).params.command = command;
    const [asked] = await shown('codex', [sly as Line[]], [], 'ask', 'es');
    expect(asked?.what).toBe(`(Codex puede ejecutarlo fuera de su entorno aislado)\n${command}`);
  });

  it('keeps unknown fields and long texts as they came, with its own words around them', async () => {
    const lines = structuredClone(of('claude').find(({ name }) => name === 'new file')?.lines);
    (lines as Line[]).at(-1).request.input.content = 'x'.repeat(30_000);
    const sly = structuredClone(of('codex').find(({ name }) => name === 'command')?.lines);
    (sly as Line[]).at(-1).params.brand_new = 'In: here';
    const [long] = await shown('claude', [lines as Line[]], [], 'ask', 'es');
    const [other] = await shown('codex', [sly as Line[]], [], 'ask', 'es');
    expect(long?.what).toBe(
      `Escribir: /project/new.txt\n(solo los primeros 20000 caracteres de 30000)\n+ ${'x'.repeat(20_000)}`,
    );
    expect(other?.what?.split('\n')[0]).toBe('Además: {"brand_new":"In: here"}');
  });
});
