// What of a run answers the question: the first turn, up to the program's first result. When the
// answer takes long enough Otea begins turns of its own after it (a worker to launch for the queued
// items nobody works), which the bench let run inside some runs and not others; they are left out of
// the answer and of the numbers here, and stay whole in the raw records.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const words = (text) => text.match(/"[^"]*"|'[^']*'|[^\s,]+/g) ?? [];

// How many searches a command runs, and how many search strings they carry: a shell loop over a
// list runs its search once per entry.
export function searchesIn(command) {
  let runs = 0;
  let queries = 0;
  let rest = command;
  const loops = [
    /for (\w+) in ([^;\n]*);\s*do([\s\S]*?)\bdone\b/g,
    /foreach\s*\(\s*\$(\w+) in ([^)]*)\)\s*\{([\s\S]*?)\}/g,
  ];
  for (const loop of loops)
    rest = rest.replace(loop, (all, name, list, body) => {
      const each = (body.match(/otea(\.cmd)? search\b[^;&|\n}]*/g) ?? []).filter((call) =>
        call.includes(`$${name}`),
      ).length;
      if (!each) return all;
      runs += each * words(list).length;
      queries += each * words(list).length;
      return ' ';
    });
  for (const call of rest.match(/otea(\.cmd)? search\b(?:"[^"]*"|'[^']*'|[^;&|\n<>}"'])*/g) ?? []) {
    if (/--help/.test(call)) continue;
    runs += 1;
    const given = call.replace(/^otea(\.cmd)? search/, '').split(/ --| 2$/)[0];
    queries += Math.max(1, (given.match(/"[^"]*"|'[^']*'/g) ?? []).length);
  }
  return { runs, queries };
}

export function firstTurn(folder, name) {
  const record = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
  const lines = readFileSync(join(folder, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const commands = [];
  const requests = new Map();
  const asks = new Set();
  let current;
  let first;
  let results = 0;
  let refused = 0;
  for (const { at, dir, line } of lines) {
    if (dir !== 'out' || !line) continue;
    if (line.type === 'result') {
      results += 1;
      first ??= { at, cost: line.total_cost_usd };
    }
    if (first) continue;
    if (line.type === 'stream_event' && !line.parent_tool_use_id) {
      if (line.event.type === 'message_start') {
        current = line.event.message.id;
        requests.set(current, { usage: line.event.message.usage, output: 0 });
      }
      if (line.event.type === 'message_delta' && requests.has(current))
        requests.get(current).output = line.event.usage?.output_tokens ?? 0;
    }
    if (line.type === 'assistant')
      for (const block of line.message.content ?? [])
        if (block.type === 'tool_use')
          commands.push({
            tool: block.name,
            command: String(
              block.input.command ?? block.input.pattern ?? block.input.file_path ?? '',
            ),
          });
    if (line.type === 'control_request' && line.request.subtype === 'can_use_tool')
      asks.add(line.request.tool_use_id);
    if (line.type === 'user' && Array.isArray(line.message?.content))
      for (const block of line.message.content)
        if (block.type === 'tool_result' && block.is_error && asks.has(block.tool_use_id))
          refused += 1;
  }
  let tokens = 0;
  let output = 0;
  for (const { usage, output: out } of requests.values()) {
    tokens +=
      (usage.input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      out;
    output += out;
  }
  const searches = commands
    .filter(({ tool }) => tool === 'Bash' || tool === 'PowerShell')
    .map(({ command }) => searchesIn(command));
  // With later turns, what came after the reply to the question is theirs.
  const at = record.replies.findIndex((reply) => reply.replyTo === record.id);
  const replies = results > 1 ? record.replies.slice(0, at + 1) : record.replies;
  // Of the records, the first turn wrote topics and rules only in those runs (no command of theirs
  // wrote on an item before the first result: checked).
  const topics = new Set(
    record.writes
      .filter((w) => w.startsWith('talk_topic_turns') && w.includes(`root=${record.id};`))
      .map((w) => /topic=(\d+)/.exec(w)?.[1]),
  );
  const writes =
    results > 1
      ? record.writes.filter(
          (w) =>
            (w.startsWith('talk_topic_turns') && w.includes(`root=${record.id};`)) ||
            (w.startsWith('talk_topics ') && topics.has(/id=(\d+)/.exec(w)?.[1])) ||
            /^(rules|rule_)/.test(w),
        )
      : record.writes;
  return {
    answer: replies.map((reply) => reply.text).join('\n\n'),
    writes,
    laterTurns: results - 1,
    seconds: (first.at - record.at) / 1000,
    cost: first.cost,
    tokens,
    output,
    commands: commands.length,
    searchCommands: searches.filter((s) => s.runs).length,
    searches: searches.reduce((sum, s) => sum + s.runs, 0),
    queries: searches.reduce((sum, s) => sum + s.queries, 0),
    refused,
    whole: { seconds: record.seconds, cost: record.sessionCost, replies: record.replies.length },
    quota: record.quota?.weekly,
    started: record.started,
  };
}
