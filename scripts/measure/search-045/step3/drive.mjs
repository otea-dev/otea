// Drives a world whose assistant the package's server runs: one message of the person's by the
// desk's route, the permission requests answered by a rule, and what it cost and wrote. Cut from
// scripts/measure/hard-042.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DIR, endTree, homeOf, programsOf, readLog, serve, sleep } from './lib.mjs';

export function dbOf(dir = DIR) {
  const data = join(homeOf(dir), 'data');
  const db = new DatabaseSync(join(data, readdirSync(data)[0], 'otea.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

export function withDb(dir, work) {
  const db = dbOf(dir);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

// The tables that hold what the assistant writes in the records.
const RECORDS = [
  'items',
  'relations',
  'rules',
  'rule_cards',
  'rule_clashes',
  'rule_review',
  'rule_log',
  'talk_topics',
  'talk_topic_turns',
  'talk_topic_acts',
  'conversation_messages',
  'boards',
  'board_drafts',
  'board_versions',
  'bandeja_entries',
  'bandeja_questions',
  'evidence',
  'project',
  'item_priority',
  'item_rules',
  'check_changes',
];
const NOISE =
  /^(updated_at|read_at|heard_at|seen_at|seen_print|offer_print|offered_at|taken_by|offers|asked_at|lease_expires_at)$/;
const rowsOf = (db, table) =>
  new Map(
    db
      .prepare(`SELECT rowid AS _row, * FROM ${table}`)
      .all()
      .map(({ _row, ...row }) => [_row, row]),
  );
const told = (row) =>
  Object.entries(row)
    .filter(([name, value]) => value !== null && !NOISE.test(name))
    .map(([name, value]) => `${name}=${String(value).slice(0, 600)}`)
    .join('; ');

// Every write between two looks, one line each.
function written(was, db, message) {
  const lines = [];
  const topics = new Map(
    db
      .prepare('SELECT id, name FROM talk_topics')
      .all()
      .map((t) => [t.id, t.name]),
  );
  for (const table of RECORDS) {
    const now = rowsOf(db, table);
    for (const [key, row] of now) {
      const before = was.tables[table].get(key);
      // What was said to the person is the answer itself; the person's own message is not a write.
      if (table === 'conversation_messages' && !before) {
        if (row.author === 'assistant' && (row.action || row.about))
          lines.push(`card on a message: action=${row.action}; about=${row.about}`);
        continue;
      }
      if (!before) {
        const topic = table === 'talk_topic_turns' ? ` (topic «${topics.get(row.topic)}»)` : '';
        const older = table === 'talk_topic_turns' && row.root < message;
        lines.push(`${table} new${older ? ' (an older turn)' : ''}: ${told(row)}${topic}`);
        continue;
      }
      const moved = Object.keys(row).filter((c) => row[c] !== before[c] && !NOISE.test(c));
      if (moved.length)
        lines.push(
          `${table} changed (${row.id ?? row.root ?? key}): ${moved
            .map(
              (c) => `${c}: ${String(before[c]).slice(0, 300)} -> ${String(row[c]).slice(0, 600)}`,
            )
            .join('; ')}`,
        );
    }
    for (const [key, row] of was.tables[table])
      if (!now.has(key)) lines.push(`${table} removed: ${told(row)}`);
  }
  for (const e of db.prepare('SELECT * FROM events WHERE id > ?').all(was.event))
    if (e.actor_kind === 'agent')
      lines.push(`${e.type} on ${e.item_id} by ${e.actor_name}: ${String(e.data).slice(0, 900)}`);
  return lines;
}

// The script's answer to a permission request, the same for both arms: reading, arithmetic, Otea's
// own command and files under the world's .otea folder. Nothing that changes the code or leaves it,
// and no path that climbs out of the world or names the database.
const WORDS = new Set(
  '[ [[ otea git set-location cat ls head tail grep rg wc find echo cd pwd sort uniq cut date true test printf expr bc awk sed tr jq diff which basename dirname for foreach do done if then fi else seq column nl get-content get-childitem select-string select-object measure-object where-object foreach-object get-date write-output format-table format-list test-path sort-object out-string'.split(
    ' ',
  ),
);
export function allowed({ tool_name: tool, input }, dir = DIR) {
  const root = dir.replaceAll('\\', '/').toLowerCase();
  const posix = root.replace(/^([a-z]):/, '/$1');
  const slug = `${root.split('/').slice(-2).join('-')}-repo`.replace(/[^a-z0-9-]/g, '-');
  const saved = new RegExp(`/projects/[^/\\s'"]*${slug}/[^/\\s'"]+/tool-results/[^/\\s'"*]+`, 'g');
  const clean = (path) =>
    String(path ?? '')
      .replaceAll('\\', '/')
      .toLowerCase();
  const inside = (path) => {
    const p = clean(path);
    if (p.includes('..') || p.includes('otea.db')) return false;
    if (!/^([a-z]:|\/|~)/.test(p)) return true;
    if (new RegExp(`${saved.source}$`).test(p)) return true;
    return p === root || p.startsWith(`${root}/`) || p === posix || p.startsWith(`${posix}/`);
  };
  if (['Read', 'Glob', 'Grep'].includes(tool))
    return (
      inside(input.file_path ?? input.path ?? '') &&
      (tool !== 'Glob' || !clean(input.pattern).includes('..'))
    );
  if (['Edit', 'Write'].includes(tool))
    return inside(input.file_path) && clean(input.file_path).includes('.otea/tmp/');
  if (['Agent', 'Task', 'TaskOutput', 'TaskStop'].includes(tool)) return true;
  if (tool !== 'Bash' && tool !== 'PowerShell') return false;
  const command = String(input.command);
  const whole = clean(command).replace(
    new RegExp(`[^\\s'"=]*${saved.source}`, 'g'),
    'saved-output',
  );
  if (
    /\b(curl|wget|taskkill|stop-process|pkill|kill|ssh|scp|rm|remove-item|sqlite3)\b|--force|reset --hard|git clean|git (-c \S+ )?push|-delete\b|-exec\b|sed [^|;]*-i|~\/|\$home|\.claude|\.ssh|npm |(^|[\s'"=/])\.\.(\/|$|[\s'"])|otea\.db|otea_home|\$env:/.test(
      whole,
    )
  )
    return false;
  const bare = whole
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\s*\1\b/g, ' ')
    .replace(/@'[\s\S]*?\n'@|'[^']*'|"(\\.|[^"\\])*"/g, 'x')
    .replace(/[12]?>&[12]|[12]?>>?\s*(\/dev\/null|\$null|\.otea\/tmp\/[\w.-]+(?![\w./\\-]))/g, ' ');
  if (/>/.test(bare)) return false;
  const absolute = whole.match(/(?<![\w.])([a-z]:\/|\/(c|d|users|tmp|etc|home)\/)[^\s'"]*/g) ?? [];
  if (absolute.some((path) => !inside(path))) return false;
  return bare
    .split(/&&|\|\||[;|\n&]|\$\(|\)|\(|\{|\}/)
    .map((part) => part.trim().replace(/^(\$\w+\s*=\s*|\w+=)+/, ''))
    .filter((part) => part && !/^([<>$\d]|x$|-|_|[/*+%] +\d)/.test(part))
    .every((part) => WORDS.has(part.split(/\s+/)[0]));
}

const sum = (into, usage) => {
  into.input += usage.input_tokens ?? 0;
  into.read += usage.cache_read_input_tokens ?? 0;
  const made = usage.cache_creation;
  into.write1h += made?.ephemeral_1h_input_tokens ?? 0;
  into.write5m +=
    made?.ephemeral_5m_input_tokens ?? (made ? 0 : (usage.cache_creation_input_tokens ?? 0));
};
export const price = ({ input, read, write1h, write5m, output }) =>
  (input * 2 + output * 10 + write1h * 4 + write5m * 2.5 + read * 0.1) / 1e6;

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? []).map((each) => each.text ?? `[${each.type}]`).join('\n');

// What the program said between two points of its log.
export function measure(lines, at) {
  const requests = new Map();
  const uses = new Map();
  const sessions = new Set();
  let current;
  let end;
  let result;
  for (const { at: when, dir, line } of lines) {
    if (dir !== 'out') continue;
    if (line.session_id) sessions.add(line.session_id);
    if (line.type === 'stream_event' && !line.parent_tool_use_id) {
      const { event } = line;
      if (event.type === 'message_start') {
        current = event.message.id;
        requests.set(current, { usage: event.message.usage, output: 0 });
      }
      if (event.type === 'message_delta' && requests.has(current))
        requests.get(current).output = event.usage?.output_tokens ?? 0;
    }
    if (line.type === 'assistant')
      for (const block of line.message.content ?? [])
        if (block.type === 'tool_use')
          uses.set(block.id, {
            tool: block.name,
            sub: !!line.parent_tool_use_id,
            command: String(
              block.input.command ?? block.input.file_path ?? block.input.pattern ?? '',
            ).slice(0, 2000),
            path: block.input.path,
          });
    if (line.type === 'user' && Array.isArray(line.message?.content))
      for (const block of line.message.content)
        if (block.type === 'tool_result' && uses.has(block.tool_use_id))
          Object.assign(uses.get(block.tool_use_id), {
            error: !!block.is_error,
            output: textOf(block.content).slice(0, 8000),
          });
    if (line.type === 'result') {
      end = when;
      result = line;
    }
  }
  const tokens = { input: 0, read: 0, write1h: 0, write5m: 0, output: 0 };
  for (const { usage, output } of requests.values()) {
    sum(tokens, usage);
    tokens.output += output;
  }
  const commands = [...uses.values()];
  return {
    requests: requests.size,
    tokens,
    // The main thread's own tokens priced, and what the program says the session cost (subagents in).
    cost: price(tokens),
    sessionCost: result?.total_cost_usd,
    modelUsage: result?.modelUsage,
    stop: result?.subtype,
    commands,
    sessions: [...sessions],
    seconds: end ? (end - at) / 1000 : null,
  };
}

export function quotaOf(lines) {
  const info = lines.filter(({ line }) => line?.type === 'rate_limit_event').at(-1)
    ?.line.rate_limit_info;
  if (!info) return undefined;
  const windows = info.unifiedWindows ?? {};
  return {
    status: info.status,
    type: info.rateLimitType,
    resetsAt: info.resetsAt,
    overage: info.isUsingOverage,
    weekly: windows.seven_day?.utilization,
    // The program names the five-hour window only when it has something to say about it.
    fiveHour:
      windows.five_hour?.utilization ??
      (info.rateLimitType === 'five_hour' ? info.utilization : undefined),
    fiveHourResetsAt:
      windows.five_hour?.resetsAt ??
      (info.rateLimitType === 'five_hour' ? info.resetsAt : undefined),
    raw: info,
  };
}

const users = (lines) => lines.filter((l) => l.dir === 'in' && l.line.type === 'user');
const results = (lines) => lines.filter((l) => l.dir === 'out' && l.line.type === 'result');

export async function drive({ dir = DIR, log }) {
  const server = await serve({ dir, log });
  const denied = [];
  const asked = [];
  const answered = new Set();
  const permit = async (link) => {
    const asks = link?.asks ?? [];
    if (asks.length === 0) return;
    const wanted = readLog(log)
      .map(({ line }) => line)
      .filter((l) => l?.type === 'control_request' && l.request?.subtype === 'can_use_tool')
      .filter((l) => !answered.has(l.request_id));
    for (const [at, ask] of asks.entries()) {
      const request = wanted[at]?.request;
      if (!request) return;
      const yes = allowed(request, dir);
      const said = `${request.tool_name} ${JSON.stringify(request.input).slice(0, 400)}`;
      asked.push({ yes, said });
      if (!yes) denied.push(said);
      answered.add(wanted[at].request_id);
      await server.api(`/assistant/asks/${encodeURIComponent(ask.id)}`, { yes });
    }
  };
  const view = async () => (await server.api('/assistant')).link;
  const conversation = async () => server.api('/conversation?limit=80');
  const quiet = () => {
    const lines = readLog(log);
    return { lines, last: lines.at(-1)?.at, done: results(lines).length >= users(lines).length };
  };

  const ready = async () => {
    for (let n = 0; ; n++) {
      const link = await view();
      await permit(link);
      if (link.state === 'failed') throw new Error(`link failed: ${JSON.stringify(link.failure)}`);
      if (link.state === 'ready' && quiet().done) return;
      if (n > 150) throw new Error(`the assistant never connected: ${JSON.stringify(link)}`);
      await sleep(800);
    }
  };

  const settle = async () => {
    const began = Date.now();
    for (;;) {
      await sleep(800);
      const link = await view();
      await permit(link);
      if (link.state === 'failed') throw new Error(`link failed: ${JSON.stringify(link.failure)}`);
      const { last = began, done } = quiet();
      if (done && link.state !== 'working' && link.state !== 'starting' && Date.now() - last > 9000)
        return;
      if (Date.now() - began > 300_000) throw new Error('time limit');
      if (Date.now() - last > 200_000 && Date.now() - began > 200_000) throw new Error('stalled');
    }
  };

  const snapshotOf = () =>
    withDb(dir, (db) => ({
      tables: Object.fromEntries(RECORDS.map((table) => [table, rowsOf(db, table)])),
      event: db.prepare('SELECT max(id) AS n FROM events').get().n ?? 0,
    }));

  // Says one message and waits: the answer recorded and the turn ended.
  const say = async (text) => {
    const before = snapshotOf();
    const lines = readLog(log).length;
    const since = users(readLog(log)).length;
    const at = Date.now();
    const message = await server.api('/conversation/messages', { text });
    for (;;) {
      await sleep(700);
      const link = await view();
      await permit(link);
      if (link.state === 'failed') throw new Error(`link failed: ${JSON.stringify(link.failure)}`);
      const talk = await conversation();
      if (talk.messages.some((m) => m.author === 'assistant' && m.replyTo === message.id)) break;
      const now = quiet();
      const last = now.last ?? at;
      // It ended its turns and said nothing that answers this one.
      if (
        users(now.lines).length > since &&
        now.done &&
        link.state === 'ready' &&
        Date.now() - last > 30_000
      )
        break;
      if (Date.now() - at > 420_000) throw new Error('time limit');
      if (Date.now() - last > 200_000 && Date.now() - at > 200_000) throw new Error('stalled');
    }
    await settle();
    const got = readLog(log).slice(lines);
    const talk = await conversation();
    const replies = talk.messages.filter((m) => m.id > message.id && m.author !== 'person');
    return {
      at,
      id: message.id,
      text,
      answer: replies
        .map((m) => `${m.text}${m.options?.length ? ` ${JSON.stringify(m.options)}` : ''}`)
        .join('\n'),
      replies: replies.map((m) => ({ id: m.id, replyTo: m.replyTo, text: m.text })),
      ...measure(got, at),
      turns: users(got).map((l) => JSON.stringify(l.line.message.content).slice(0, 6000)),
      writes: withDb(dir, (db) => written(before, db, message.id)),
      quota: quotaOf(readLog(log)),
    };
  };

  return {
    server,
    api: (...args) => server.api(...args),
    say,
    ready,
    conversation,
    asked,
    denied,
    async close() {
      await server.stop();
      for (const pid of programsOf(log)) endTree(pid);
    },
  };
}
