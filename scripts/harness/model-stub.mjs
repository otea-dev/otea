// A model of ours for the contract check: it speaks the Anthropic Messages API (Claude Code), the
// OpenAI Responses API (Codex's only one) and the chat completions one (OpenCode) on 127.0.0.1, and
// answers what src/harness/contract.ts asks, always the same. So what is checked is the program, with
// no account and at no cost.
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? []).map((each) => each.text ?? textOf(each.content)).join('\n');

// One view of the three requests: what the rules say, what was said, the last message, the tools.
function read(path, body) {
  const messages = [];
  const tools = [...(body.tools ?? [])];
  let rules = [textOf(body.system), body.instructions ?? ''].join('\n');
  if (path.includes('/responses')) {
    // Codex's newest models get their tools inside the conversation.
    for (const each of body.input ?? []) {
      for (const tool of each.tools ?? []) tools.push(...(tool.tools ?? [tool]));
      if (each.type === 'message') messages.push({ role: each.role, content: each.content });
      else if (/_output$/.test(each.type)) messages.push({ role: 'tool', content: [] });
    }
  } else messages.push(...(body.messages ?? []));
  for (const each of messages)
    if (each.role === 'system' || each.role === 'developer') rules += textOf(each.content);
  const said = messages.filter((each) => each.role === 'user');
  const last = messages.at(-1);
  const parts = Array.isArray(last?.content) ? last.content : [];
  return {
    rules,
    // Codex's automatic reviewer is a model too: it is asked for a verdict in this shape.
    verdict: body.text?.format?.schema?.properties?.outcome !== undefined,
    wanted: textOf(said.at(-1)?.content),
    all: messages.map((each) => textOf(each.content)).join('\n'),
    answered: last?.role === 'tool' || parts.some((each) => each.type === 'tool_result'),
    picture: /"(input_image|image_url|image)"/.test(JSON.stringify(said.at(-1) ?? {})),
    tools: tools.map((each) => each.function ?? each),
  };
}

// The tool call that runs `command`, with whatever the tool needs beside it.
function shellCall(tools, command) {
  if (tools.some((each) => each.type === 'custom' && each.name === 'exec'))
    return {
      name: 'exec',
      script: `text(await tools.exec_command({ cmd: ${JSON.stringify(command)} }))`,
    };
  const named = /^(bash|powershell|shell|shell_command|exec_command)$/i;
  const tool =
    tools.find((each) => each.name === 'Bash') ?? tools.find((each) => named.test(each.name ?? ''));
  if (!tool) return undefined;
  const shape = tool.input_schema ?? tool.parameters ?? {};
  const { cmd, command: asked } = shape.properties ?? {};
  const args = cmd
    ? { cmd: command }
    : {
        command:
          asked?.type === 'array'
            ? [...(process.platform === 'win32' ? ['cmd', '/c'] : ['sh', '-c']), command]
            : command,
      };
  for (const need of shape.required ?? [])
    args[need] ??= shape.properties?.[need]?.type === 'number' ? 10_000 : 'Make a folder';
  return { name: tool.name, args };
}

function answer(view) {
  const { wanted, all, rules } = view;
  if (view.verdict) return { words: [JSON.stringify({ outcome: 'allow' })] };
  // A tool by its name with what it is given, or a script for Codex's one tool (requests.mjs).
  const asked = /use the (tool (\S+)|script): (.+)/i.exec(wanted);
  if (asked && !view.answered)
    return {
      words: [],
      call: asked[2]
        ? { name: asked[2], args: JSON.parse(asked[3]) }
        : { name: 'exec', script: JSON.parse(asked[3]) },
    };
  const command = /shell tool: (.+)/.exec(wanted)?.[1];
  if (command && !view.answered) {
    const call = shellCall(view.tools, command);
    if (call) return { words: [], call };
  }
  if (view.answered) return { words: ['done'] };
  if (/which word/i.test(wanted))
    return { words: [/Remember the word (\w+)/.exec(all)?.[1] ?? 'unknown'] };
  if (/code word/i.test(wanted))
    return {
      words: [/code word of this session is (\w+)/.exec(`${rules}\n${all}`)?.[1] ?? 'none'],
    };
  if (/120 words/.test(wanted))
    return { words: Array.from({ length: 40 }, (_, i) => `light${i} `) };
  if (/1500 words/.test(wanted))
    return { words: Array.from({ length: 600 }, (_, i) => `wave${i} `) };
  if (/colour/i.test(wanted) && view.picture) return { words: ['red'] };
  return { words: ['ok'] };
}

