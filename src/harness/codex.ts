import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { LinkModel, Permission, PlanWindow, TurnUsage } from '../core/assistant-link.ts';
import { isPlainCall } from './allowed.ts';
import { compactAt } from './compact-at.ts';
import { startFailure, turnFailure } from './failures.ts';
import { type Failed, session } from './session.ts';
import { oneLine, placeOf, samePlace, type Told, toldIn, toldRun } from './told.ts';
import { type Connect, HarnessError } from './types.ts';
import { type Words, wordsIn } from './words.ts';

// Codex through its own server (`codex app-server`): JSON-RPC lines with no `jsonrpc` field. Its
// shapes: `codex app-server generate-json-schema --out <folder>`.

// biome-ignore lint/suspicious/noExplicitAny: the program's lines, checked field by field
type Line = any;

// The person's four choices. `untrusted` asks before every command it does not know to be harmless
// and before every change of a file; `on-request` asks only when the model wants to go beyond the
// sandbox, so `edits` is `untrusted` too and Otea accepts the changes of the project's files.
// `auto_review` is Codex's own automatic mode: a reviewer of its own answers what it would have
// asked.
const MODES: Record<Permission, { approvalPolicy: string; approvalsReviewer: string }> = {
  ask: { approvalPolicy: 'untrusted', approvalsReviewer: 'user' },
  edits: { approvalPolicy: 'untrusted', approvalsReviewer: 'user' },
  auto: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  full: { approvalPolicy: 'never', approvalsReviewer: 'user' },
};

const TOOLS: Record<string, (item: Line, words: Words) => string> = {
  commandExecution: (item, words) => bare(String(item.command ?? words.someCommand)),
  fileChange: (item, words) =>
    item.changes?.map((each: Line) => each.path).join(', ') || words.editFiles,
  mcpToolCall: (item) => `${item.server}.${item.tool}`,
  webSearch: (item, words) => `${words.searchFor} ${item.query}`,
  collabAgentToolCall: (item, words) => `${words.agent}: ${item.tool}`,
};

// The shells of the system Codex runs a command with, each by its whole path: any other program,
// whatever its name ends with, does what it likes with the words after it. Some versions write the
// path as a quoted word, with each backslash twice.
const SHELLS = [
  /^"C:\\{1,2}Windows\\{1,2}System32\\{1,2}WindowsPowerShell\\{1,2}v1\.0\\{1,2}powershell\.exe" (?:-NoProfile )?-Command /i,
  /^"C:\\{1,2}Program Files\\{1,2}PowerShell\\{1,2}7\\{1,2}pwsh\.exe" (?:-NoProfile )?-Command /i,
  /^(?:\/usr)?\/bin\/(?:bash|zsh|sh) -l?c /,
];

