import { type LinkModel, PERMISSIONS, type Permission } from '../core/assistant-link.ts';
import { isPlainCall } from './allowed.ts';
import { startFailure, turnFailure } from './failures.ts';
import { type Failed, session } from './session.ts';
import { oneLine, samePlace, says, type Told, toldIn, toldRun } from './told.ts';
import { type Connect, HarnessError } from './types.ts';
import { wordsIn } from './words.ts';

// Any agent that speaks the Agent Client Protocol (version 1) over its stdin and stdout. What it has
// (models, efforts, permission modes) is what it lists: nothing is assumed, and no branch asks which
// agent it is.

// biome-ignore lint/suspicious/noExplicitAny: the program's lines, checked field by field
type Line = any;

// Its modes' ids and names that mean one of the person's four choices. Modes that mean something
// else (a planning mode, a build mode) are not listed.
const MEANS: Record<Permission, string[]> = {
  ask: ['default', 'ask', 'manual', 'requestapproval'],
  edits: ['acceptedits', 'autoedit', 'autoaccept', 'autoacceptedits'],
  auto: ['auto', 'automode', 'fullauto'],
  full: ['yolo', 'bypass', 'bypasspermissions', 'full', 'fullaccess', 'dangerfullaccess'],
};
const plain = (word: unknown) =>
  String(word ?? '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

// A turn may be said to have ended before its last words are sent: they are waited for, a short time
// when some came, longer when none did.
const LATE_MS = 150;
const NONE_MS = 1_000;

const AUTH_REQUIRED = -32000;

// What each kind of call does. One it does not list is shown by its own word.
const DOES = {
  read: 'read',
  edit: 'edit',
  delete: 'delete',
  move: 'move',
  search: 'search',
  execute: 'run',
  think: 'think',
  fetch: 'fetch',
  switch_mode: 'changeMode',
} as const;

// What agents call the tool that runs a command.
const SHELL =
  /^(bash|sh|shell|powershell|terminal|execute|exec_command|run_command|run_shell_command)$/i;

// What the protocol says of a request, and of the call it is about.
const REQUEST = ['sessionId', 'toolCall', 'options'];
const CALL = [
  'sessionUpdate',
  'toolCallId',
  'title',
  'kind',
  'name',
  'status',
  'locations',
  'rawInput',
  'rawOutput',
  'content',
];

export const acp: Connect = (input) => {
  // Tokens in context as it last said them in the turn that runs: all the protocol says of a turn.
  let context: number | undefined;
  const s = session(input, () => {
    const usage = context === undefined ? undefined : { context };
    context = undefined;
    return usage;
  });
  const words = wordsIn(input.lang);
  const { asCame, changedLines, given, unknown } = toldIn(words);
  let next = 1;
  let sessionId = '';
  let options: Line[] = [];
  let modes: { id: string; name: string }[] = [];
  let mode: string | undefined;
  let pictures = false;
  // The rules go before the first message of a new session: the protocol has no place for them.
  let rules: string | undefined;
  let heard = 0;
  let message: string | undefined;
  const calls = new Map<string, Line>();
  const asked = new Map<string, { id: unknown; options: Line[] }>();

  const request = async (method: string, params: unknown, ms?: number): Promise<Line> => {
    const id = next++;
    return await s.request<Line>(
      String(id),
      method,
      () => s.write({ jsonrpc: '2.0', id, method, params }),
      ms,
    );
  };

  const optionOf = (category: string) =>
    options.find((each) => each.category === category || each.id === category);
  const choices = (option: Line): Line[] =>
    (option?.options ?? []).flatMap((each: Line) => each.options ?? [each]);

  // The permission each mode it lists stands for, the first one that does.
  const listed = (): Map<Permission, string> => {
    const option = optionOf('mode');
    const all = option
      ? choices(option).map((each) => ({ id: String(each.value), name: String(each.name) }))
      : modes;
    const map = new Map<Permission, string>();
    for (const [permission, words] of Object.entries(MEANS) as [Permission, string[]][]) {
      const found =
        all.find((each) => words.includes(plain(each.id))) ??
        all.find((each) => words.includes(plain(each.name)));
      if (found) map.set(permission, found.id);
    }
    return map;
  };

  const setOption = async (category: string, value: string) => {
    const said = await request('session/set_config_option', {
      sessionId,
      configId: optionOf(category).id,
      value,
    });
    options = said.configOptions ?? options;
  };

  const setMode = async (permission: Permission) => {
    const id = listed().get(permission);
    if (id === undefined) throw new HarnessError('refused', `it has no mode for ${permission}`);
    if (optionOf('mode')) await setOption('mode', id);
    else await request('session/set_mode', { sessionId, modeId: id });
    mode = id;
  };

  const once = (ask: { options: Line[] }, kind: string) =>
    ask.options.find((each) => each.kind === `${kind}_once`);

  const select = (ask: { id: unknown; options: Line[] }, yes: boolean | undefined) => {
    const kind = yes ? 'allow' : 'reject';
    const option =
      yes === undefined
        ? undefined
        : (once(ask, kind) ?? ask.options.find((each) => String(each.kind).startsWith(kind)));
    s.write({
      jsonrpc: '2.0',
      id: ask.id,
      result: {
        outcome: option
          ? { outcome: 'selected', optionId: option.optionId }
          : { outcome: 'cancelled' },
      },
    });
  };

  const commandOf = (call: Line): string | undefined =>
    typeof call?.rawInput?.command === 'string' ? call.rawInput.command : undefined;

  // All that a yes would allow; when the only yes it offers is for good, that too.
  const wanted = (call: Line, ask: { options: Line[] }, more: string[]): Told => {
    const always = ask.options.find((each) => String(each.kind).startsWith('allow'));
    const places: string[] = (call.locations ?? []).map((each: Line) => String(each.path));
    const gives = call.rawInput ?? {};
    // Some say what it is given twice, under a name of their own.
    const twice = Object.keys(call).filter(
      (key) => JSON.stringify(call[key]) === JSON.stringify(gives),
    );
    const { kind, name, title = name ?? words.unnamedTool } = call;
    const notes = [
      ...(always && !once(ask, 'allow') ? [`${words.onlyYes}: ${always.name ?? always.kind}`] : []),
      ...more,
      ...unknown(call, [...CALL, ...twice]),
      ...(call.locations ?? []).flatMap((each: Line) => unknown(each, ['path', 'line'])),
    ];
    const told = samePlace(gives.cwd, input.cwd) ? ['cwd'] : [];
    const command = commandOf(call);
    if (kind === 'execute' && command !== undefined) {
      const quiet = [...told, 'command', 'description', 'timeout'];
      const said = Object.entries(gives).flatMap(([key, each]) =>
        quiet.includes(key) ? [] : [each],
      );
      const elsewhere = places.filter(
        (each) => !samePlace(each, input.cwd) && !said.includes(each),
      );
      return toldRun(command, [
        ...notes,
        ...(name === undefined || SHELL.test(name) ? [] : [oneLine(`${words.tool}: ${name}`)]),
        ...given(gives, quiet),
        ...elsewhere.map((each) => oneLine(`${words.in}: ${each}`)),
      ]);
    }
    // By its kind and, where it says more, its name.
    const known = Object.hasOwn(DOES, kind) ? DOES[kind as keyof typeof DOES] : undefined;
    const does = kind && kind !== 'other' ? (known ? words[known] : kind) : undefined;
    const named = name !== undefined && name !== title && name !== kind && !SHELL.test(name);
    const is = does ? (named ? `${does} (${name})` : does) : named ? name : undefined;
    const head = is ? `${is}: ${title}` : String(title);
    const only = places.length < 2 ? [title, ...places] : [title];
    for (const key of ['path', 'file_path', 'filePath', 'url'])
      if (only.includes(gives[key])) told.push(key);
    // The change as the agent draws it, unless its own texts say it whole.
    const drawn = (call.content ?? []).flatMap((each: Line) => {
      if (each?.type !== 'diff') return [asCame(each)];
      const { path, oldText, newText } = each;
      const [before, after] = [String(oldText ?? ''), String(newText ?? '')];
      const more = unknown(each, ['type', 'path', 'oldText', 'newText']);
      const alone = only.includes(path);
      if (alone && more.length === 0 && says(gives, before, after)) return [];
      return [...(alone ? [] : [oneLine(`${path}:`)]), ...more, ...changedLines(before, after)];
    });
    return {
      what: [
        ...notes,
        oneLine(head),
        ...places.filter((each) => each !== title).map(oneLine),
        ...given(gives, told),
        ...drawn,
      ].join('\n'),
    };
  };

  const update = (update: Line) => {
    const kind = update.sessionUpdate;
    if (kind === 'config_option_update') options = update.configOptions ?? options;
    if (kind === 'current_mode_update') mode = update.currentModeId ?? mode;
    if (kind === 'usage_update' && s.busy && typeof update.used === 'number' && update.used > 0)
      context = update.used;
    if (kind === 'agent_message_chunk' && update.content?.type === 'text') {
      if (update.messageId !== message) s.block();
      message = update.messageId;
      heard = Date.now();
      s.text(String(update.content.text ?? ''));
    }
    if (kind !== 'tool_call' && kind !== 'tool_call_update') return;
    const id = String(update.toolCallId);
    const call = { ...calls.get(id), ...update };
    calls.set(id, call);
    if (kind === 'tool_call')
      s.tool(id, commandOf(call) ?? String(call.title ?? words.tool.toLowerCase()));
    if (call.status === 'completed' || call.status === 'failed')
      s.toolDone(id, call.status === 'failed');
  };

  const read = (line: Line) => {
    if (line.id !== undefined && line.method === undefined) {
      const { error } = line;
      const said = error
        ? `${error.message}${error.data ? ` ${JSON.stringify(error.data)}` : ''}`
        : undefined;
      s.settle(
        String(line.id),
        line.result ?? {},
        said === undefined
          ? undefined
          : { kind: error.code === AUTH_REQUIRED ? 'signed-out' : startFailure(said), said },
      );
      return;
    }
    if (line.method === 'session/request_permission') {
      const { toolCall, options: offered = [] } = line.params ?? {};
      const before = calls.get(String(toolCall?.toolCallId));
      const call = { ...before, ...toolCall };
      // Told when the call began, and maybe left out here.
      if (Object.keys(toolCall?.rawInput ?? {}).length === 0) call.rawInput = before?.rawInput;
      const ask = { id: line.id, options: offered };
      const { what, alone } = wanted(call, ask, unknown(line.params, REQUEST));
      // Unasked only for a command it runs itself and nothing more, and only this once: an "always"
      // would let it run whatever it takes for the same thing later.
      if (alone !== undefined && isPlainCall(alone, input.allowed) && once(ask, 'allow'))
        return select(ask, true);
      asked.set(String(line.id), ask);
      s.ask(String(line.id), what);
      return;
    }
    // A request we did not offer to serve is refused, never left waiting.
    if (line.id !== undefined) {
      s.write({ jsonrpc: '2.0', id: line.id, error: { code: -32601, message: 'not offered' } });
      return;
    }
    if (line.method === 'session/update' && line.params?.sessionId === sessionId)
      update(line.params.update ?? {});
  };

  // Its answer to the prompt: the turn is over, once its last words are in.
  const finish = async (failed: Failed | undefined) => {
    const from = Date.now();
    while (
      s.busy &&
      Date.now() - Math.max(from, heard) < (s.wrote || s.acted || failed ? LATE_MS : NONE_MS)
    )
      await new Promise((done) => setTimeout(done, 25));
    if (!s.busy) return;
    const wordless = !s.wrote && !s.acted && !s.stopping;
    const why =
      failed ??
      (wordless
        ? { kind: 'protocol' as const, said: 'the turn ended with no words that could be read' }
        : undefined);
    if (!why) rules = undefined;
    calls.clear();
    s.done(why);
  };

  const open = async (resume: string | undefined, capabilities: Line) => {
    const where = { cwd: input.cwd, mcpServers: [] };
    if (resume) {
      const method = capabilities.sessionCapabilities?.resume
        ? 'session/resume'
        : capabilities.loadSession
          ? 'session/load'
          : undefined;
      if (method) {
        try {
          const said = await request(method, { ...where, sessionId: resume });
          return { said, id: resume, resumed: true };
        } catch (error) {
          const { kind } = error as HarnessError;
          if (kind === 'silent' || kind === 'signed-out') throw error;
        }
      }
    }
    const said = await request('session/new', where);
    if (!said.sessionId) throw new HarnessError('protocol', 'it opened no session');
    return { said, id: String(said.sessionId), resumed: false };
  };

  return {
    async start() {
      try {
        s.open(input.args ?? [], read);
        const hello = await request('initialize', {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: 'otea', version: '1' },
        });
        if (hello.protocolVersion !== 1)
          throw new HarnessError('protocol', `it speaks protocol ${hello.protocolVersion}`);
        const capabilities = hello.agentCapabilities ?? {};
        pictures = capabilities.promptCapabilities?.image === true;
        const { said, id, resumed } = await open(input.resume, capabilities);
        sessionId = id;
        rules = resumed ? undefined : input.instructions;
        // Some list them in the answer, others in an update that may be in already.
        options = said?.configOptions ?? options;
        modes = said?.modes?.availableModes ?? [];
        mode = optionOf('mode')?.currentValue ?? said?.modes?.currentModeId;
        const efforts = choices(optionOf('thought_level')).map((each) => String(each.value));
        const offered = choices(optionOf('model'));
        const models: LinkModel[] = (
          offered.length
            ? offered.map((each) => ({ id: each.value, name: each.name, about: each.description }))
            : (said?.models?.availableModels ?? []).map((each: Line) => ({
                id: each.modelId,
                name: each.name,
                about: each.description,
              }))
        ).map((each: Line) => ({
          id: String(each.id),
          name: String(each.name ?? each.id),
          ...(each.about ? { about: String(each.about) } : {}),
          efforts,
        }));

        const modeOf = listed();
        const permissions = [...modeOf.keys()];
        let permission = [...modeOf].find(([, each]) => each === mode)?.[0];
        // The one asked for (`auto` when none is), else a stricter one, never a looser one. One
        // that would run looser and has neither is not started. A planning mode is not one of
        // them: it could not run `otea`. An agent with none of these says none (OpenCode lists
        // a build mode and a planning one): what it asks is what its own settings say.
        const target = input.permission ?? 'auto';
        const wanted = PERMISSIONS.slice(0, PERMISSIONS.indexOf(target) + 1)
          .reverse()
          .find((each) => modeOf.has(each));
        if (wanted && wanted !== permission) {
          await setMode(wanted);
          permission = wanted;
        } else if (
          !wanted &&
          permission &&
          PERMISSIONS.indexOf(permission) > PERMISSIONS.indexOf(target)
        )
          throw new HarnessError(
            'permission',
            `it has no mode as strict as '${target}' and would run with '${permission}'`,
          );
        // A model or an effort it no longer has leaves the one it starts with.
        if (input.model && models.some((each) => each.id === input.model)) {
          if (optionOf('model')) await setOption('model', input.model);
          else await request('session/set_model', { sessionId, modelId: input.model });
        }
        if (input.effort && efforts.includes(input.effort))
          await setOption('thought_level', input.effort);

        const model =
          optionOf('model')?.currentValue ?? input.model ?? said?.models?.currentModelId;
        const effort = optionOf('thought_level')?.currentValue;
        const version = hello.agentInfo?.version;
        s.ready();
        return {
          // Without a way to open it again there is nothing to keep.
          ...(capabilities.loadSession || capabilities.sessionCapabilities?.resume
            ? { session: sessionId }
            : {}),
          resumed,
          pid: s.pid,
          ...(version ? { version: String(version) } : {}),
          models,
          ...(model ? { model: String(model) } : {}),
          ...(effort ? { effort: String(effort) } : {}),
          permissions,
          ...(permission ? { permission } : {}),
        };
      } catch (error) {
        return await s.abort(error);
      }
    },
    send(text, shown = []) {
      s.turn();
      heard = 0;
      message = undefined;
      calls.clear();
      const prompt = [
        ...(rules ? [{ type: 'text', text: rules }] : []),
        ...(pictures
          ? shown.map(({ type, data }) => ({
              type: 'image',
              mimeType: type,
              data: data.toString('base64'),
            }))
          : shown.map(() => ({ type: 'text', text: '[A picture you cannot be shown.]' }))),
        { type: 'text', text },
      ];
      // It lasts what the turn lasts: the silence limit watches it.
      request('session/prompt', { sessionId, prompt }, 0).then(
        ({ stopReason }) =>
          finish(stopReason === 'refusal' ? { kind: 'refused', said: 'it refused' } : undefined),
        (error: HarnessError) => finish(turnFailure(error.said ?? error.message)),
      );
    },
    async stop({ gentle } = {}) {
      // The protocol has a cancelled turn end all it was doing, work in the background included.
      if (gentle || !s.stop()) return;
      for (const [id, ask] of asked) {
        select(ask, undefined);
        s.askGone(id);
      }
      asked.clear();
      s.write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
    },
    answer(id, yes) {
      const ask = asked.get(id);
      asked.delete(id);
      if (s.answered(id) && ask) select(ask, yes);
    },
    // The protocol lets all three change while it answers.
    async setModel(id) {
      if (optionOf('model')) await setOption('model', id);
      else await request('session/set_model', { sessionId, modelId: id });
      return 'now';
    },
    async setEffort(effort) {
      if (!optionOf('thought_level')) throw new HarnessError('refused', 'it has no effort to set');
      await setOption('thought_level', effort);
      return 'now';
    },
    async setPermission(permission) {
      await setMode(permission);
      return 'now';
    },
    // The protocol says what the conversation fills and costs; it has no plan windows.
    async usage() {
      return { windows: [] };
    },
    close: () => s.close(),
  };
};
