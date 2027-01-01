import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LinkModel, Permission, PlanWindow, TurnUsage } from '../core/assistant-link.ts';
import { compactAt } from './compact-at.ts';
import { isSignedOut, turnFailure } from './failures.ts';
import { type Session, session } from './session.ts';
import { oneLine, toldIn, toldRun } from './told.ts';
import { type Began, type Connect, HarnessError } from './types.ts';
import { type Words, wordsIn } from './words.ts';

// Claude Code, the person's own, kept open over its stream-json protocol. Otea never sees a
// credential.

const MODES: Record<Permission, string> = {
  ask: 'default',
  edits: 'acceptEdits',
  auto: 'auto',
  full: 'bypassPermissions',
};

// biome-ignore lint/suspicious/noExplicitAny: the program's lines, checked field by field
type Line = any;

// What a tool is about to do, in few words: the command or the file, as the program gives it.
function what(name: string, input: Line): string {
  if (typeof input?.command === 'string') return input.command;
  const about = input?.file_path ?? input?.url ?? input?.query ?? input?.description;
  return typeof about === 'string' ? `${name}: ${about}` : name;
}

// The tools that launch an agent of its own.
const AGENT_TOOLS = new Set(['Agent', 'Task']);

// Whether what an agent of its own runs is a wait of Otea's and nothing else: it does no work, and
// ending it loses none. A command is one only whole (at most after a `cd` to its folder): anything
// joined to it may be work, and in doubt it is.
const WAITS =
  /^(?:cd[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|<>`"']+)[ \t]*&&[ \t]*)?otea(?:\.cmd)?[ \t]+(?:wait\b|(?:notes[ \t]+take|handoff|ask)\b[^;&|<>`\r\n]*--wait\b)[^;&|<>`\r\n]*$/;
const onlyWaits = (name: string, input: Line): boolean => {
  if (name === 'mcp__otea__wait') return true;
  if (name === 'mcp__otea__handoff' || name === 'mcp__otea__ask') return input?.wait === true;
  if (typeof input?.command !== 'string' || input.command.includes('$(')) return false;
  return WAITS.test(input.command.replace(/2>&1/g, '').trim());
};

// The name a command takes or holds an item as. Not a command that only reads, which may name
// another agent.
const TAKES =
  /\botea(?:\.cmd)?[ \t]+(?:claim|next|handoff|heartbeat)\b[^;&|\r\n]*?[ \t]--as[ \t=]+([^\s;&|<>`"']+)/;
const takenAs = (input: Line): string | undefined =>
  typeof input?.command === 'string' ? TAKES.exec(input.command)?.[1] : undefined;

// What it is started without: what neither the assistant nor an agent it launches needs, which
// inherits the cut. They would add their descriptions to every request. Its questions come in words
// (a yes or no is all the page can answer), Otea schedules and notifies, it offers no plan mode, and
// nothing of the work is published or reported through them. A name an older version does not know
// is ignored.
const UNUSED = [
  'AskUserQuestion',
  'Workflow',
  'Artifact',
  'ReportFindings',
  'ScheduleWakeup',
  'CronCreate',
  'CronDelete',
  'CronList',
  'PushNotification',
  'RemoteTrigger',
  'EnterPlanMode',
  'ExitPlanMode',
];

// The window it compacts the conversation within: it compacts about KEPT_FREE tokens before it is
// full (at 117,000 of 150,000, measured), and never beyond the model's own window. A person who
// set a smaller one keeps theirs. CLAUDE_CODE_AUTO_COMPACT_WINDOW wins over it, being theirs. The option came with 2.1.221:
// one that does not know it is started without it. A running program cannot have it changed
// (neither its settings at run time nor a change of model moves it), so theirs is checked when the
// session starts, and a model changed in the session takes it from the next start.
const KEPT_FREE = 33_000;
const NO_WINDOW_OPTION = /unknown option '?--autocompact'?/;

// The starts that were to be without the window, remembered while this process lives, so the program
// is not opened twice each time: by what it is, where it runs and with which model. Each start still
// checks that it holds. `version`: of the program that did not know the option.
type Without = { why: 'old' | 'theirs'; version?: string };
const without = new Map<string, Without>();

// Where the person's settings are, the one that stands first.
const SCOPES = ['policySettings', 'localSettings', 'projectSettings', 'userSettings'];

// The window the person set for this model (not what Otea passed it), as Claude Code takes it: from
// the highest scope that sets one, there its own for the model before the one for every model.
function theirWindow(sources: Line, model: unknown): number | undefined {
  const id = typeof model === 'string' ? model.replace(/\[1m\]$/, '') : '';
  for (const scope of SCOPES) {
    const settings = (Array.isArray(sources) ? sources : []).find(
      (each: Line) => each?.source === scope,
    )?.settings;
    const sizes = settings?.modelSettings;
    const mine = (sizes?.[id] ?? sizes?.[id.replace(/-\d{8}$/, '')])?.autoCompactWindow;
    const window = mine ?? settings?.autoCompactWindow;
    if (typeof window === 'number') return window;
  }
  return undefined;
}

// The tokens of a request's context: what was sent new, read from the cache and written to it.
function contextOf(usage: Line): number | undefined {
  if (typeof usage?.input_tokens !== 'number') return undefined;
  const count = (each: unknown) => (typeof each === 'number' ? each : 0);
  const sum =
    usage.input_tokens +
    count(usage.cache_read_input_tokens) +
    count(usage.cache_creation_input_tokens);
  return sum > 0 ? sum : undefined;
}

// The requests of a turn to the model, as its lines say them: its own only, never a helper's.
function counter() {
  const requests = new Map<string, { context?: number; output?: number }>();
  let current = '';
  let compacted = false;
  const request = (id: unknown, usage: Line) => {
    current = typeof id === 'string' ? id : `request ${requests.size}`;
    const context = contextOf(usage);
    if (!requests.has(current)) requests.set(current, {});
    const mine = requests.get(current) as { context?: number };
    if (context !== undefined) mine.context = context;
  };
  return {
    request,
    // A whole message: the same request again, or one a version with no pieces says. One Claude Code
    // wrote itself is no request.
    message(message: Line) {
      if (message?.model === '<synthetic>' || !message?.usage || !message.id) return;
      const before = current;
      request(message.id, message.usage);
      current = before || current;
    },
    answered(usage: Line) {
      const mine = requests.get(current);
      if (mine && typeof usage?.output_tokens === 'number') mine.output = usage.output_tokens;
    },
    compact() {
      compacted = true;
    },
    // What was counted is another turn's.
    drop() {
      requests.clear();
      current = '';
    },
    take(): TurnUsage {
      const all = [...requests.values()];
      const last = all.at(-1);
      const outputs = all.map((each) => each.output);
      const usage: TurnUsage = {
        ...(all[0]?.context === undefined ? {} : { first: all[0].context }),
        ...(last?.context === undefined ? {} : { context: last.context }),
        // One that was cut short never said what it wrote: then the sum is not the turn's.
        ...(all.length > 0 && outputs.every((each) => each !== undefined)
          ? { output: outputs.reduce<number>((sum, each) => sum + (each as number), 0) }
          : {}),
        ...(all.length > 0 ? { calls: all.length } : {}),
        compacted,
      };
      requests.clear();
      current = '';
      compacted = false;
      return usage;
    },
  };
}

// Its own tools, by the one thing each is asked about.
const ABOUT: Record<string, string> = {
  Bash: 'command',
  PowerShell: 'command',
  Read: 'file_path',
  Write: 'file_path',
  Edit: 'file_path',
  NotebookEdit: 'notebook_path',
  WebFetch: 'url',
  WebSearch: 'query',
};

// The tools whose name reads as what they do, said in Otea's words; any other keeps its own.
const SAID: Partial<Record<string, keyof Words>> = {
  Read: 'read',
  Write: 'write',
  Edit: 'edit',
  WebFetch: 'openPage',
  WebSearch: 'searchWeb',
};

// All that a yes would allow: the tool and its input, which is what the answer hands back to be run.
// What a request says beside them (why it asks, what a rule for it would be) changes nothing of it.
function wanted(name: string, input: Line, words: Words): string {
  const { given } = toldIn(words);
  const key = Object.hasOwn(ABOUT, name) ? (ABOUT[name] as string) : undefined;
  const about = key === undefined ? undefined : input?.[key];
  if (key === undefined || typeof about !== 'string')
    return [oneLine(name), ...given(input)].join('\n');
  if (key !== 'command') {
    const said = Object.hasOwn(SAID, name) ? (words[SAID[name] as keyof Words] as string) : name;
    return [oneLine(`${said}: ${about}`), ...given(input, [key])].join('\n');
  }
  const { dangerouslyDisableSandbox: out, ...rest } = input;
  return toldRun(about, [
    ...(out ? [words.outsideSandbox] : []),
    ...given(rest, ['command', 'description', 'timeout']),
  ]).what;
}

// The rules are given as a file: they are longer than a command line may be on Windows.
function rulesFile(text: string): { path: string; remove: () => void } {
  const folder = mkdtempSync(join(tmpdir(), 'otea-rules-'));
  const path = join(folder, 'rules.md');
  writeFileSync(path, text, { mode: 0o600 });
  return { path, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

// The model it starts with is listed as `default`, «Default (recommended)»: the desk says which
// model that is, by its twin in the list or else by the head of its description, and keeps its
// words as what is said about it.
function described(model: Line, listed: readonly Line[]): { name: string; about?: string } {
  const shown = String(model.displayName ?? model.value);
  const described = model.description ? String(model.description) : undefined;
  if (model.value !== 'default') return { name: shown, ...(described ? { about: described } : {}) };
  const twin = listed.find(
    (each) => each.value !== 'default' && each.resolvedModel === model.resolvedModel,
  );
  const head = described?.includes(' · ') ? described.split(' · ')[0] : undefined;
  return { name: String(twin?.displayName ?? head ?? shown), about: shown };
}

export const claude: Connect = (input) => {
  const window = compactAt(input.start) + KEPT_FREE;
  const count = counter();
  const words = wordsIn(input.lang);
  const begun = () => session(input, count.take);
  let live = begun();
  const place = JSON.stringify([
    input.command,
    input.prefix,
    input.from ?? input.cwd,
    input.model ?? '',
  ]);
  // The requests that wait, with what each asked to run.
  const asked = new Map<string, unknown>();
  // The message written and not yet taken up: a turn the program began by itself may end first.
  let unread: string | undefined;
  let failedSay: string | undefined;
  // An agent of its own is at work in the background: an interrupt ends it, a command there goes on.
  let helpers = false;
  // Which of them only wait: the list of what runs behind, the launch each task came from, and the
  // launches whose agent's last command was a wait, or that are a wait left running themselves.
  let behind: { id: string; bash: boolean }[] | undefined;
  const launchedBy = new Map<string, string>();
  const waiting = new Set<string>();
  // The agent a helper works under, by its launch: from what it took an item with.
  const under = new Map<string, string>();
  // Those that do not only wait, each with that name where it is known. A launch with no list of
  // what runs behind yet is at least one and no number.
  const helpersAtWork = (): (string | undefined)[] | undefined => {
    if (behind === undefined) return helpers ? undefined : [];
    return behind
      .map(({ id }) => launchedBy.get(id) ?? '')
      .filter((launch) => !waiting.has(launch))
      .map((launch) => under.get(launch));
  };
  let closed = false;
  let models: LinkModel[] = [];
  let permissions: Permission[] = [];

  const control = async (s: Session, body: Record<string, unknown>): Promise<Line> => {
    const id = randomUUID();
    return await s.request<Line>(id, String(body.subtype), () =>
      s.write({ type: 'control_request', request_id: id, request: body }),
    );
  };

  // A request it cannot serve leaves the stop's own limit to end the turn.
  const interrupt = (s: Session) => control(s, { subtype: 'interrupt' }).catch(() => {});

  const respond = (s: Session, id: string, response: unknown) =>
    s.write({
      type: 'control_response',
      response: { subtype: 'success', request_id: id, response },
    });

  const read = (s: Session, line: Line) => {
    if (line.type === 'control_response') {
      const { request_id, subtype, response, error } = line.response ?? {};
      s.settle(
        request_id,
        response ?? {},
        subtype === 'success' ? undefined : { kind: 'refused', said: String(error ?? 'refused') },
      );
      return;
    }
    if (line.type === 'control_cancel_request') {
      asked.delete(line.request_id);
      s.askGone(line.request_id);
      return;
    }
    if (line.type === 'control_request') {
      const request = line.request ?? {};
      if (request.subtype !== 'can_use_tool') {
        // Nothing else is offered: refused, never left waiting.
        s.write({
          type: 'control_response',
          response: { subtype: 'error', request_id: line.request_id, error: 'not offered' },
        });
        return;
      }
      asked.set(line.request_id, request.input);
      s.ask(
        line.request_id,
        wanted(String(request.tool_name), request.input, words),
        request.decision_reason,
      );
      return;
    }
    if (line.type === 'system') {
      // A helper's is its own. Claude Code documents no mark for one: a line that carried none
      // could not be told from the assistant's.
      if (line.subtype === 'compact_boundary' && !line.parent_tool_use_id) count.compact();
      // Summarizing a long conversation says nothing for a while.
      if (line.subtype === 'status' && line.status === 'compacting') s.hold('compacting');
      else if (line.subtype === 'status' || line.subtype === 'compact_boundary')
        s.free('compacting');
      // The whole list of what runs in the background, each time it changes.
      if (line.subtype === 'background_tasks_changed') {
        behind = (line.tasks ?? []).map((task: Line) => ({
          id: String(task?.task_id),
          bash: task?.task_type === 'local_bash',
        }));
        helpers = behind?.some(({ bash }) => !bash) === true;
      }
      if (line.subtype === 'task_started' && line.tool_use_id)
        launchedBy.set(String(line.task_id), String(line.tool_use_id));
      return;
    }
    // A helper agent's own lines are its own: the person reads the assistant's.
    if (line.parent_tool_use_id) {
      const own: Line[] = Array.isArray(line.message?.content) ? line.message.content : [];
      for (const block of line.type === 'assistant' ? own : [])
        if (block.type === 'tool_use') {
          if (onlyWaits(block.name, block.input))
            waiting.add(line.parent_tool_use_id).add(String(block.id));
          else waiting.delete(line.parent_tool_use_id);
          const name = takenAs(block.input);
          if (name !== undefined) under.set(line.parent_tool_use_id, name);
        }
      return;
    }
    if (line.type === 'stream_event') {
      const { event } = line;
      if (event?.type === 'message_start') {
        s.ownTurn();
        if (event.message) count.request(event.message.id, event.message.usage);
      }
      if (event?.type === 'message_delta') count.answered(event.usage);
      // Text only: what it writes at length between two commands comes as a thinking block, a note
      // of it at most, which is not the person's to read; its text says to answer at the end.
      if (event?.type === 'content_block_start' && event.content_block?.type === 'text') s.block();
      if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta')
        s.text(event.delta.text);
      return;
    }
    const blocks: Line[] = Array.isArray(line.message?.content) ? line.message.content : [];
    if (line.type === 'assistant') {
      count.message(line.message);
      if (line.error) failedSay = String(line.error);
      for (const block of blocks)
        if (block.type === 'tool_use') {
          // From its launch: the list of what runs behind may come after the launch's result.
          if (AGENT_TOOLS.has(block.name) && block.input?.run_in_background !== false)
            helpers = true;
          if (onlyWaits(block.name, block.input)) waiting.add(String(block.id));
          s.ownTurn();
          s.tool(block.id, what(block.name, block.input));
        }
      return;
    }
    if (line.type === 'user') {
      if (line.isReplay && line.uuid === unread) {
        unread = undefined;
        // A stop asked while it waited stopped what ran then, not this.
        if (s.stopping) interrupt(s);
      }
      for (const block of blocks)
        if (block.type === 'tool_result') s.toolDone(block.tool_use_id, block.is_error === true);
      return;
    }
    if (line.type === 'result') {
      // The end of a turn of its own that was already running when the message was written: what it
      // cost is not the message's.
      if (line.origin?.kind === 'task-notification' && unread !== undefined) return count.drop();
      const said =
        typeof line.result === 'string' && line.result !== ''
          ? line.result
          : (line.errors?.join(' ') ?? String(line.subtype));
      const failed = line.is_error === true || line.subtype !== 'success';
      // The kind it tags its own message with, should its words for it change.
      const tagged = failedSay?.replace(/_/g, ' ');
      failedSay = undefined;
      unread = undefined;
      if (failed && !s.stopping) {
        s.done(tagged && isSignedOut(tagged) ? { kind: 'signed-out', said } : turnFailure(said));
        return;
      }
      // A version that names its pieces otherwise still gives the answer whole at the end.
      if (!s.wrote && !failed && typeof line.result === 'string') s.text(line.result);
      s.done(
        !s.wrote && !s.acted
          ? { kind: 'protocol', said: 'the turn ended with no words that could be read' }
          : undefined,
        !failed,
      );
    }
  };

  // 'theirs': the person set a smaller window than the one passed, so it is to be started again
  // without it. 'window': what was remembered does not hold, so it is to be started again with it.
  const openOnce = async (
    resume: string | undefined,
    capped: boolean,
    remembered: Without | undefined,
  ): Promise<Began | 'theirs' | 'window'> => {
    const s = live;
    const id = resume ?? randomUUID();
    const rules = rulesFile(input.instructions);
    // Claude Code refuses to run as root with the option that allows asking nothing.
    const root = process.getuid?.() === 0;
    const allowed = input.allowed.flatMap((each) => [`Bash(${each}:*)`, `PowerShell(${each}:*)`]);
    try {
      s.open(
        [
          ...['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
          ...['--include-partial-messages', '--replay-user-messages'],
          ...(resume ? ['--resume', id] : ['--session-id', id]),
          ...(input.model ? ['--model', input.model] : []),
          ...(input.effort ? ['--effort', input.effort] : []),
          '--permission-prompt-tool=stdio',
          // Only allows choosing it later; a session starts in the mode set below.
          ...(root ? [] : ['--allow-dangerously-skip-permissions']),
          ...(capped ? ['--autocompact', String(window)] : []),
          ...['--disallowedTools', ...UNUSED],
          ...(allowed.length ? ['--allowedTools', ...allowed] : []),
          ...['--append-system-prompt-file', rules.path],
        ],
        (line) => read(s, line),
      );
      const said = await control(s, { subtype: 'initialize' });
      // With no session, key or other service it still starts, and only its first turn would say so.
      const { tokenSource, apiKeySource, apiProvider } = said.account ?? {};
      if (tokenSource === 'none' && !apiKeySource && apiProvider === 'firstParty')
        throw new HarnessError('signed-out', 'nobody is signed in to Claude Code');
      const listed: Line[] = said.models ?? [];
      models = listed.map((each: Line) => ({
        id: String(each.value),
        ...(each.resolvedModel ? { exact: String(each.resolvedModel) } : {}),
        ...described(each, listed),
        efforts: each.supportedEffortLevels ?? [],
      }));
      const hasAuto =
        listed.some((each) => each.supportsAutoMode) ||
        !listed.some((each) => 'supportsAutoMode' in each);
      permissions = [
        'ask',
        'edits',
        ...(hasAuto ? ['auto' as const] : []),
        ...(root ? [] : ['full' as const]),
      ];
      // Set whatever the person's settings start in, so that what is shown is what runs.
      let permission = input.permission ?? (hasAuto ? 'auto' : 'ask');
      try {
        await control(s, { subtype: 'set_permission_mode', mode: MODES[permission] });
      } catch {
        permissions = permissions.filter((each) => each !== permission);
        permission = 'ask';
        await control(s, { subtype: 'set_permission_mode', mode: MODES.ask });
      }
      const settings = await control(s, { subtype: 'get_settings' }).catch(() => undefined);
      const applied = settings?.applied;
      const theirs = theirWindow(settings?.sources, applied?.model);
      const smaller = theirs !== undefined && theirs < window;
      const version = String(said.claude_code_version ?? '');
      const changed =
        (remembered?.why === 'theirs' && settings?.sources !== undefined && !smaller) ||
        (remembered?.why === 'old' && remembered.version !== version);
      if (changed || (capped && smaller)) {
        await s.close();
        return changed ? 'window' : 'theirs';
      }
      const known = without.get(place);
      if (!capped && known?.why === 'old') known.version = version;
      const model =
        input.model ??
        listed.find((each) => each.resolvedModel === applied?.model)?.value ??
        applied?.model;
      s.ready();
      const plan = said.account?.subscriptionType;
      return {
        session: id,
        resumed: resume !== undefined,
        pid: s.pid,
        ...(said.claude_code_version ? { version: String(said.claude_code_version) } : {}),
        models,
        ...(model ? { model: String(model) } : {}),
        ...(applied?.effort ? { effort: String(applied.effort) } : {}),
        permissions,
        permission,
        ...(plan ? { plan: String(plan) } : {}),
      };
    } catch (error) {
      return await s.abort(error);
    } finally {
      rules.remove();
    }
  };

  // Without the window for one that does not know the option, or whose person set a smaller one:
  // as remembered at once, and started again when it is found otherwise.
  const open = async (resume: string | undefined): Promise<Began> => {
    // What was remembered is checked once: what is found after is taken as it is.
    let remembered = without.get(place);
    let capped = remembered === undefined;
    for (;;) {
      try {
        const found = await openOnce(resume, capped, remembered);
        if (typeof found !== 'string') return found;
        capped = found === 'window';
        if (capped) without.delete(place);
        else without.set(place, { why: 'theirs' });
      } catch (error) {
        const old = error instanceof HarnessError && NO_WINDOW_OPTION.test(error.said ?? '');
        if (!capped || !old || closed) throw error;
        capped = false;
        without.set(place, { why: 'old' });
      }
      remembered = undefined;
      if (closed) throw new HarnessError('ended', 'closed');
      live = begun();
      forgetBehind();
    }
  };

  // Another program knows nothing of the one before's.
  const forgetBehind = () => {
    helpers = false;
    behind = undefined;
    launchedBy.clear();
    waiting.clear();
    under.clear();
  };

  return {
    async start() {
      if (!input.resume) return open(undefined);
      try {
        return await open(input.resume);
      } catch (error) {
        const kind = error instanceof HarnessError ? error.kind : undefined;
        if (kind === 'not-found' || kind === 'signed-out' || closed) throw error;
        live = begun();
        forgetBehind();
        return await open(undefined);
      }
    },
    send(text, pictures = []) {
      live.turn();
      failedSay = undefined;
      unread = randomUUID();
      const content = [
        ...pictures.map(({ type, data }) => ({
          type: 'image',
          source: { type: 'base64', media_type: type, data: data.toString('base64') },
        })),
        { type: 'text', text },
      ];
      live.write({
        type: 'user',
        uuid: unread,
        message: { role: 'user', content },
        parent_tool_use_id: null,
      });
    },
    helperAtWork: () => helpersAtWork()?.length !== 0,
    helpersAtWork,
    async stop({ gentle } = {}) {
      if (gentle && helpers) return;
      // Late, with the turn over, it would cut the next one.
      if (!live.stop(gentle)) return;
      for (const id of asked.keys()) {
        respond(live, id, { behavior: 'deny', message: 'The person stopped the turn.' });
        live.askGone(id);
      }
      asked.clear();
      await interrupt(live);
    },
    answer(id, yes) {
      const toolInput = asked.get(id);
      asked.delete(id);
      if (!live.answered(id)) return;
      respond(
        live,
        id,
        yes
          ? { behavior: 'allow', updatedInput: toolInput }
          : { behavior: 'deny', message: 'The person said no.' },
      );
    },
    async setModel(id) {
      await control(live, { subtype: 'set_model', model: id });
      return 'now';
    },
    async setEffort(effort) {
      await control(live, {
        subtype: 'apply_flag_settings',
        settings: { effortLevel: effort },
      });
      const now = (await control(live, { subtype: 'get_settings' })).applied?.effort;
      if (now !== undefined && now !== effort)
        throw new HarnessError('refused', `it runs with effort ${now ?? 'none'}`);
      return 'now';
    },
    async setPermission(permission) {
      const mode = MODES[permission];
      const now = (await control(live, { subtype: 'set_permission_mode', mode })).mode;
      if (now !== undefined && now !== mode)
        throw new HarnessError('refused', `it runs in the mode ${now}`);
      return 'now';
    },
    // Claude Code marks this answer as experimental: without it there are no windows, never a failure.
    async usage() {
      const said = await control(live, { subtype: 'get_usage', skip_behaviors: true }).catch(
        () => undefined,
      );
      const windows: PlanWindow[] = [];
      for (const [key, minutes] of [
        ['five_hour', 300],
        ['seven_day', 10_080],
      ] as const) {
        const each = said?.rate_limits?.[key];
        const percent = each?.utilization_precise ?? each?.utilization;
        if (typeof percent === 'number')
          windows.push({ minutes, percent, resetsAt: each.resets_at ?? null });
      }
      const plan = said?.subscription_type;
      return { ...(plan ? { plan: String(plan) } : {}), windows };
    },
    close() {
      closed = true;
      return live.close();
    },
  };
};