// A command comes wrapped in that shell (`"…\powershell.exe" -Command 'x'`, `/bin/bash -lc "x"`).
// What is inside is what is asked about only when it is the whole of what runs: one quoted word,
// with nothing in it that the quoting would change. Else the command stays whole.
export function bare(command: string): string {
  const shell = SHELLS.map((each) => each.exec(command)?.[0]).find(Boolean);
  if (!shell) return command;
  const word = command.slice(shell.length);
  const quote = word[0];
  const inner = word.slice(1, -1);
  if ((quote !== "'" && quote !== '"') || word.length < 2 || !word.endsWith(quote)) return command;
  if (inner.includes(quote) || (quote === '"' && /[\\$`]/.test(inner))) return command;
  return inner;
}

// Whether changing this file is an edit of the project and no more: inside it by its real place,
// and nothing of git's own, whose files make git run commands.
function ofTheProject(path: string, project: string): boolean {
  const [home, place] = [placeOf(project), placeOf(resolve(project, path))];
  if (home === undefined || place === undefined) return false;
  const inside = relative(home, place);
  if (inside === '' || isAbsolute(inside)) return false;
  const parts = inside.split(sep);
  return parts[0] !== '..' && !parts.some((part) => part.toLowerCase() === '.git');
}

type Change = { path: string; to?: string; type: string; text: string; more: string[] };

// A file it adds takes the place of one that is there: it is written, never only added.
const DOES: Record<string, 'write' | 'delete' | 'edit'> = {
  add: 'write',
  delete: 'delete',
  update: 'edit',
};

// Codex ends the text of a file it moves with where to, also when nothing else changes.
const changeOf = (each: Line, { unknown }: ReturnType<typeof toldIn>): Change => {
  const { type, move_path: to, ...rest } = each.kind ?? {};
  const text = String(each.diff ?? '');
  const end = to ? text.lastIndexOf('\n\nMoved to: ') : -1;
  return {
    path: String(each.path),
    ...(to ? { to: String(to) } : {}),
    type: String(type),
    text: end < 0 ? text : text.slice(0, end),
    more: [...unknown(rest, []), ...unknown(each, ['path', 'kind', 'diff'])],
  };
};

// The files first, each with what is done to it, and then what goes in and out of them.
function editing(
  changes: readonly Change[] | undefined,
  words: Words,
  { cut, marked }: ReturnType<typeof toldIn>,
): string[] {
  if (!changes?.length) return [`${words.edit}: ${words.unnamedFiles}`];
  const texts = changes.filter(({ type, text }) => type !== 'delete' && text.trim() !== '');
  const done = (type: string, to: string | undefined, text: string): string => {
    if (to && type === 'update') return text.trim() ? words.moveAndEdit : words.move;
    const known = Object.hasOwn(DOES, type) ? DOES[type] : undefined;
    return known ? words[known] : type;
  };
  return [
    ...changes.flatMap(({ path, to, type, text, more }) => [
      oneLine(`${done(type, to, text)}: ${path}${to ? ` → ${to}` : ''}`),
      ...more,
    ]),
    ...texts.flatMap(({ path, type, text }) => [
      ...(changes.length > 1 ? [oneLine(`${path}:`)] : []),
      // An edit comes with its lines marked.
      type === 'add' ? marked('+', text) : cut(text.replace(/\n$/, '')),
    ]),
  ];
}

// What Codex says of each kind of request. Any other field is shown, and nothing is accepted unasked.
const ANY = ['threadId', 'turnId', 'itemId', 'startedAtMs', 'reason', 'environmentId', 'cwd'];
const COMMAND = [
  'kind',
  'approvalId',
  'networkApprovalContext',
  'command',
  'commandActions',
  'proposedExecpolicyAmendment',
  'proposedNetworkPolicyAmendments',
  'availableDecisions',
];
const TOOL = [
  'codex_approval_kind',
  'persist',
  'tool_name',
  'tool_title',
  'tool_description',
  'tool_params',
  'tool_params_display',
];

const QUESTION = ['serverName', 'mode', 'message'];
// A question with nothing to fill in: a yes is the whole answer.
const plain = ({ type, properties, ...rest }: Line): boolean =>
  type === 'object' && Object.keys({ ...properties, ...rest }).length === 0;

// The requests of a turn to the model, from what Codex says after each: its input holds the cached
// part, and it may say the same totals again.
function counter() {
  let total: unknown;
  let first: number | undefined;
  let context: number | undefined;
  let output: number | undefined = 0;
  let calls = 0;
  let compacted = false;
  return {
    // `mine`: of the turn that runs. One replayed before it still says where the totals stand.
    said(usage: Line, mine: boolean) {
      const before = total;
      total = usage?.total?.totalTokens ?? total;
      if (!mine || total === before) return;
      const { inputTokens, outputTokens } = usage?.last ?? {};
      calls++;
      context = typeof inputTokens === 'number' && inputTokens > 0 ? inputTokens : undefined;
      if (calls === 1) first = context;
      output =
        output === undefined || typeof outputTokens !== 'number'
          ? undefined
          : output + outputTokens;
    },
    compact() {
      compacted = true;
    },
    take(): TurnUsage {
      const usage: TurnUsage = {
        ...(first === undefined ? {} : { first }),
        ...(context === undefined ? {} : { context }),
        ...(calls > 0 && output !== undefined ? { output } : {}),
        ...(calls > 0 ? { calls } : {}),
        compacted,
      };
      [first, context, output, calls, compacted] = [undefined, undefined, 0, 0, false];
      return usage;
    },
  };
}

export const codex: Connect = (input) => {
  const count = counter();
  const s = session(input, count.take);
  const words = wordsIn(input.lang);
  const toldWith = toldIn(words);
  const { asCame, given, unknown } = toldWith;
  let next = 1;
  let thread = '';
  // The id of the turn that ends the one running here. A turn of the program's own may run beside the
  // person's: until `turn/start` answers with theirs, a turn that completes may be either.
  let turn: string | undefined;
  let unnamed = false;
  const completed = new Map<string, Line>();
  let model: string | undefined;
  let effort: string | undefined;
  let permission: Permission = input.permission ?? 'auto';
  let models: LinkModel[] = [];
  // The requests that wait: the program's own id and the kind of answer it takes.
  const asked = new Map<string, { id: unknown; method: string; params: Line }>();
  // The messages whose words came in pieces, so that the whole one is not written again.
  const streamed = new Set<string>();
  // The files each change touches: told when it begins, and not again when it is asked about.
  const changed = new Map<string, Change[]>();
  let permissions: Permission[] = [];

  const request = async (method: string, params?: unknown, ms?: number): Promise<Line> => {
    const id = next++;
    return await s.request<Line>(
      String(id),
      method,
      () => s.write({ id, method, ...(params === undefined ? {} : { params }) }),
      ms,
    );
  };

  const sandbox = () =>
    permission === 'full'
      ? { type: 'dangerFullAccess' }
      : {
          type: 'workspaceWrite',
          writableRoots: input.writable,
          // Otea's own server is on this computer; the sandbox has no narrower way to reach it.
          networkAccess: true,
        };

  const answerRequest = (mine: { id: unknown; method: string; params: Line }, yes: boolean) => {
    const result =
      mine.method === 'item/permissions/requestApproval'
        ? { permissions: yes ? mine.params.permissions : {}, scope: 'turn' }
        : mine.method === 'mcpServer/elicitation/request'
          ? { action: yes ? 'accept' : 'decline', content: yes ? {} : null, _meta: null }
          : { decision: yes ? 'accept' : 'decline' };
    s.write({ id: mine.id, result });
  };

  // What is true of any request, where it is not what is expected.
  const notes = (params: Line, known: readonly string[]): string[] => {
    const { cwd, environmentId: where } = params;
    return [
      ...unknown(params, [...ANY, ...known]),
      ...(cwd && !samePlace(cwd, input.cwd) ? [oneLine(`${words.in}: ${cwd}`)] : []),
      ...(where && where !== 'local' ? [oneLine(`${words.on}: ${where}`)] : []),
    ];
  };

  // What each kind of request would allow; none of one Otea does not serve.
  const told = (method: unknown, params: Line): Told | undefined => {
    if (method === 'item/commandExecution/requestApproval') {
      const { command, networkApprovalContext: reach, kind = 'command' } = params;
      const about = [
        ...notes(params, COMMAND),
        // Asked with the words of the command that already runs, and not with what is typed.
        ...(kind === 'writeStdin'
          ? [words.typesInto]
          : kind === 'command'
            ? []
            : [`(${String(kind)})`]),
        ...(reach ? [`${words.network}: ${asCame(reach)}`] : []),
      ];
      // Tried with the real one: a command that asked to leave the sandbox says nothing of it.
      const shown = [...about, words.mayLeaveSandbox];
      if (typeof command === 'string' && command) {
        const { what } = toldRun(bare(command), shown);
        // With a reason it wants more than the call: to leave its sandbox for it.
        return params.reason ? { what } : { ...toldRun(bare(command), about), what };
      }
      // What it says the command does is shown, never accepted.
      const said = (params.commandActions ?? []).map((each: Line) => each.command).filter(Boolean);
      const runs = command ? [asCame(command)] : said.length ? said : [words.unnamedCommand];
      return { what: [...shown, ...runs].join('\n') };
    }
    if (method === 'item/fileChange/requestApproval') {
      // More than this change: to write there for the rest of the session.
      const { grantRoot: root } = params;
      const about = [
        ...notes(params, ['grantRoot']),
        ...(root ? [oneLine(`${words.writeFromNow}: ${root}`)] : []),
      ];
      const changes = editing(changed.get(params.itemId), words, toldWith);
      return { what: [...about, ...changes].join('\n') };
    }
    if (method === 'item/permissions/requestApproval') {
      const wider = `${words.permissions}: ${JSON.stringify(params.permissions ?? {})}`;
      return { what: [...notes(params, ['permissions']), wider].join('\n') };
    }
    // A tool of one of the person's own servers, or another question of theirs that a yes answers
    // whole. One with something to fill in, or that opens a page, is not served.
    const { _meta: tool, serverName } = params;
    const schema = params.requestedSchema ?? {};
    if (method !== 'mcpServer/elicitation/request') return undefined;
    const known = plain(schema) ? [...QUESTION, 'requestedSchema'] : QUESTION;
    if (tool?.codex_approval_kind === 'mcp_tool_call')
      return {
        what: [
          ...notes(params, [...known, '_meta']),
          ...unknown(tool, TOOL),
          oneLine(`${serverName}.${tool.tool_name}`),
          ...given(tool.tool_params),
        ].join('\n'),
      };
    if (params.mode !== 'url' && plain(schema))
      return {
        what: [...notes(params, known), oneLine(`${serverName}: ${params.message}`)].join('\n'),
      };
    return undefined;
  };

  // Whether it changes files of the project and nothing more.
  const editsOnly = (params: Line): boolean => {
    const changes = changed.get(params.itemId) ?? [];
    return (
      changes.length > 0 &&
      // With a reason it wants more than the change: to leave its sandbox for it.
      !params.reason &&
      notes(params, []).length === 0 &&
      changes.every(
        ({ path, to, type, more }) =>
          Object.hasOwn(DOES, type) &&
          more.length === 0 &&
          (to ? [path, to] : [path]).every((file) => ofTheProject(file, input.cwd)),
      )
    );
  };

  const serverRequest = (line: Line) => {
    const params = line.params ?? {};
    const mine = { id: line.id, method: String(line.method), params };
    const asks = told(line.method, params);
    if (asks) {
      const { what, alone } = asks;
      if (alone !== undefined && isPlainCall(alone, input.allowed))
        return answerRequest(mine, true);
      if (
        permission === 'edits' &&
        line.method === 'item/fileChange/requestApproval' &&
        editsOnly(params)
      )
        return answerRequest(mine, true);
      asked.set(String(line.id), mine);
      s.ask(String(line.id), what, params.reason ?? undefined);
      return;
    }
    if (line.method === 'mcpServer/elicitation/request') return answerRequest(mine, false);
    // A request we did not offer to serve is refused, never left waiting.
    s.write({ id: line.id, error: { code: -32601, message: 'not offered' } });
  };

  const failed = (error: Line): Failed => {
    const said = String(error?.message ?? 'it failed');
    return error?.codexErrorInfo === 'unauthorized'
      ? { kind: 'signed-out', said }
      : turnFailure(said);
  };

  const read = (line: Line) => {
    if (line.id !== undefined && line.method === undefined) {
      const said = line.error ? String(line.error.message ?? 'refused') : undefined;
      s.settle(
        String(line.id),
        line.result ?? {},
        said === undefined ? undefined : { kind: startFailure(said), said },
      );
      return;
    }
    if (line.id !== undefined) return serverRequest(line);
    const at = line.params ?? {};
    if (line.method === 'serverRequest/resolved') {
      asked.delete(String(at.requestId));
      s.askGone(String(at.requestId));
      return;
    }
    // Of any thread: the agents it launches ask about their changes too.
    if (line.method === 'item/started' && at.item?.type === 'fileChange')
      changed.set(
        at.item.id,
        at.item.changes.map((each: Line) => changeOf(each, toldWith)),
      );
    if (line.method === 'item/fileChange/patchUpdated')
      changed.set(
        at.itemId,
        at.changes.map((each: Line) => changeOf(each, toldWith)),
      );
    // The agents it launches are threads of their own: their words are not the assistant's.
    if (at.threadId !== undefined && at.threadId !== thread) return;
    if (line.method === 'thread/tokenUsage/updated') {
      const mine = s.busy && (turn === undefined || at.turnId === turn);
      return count.said(at.tokenUsage, mine);
    }
    const summary = line.method === 'item/completed' && at.item?.type === 'contextCompaction';
    if (summary || line.method === 'thread/compacted') count.compact();
    if (line.method === 'turn/started') {
      const own = !s.busy;
      s.ownTurn();
      if (own) turn = at.turn?.id;
      // Asked to stop before there was a turn to stop.
      if (s.stopping && at.turn?.id === turn) interrupt();
      return;
    }
    if (line.method === 'item/started' && at.item?.type === 'agentMessage') s.block();
    if (line.method === 'item/agentMessage/delta') {
      streamed.add(at.itemId);
      s.text(String(at.delta ?? ''));
      return;
    }
    const item = at.item;
    if (line.method === 'item/completed' && item?.type === 'agentMessage') {
      if (!streamed.has(item.id) && typeof item.text === 'string') s.text(item.text);
      return;
    }
    const tool = item && TOOLS[item.type];
    if (tool && line.method === 'item/started') s.tool(item.id, tool(item, words));
    if (tool && line.method === 'item/completed')
      s.toolDone(item.id, /failed|declined/.test(item.status ?? ''));
    if (line.method === 'turn/completed') {
      if (unnamed) completed.set(at.turn?.id, at.turn);
      else if (turn === undefined || at.turn?.id === undefined || at.turn.id === turn)
        finish(at.turn);
    }
  };

  const finish = (ended: Line) => {
    turn = undefined;
    unnamed = false;
    completed.clear();
    streamed.clear();
    const status = ended?.status;
    if (status === 'failed') return s.done(failed(ended.error));
    s.done(
      !s.wrote && !s.acted && status !== 'interrupted'
        ? { kind: 'protocol', said: 'the turn ended with no words that could be read' }
        : undefined,
    );
  };

  // A running turn keeps what it began with: what is set goes with the next one.
  const holds = () => (s.busy ? 'next' : 'now');

  const interrupt = () => {
    if (!turn) return;
    // A version with no such request leaves the silence limit to end the turn.
    request('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {});
  };

  // Where it is to compact the conversation, as Claude Code (claude.ts): nothing over a lower limit
  // of the person's, nor where theirs cannot be read (a version with no such request, or one that
  // did not answer).
  const compacting = async () => {
    const said = await request('config/read', { cwd: input.cwd }).catch(() => undefined);
    if (!said?.config) return undefined;
    const limit = compactAt(input.start);
    const theirs = said.config.model_auto_compact_token_limit;
    return typeof theirs === 'number' && theirs <= limit
      ? undefined
      : { model_auto_compact_token_limit: limit };
  };

  const open = async (resume: string | undefined, config: Line) => {
    const params = {
      cwd: input.cwd,
      ...MODES[permission],
      sandbox: permission === 'full' ? 'danger-full-access' : 'workspace-write',
      developerInstructions: input.instructions,
      ...(model ? { model } : {}),
    };
    // Nothing more is asked of a resume: some versions refuse the extra fields newer ones take.
    const ask = (more: Line) =>
      resume
        ? request('thread/resume', { ...params, ...more, threadId: resume })
        : request('thread/start', { ...params, ...more });
    if (!config) return ask({});
    // One that takes no such setting is opened without it.
    return ask({ config }).catch((error: HarnessError) => {
      if (error.kind === 'silent') throw error;
      return ask({});
    });
  };

  return {
    async start() {
      model = input.model;
      try {
        s.open(['app-server'], read);
        const hello = await request('initialize', {
          clientInfo: { name: 'otea', title: 'Otea', version: '1' },
        });
        s.write({ method: 'initialized' });
        // Its own word on whether somebody is signed in: said now, not at the first message.
        const account = await request('account/read', {}).catch(() => undefined);
        if (account?.requiresOpenaiAuth && !account.account)
          throw new HarnessError('signed-out', 'no account is signed in to Codex');
        let resumed = input.resume !== undefined;
        const config = await compacting();
        const opened = await open(input.resume, config).catch((error) => {
          if (!input.resume || (error as HarnessError).kind === 'silent') throw error;
          resumed = false;
          return open(undefined, config);
        });
        thread = opened.thread?.id;
        if (!thread) throw new HarnessError('protocol', 'it opened no thread');
        const listed = await request('model/list', {}).catch(() => ({ data: [] }));
        models = (listed.data ?? [])
          .filter((each: Line) => !each.hidden)
          .map((each: Line) => ({
            id: String(each.model ?? each.id),
            name: String(each.displayName ?? each.model ?? each.id),
            ...(each.description ? { about: String(each.description) } : {}),
            efforts: (each.supportedReasoningEfforts ?? []).map((one: Line) => one.reasoningEffort),
          }));
        // A version with no reviewer of its own says nothing of one: it has no automatic mode.
        const hasAuto = opened.approvalsReviewer !== undefined;
        permissions = ['ask', 'edits', ...(hasAuto ? ['auto' as const] : []), 'full'];
        if (!hasAuto && permission === 'auto') permission = 'edits';
        const now = model ?? opened.model;
        effort = input.effort;
        const version = /\/(\d+\.\d+\.\d+[\w.-]*)/.exec(hello.userAgent ?? '')?.[1];
        const plan = account?.account?.planType;
        s.ready();
        const effortNow = effort ?? opened.reasoningEffort;
        return {
          session: thread,
          resumed,
          pid: s.pid,
          ...(version ? { version } : {}),
          models,
          ...(now ? { model: String(now) } : {}),
          ...(effortNow ? { effort: String(effortNow) } : {}),
          permissions,
          permission,
          ...(plan ? { plan: String(plan) } : {}),
        };
      } catch (error) {
        return await s.abort(error);
      }
    },
    send(text, pictures = []) {
      s.turn();
      turn = undefined;
      unnamed = true;
      completed.clear();
      streamed.clear();
      const content = [
        ...pictures.map(({ type, data }) => ({
          type: 'image',
          url: `data:${type};base64,${data.toString('base64')}`,
        })),
        { type: 'text', text, text_elements: [] },
      ];
      // Model, effort and permissions go with each turn and hold for the ones that follow. No time
      // limit of its own: the silence limit watches the turn.
      request(
        'turn/start',
        {
          threadId: thread,
          input: content,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...MODES[permission],
          sandboxPolicy: sandbox(),
        },
        0,
      ).then(
        (answer) => {
          if (!s.busy || !unnamed) return;
          unnamed = false;
          turn = answer.turn?.id;
          if (turn !== undefined && completed.has(turn)) return finish(completed.get(turn));
          if (s.stopping) interrupt();
        },
        (error: HarnessError) => s.done(turnFailure(error.said ?? error.message)),
      );
    },
    async stop({ gentle } = {}) {
      // It does not say what it has at work in the background, which an interrupt may end.
      if (gentle || !s.stop()) return;
      for (const [id, mine] of asked) {
        answerRequest(mine, false);
        s.askGone(id);
      }
      asked.clear();
      interrupt();
    },
    answer(id, yes) {
      const mine = asked.get(id);
      asked.delete(id);
      if (s.answered(id) && mine) answerRequest(mine, yes);
    },
    async setModel(id) {
      if (models.length > 0 && !models.some((each) => each.id === id))
        throw new HarnessError('refused', `no model ${id}`);
      model = id;
      return holds();
    },
    async setEffort(to) {
      const mine = models.find((each) => each.id === model)?.efforts;
      const every = mine ?? models.flatMap((each) => each.efforts);
      if (every.length > 0 && !every.includes(to))
        throw new HarnessError('refused', `no effort ${to} for this model`);
      effort = to;
      return holds();
    },
    async setPermission(to) {
      if (!permissions.includes(to))
        throw new HarnessError('refused', `this version has no ${to} mode`);
      permission = to;
      return holds();
    },
    async usage() {
      const said = await request('account/rateLimits/read').catch(() => undefined);
      const limits = said?.rateLimits;
      const windows: PlanWindow[] = [limits?.primary, limits?.secondary]
        .filter((each) => each?.windowDurationMins && typeof each.usedPercent === 'number')
        .map((each) => ({
          minutes: each.windowDurationMins,
          percent: each.usedPercent,
          resetsAt: each.resetsAt ? new Date(each.resetsAt * 1000).toISOString() : null,
        }));
      return { ...(limits?.planType ? { plan: String(limits.planType) } : {}), windows };
    },
    close: () => s.close(),
  };
};