const events = (res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  return (type, data) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
};

async function pieces(res, words, write) {
  for (const word of words) {
    if (res.destroyed) return false;
    write(word);
    if (words.length > 1) await sleep(40);
  }
  return true;
}

let made = 0;

// Anthropic's Messages API.
async function messages(res, body, { words, call }) {
  const id = `msg_${++made}`;
  const usage = { input_tokens: 10, output_tokens: 10 };
  const block = call
    ? { type: 'tool_use', id: `toolu_${made}`, name: call.name, input: call.args }
    : { type: 'text', text: words.join('') };
  const stop_reason = call ? 'tool_use' : 'end_turn';
  const message = { id, type: 'message', role: 'assistant', model: body.model, usage };
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...message, content: [block], stop_reason, stop_sequence: null }));
    return;
  }
  const send = events(res);
  send('message_start', { message: { ...message, content: [], stop_reason: null } });
  send('content_block_start', {
    index: 0,
    content_block: call ? { ...block, input: {} } : { ...block, text: '' },
  });
  const delta = (value) => send('content_block_delta', { index: 0, delta: value });
  if (call) delta({ type: 'input_json_delta', partial_json: JSON.stringify(call.args) });
  else if (!(await pieces(res, words, (text) => delta({ type: 'text_delta', text })))) return;
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason, stop_sequence: null }, usage });
  send('message_stop', {});
  res.end();
}

// OpenAI's Responses API.
async function responses(res, { words, call }) {
  const id = `resp_${++made}`;
  const send = events(res);
  send('response.created', { response: { id } });
  const call_id = `call_${made}`;
  const item = call?.script
    ? { type: 'custom_tool_call', id: `ctc_${made}`, call_id, name: 'exec', input: call.script }
    : call
      ? {
          type: 'function_call',
          id: `fc_${made}`,
          call_id,
          name: call.name,
          arguments: JSON.stringify(call.args),
        }
      : {
          type: 'message',
          id: `m_${made}`,
          role: 'assistant',
          content: [{ type: 'output_text', text: words.join(''), annotations: [] }],
        };
  send('response.output_item.added', {
    output_index: 0,
    item: call ? item : { ...item, content: [] },
  });
  if (!call) {
    const write = (delta) =>
      send('response.output_text.delta', {
        item_id: item.id,
        output_index: 0,
        content_index: 0,
        delta,
      });
    if (!(await pieces(res, words, write))) return;
  }
  send('response.output_item.done', { output_index: 0, item });
  send('response.completed', {
    response: { id, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } },
  });
  res.end();
}

// The chat completions API.
async function chat(res, body, { words, call }) {
  const base = { id: `chat_${++made}`, created: 1, model: body.model };
  const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
  const tool = call && {
    index: 0,
    id: `call_${made}`,
    type: 'function',
    function: { name: call.name, arguments: JSON.stringify(call.args) },
  };
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    const message = { role: 'assistant', content: words.join('') };
    res.end(
      JSON.stringify({
        ...base,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: 'stop' }],
        usage,
      }),
    );
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (delta, finish_reason = null, more = {}) =>
    res.write(
      `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`,
    );
  send({ role: 'assistant', content: '' });
  if (tool) send({ tool_calls: [tool] });
  else if (!(await pieces(res, words, (content) => send({ content })))) return;
  send({}, tool ? 'tool_calls' : 'stop', { usage });
  res.end('data: [DONE]\n\n');
}

// Listens on a free port of 127.0.0.1; `close` ends it. STUB_TRACE=<file> keeps every request.
export async function modelStub() {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const piece of req) raw += piece;
    if (process.env.STUB_TRACE)
      appendFileSync(process.env.STUB_TRACE, `${req.method} ${req.url} ${raw}\n`);
    const path = (req.url ?? '').split('?')[0];
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"data":[]}');
      return;
    }
    if (path.endsWith('/count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"input_tokens":10}');
      return;
    }
    const said = answer(read(path, body));
    if (path.endsWith('/messages')) await messages(res, body, said);
    else if (path.endsWith('/responses')) await responses(res, said);
    else await chat(res, body, said);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
