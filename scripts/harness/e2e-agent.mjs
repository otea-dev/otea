// The agent of the end-to-end check (e2e.mjs): it speaks the Agent Client Protocol and does what a
// message tells it with a line `do: <verb> <rest>` (the last one, when it is handed several), with no
// model. What it is handed is kept beside the list of its processes, to be read when a step fails.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const log = process.argv[2];
if (log) appendFileSync(log, `${process.pid}\n`);

const send = (line) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...line })}\n`);
const update = (value) =>
  send({ method: 'session/update', params: { sessionId: 's1', update: value } });
const write = (text) =>
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

let stopped = false;
const asked = new Map();

async function run(command) {
  const call = { toolCallId: 't1', title: command, kind: 'execute', rawInput: { command } };
  update({ sessionUpdate: 'tool_call', status: 'pending', ...call });
  const yes = await new Promise((done) => {
    asked.set('ask-1', done);
    send({
      id: 'ask-1',
      method: 'session/request_permission',
      params: {
        sessionId: 's1',
        toolCall: call,
        options: [
          { optionId: 'yes', kind: 'allow_once', name: 'Allow' },
          { optionId: 'no', kind: 'reject_once', name: 'Reject' },
        ],
      },
    });
  });
  const said = yes
    ? await new Promise((done) => {
        const child = spawn(command, { shell: true, windowsHide: true });
        let text = '';
        for (const stream of [child.stdout, child.stderr])
          stream.on('data', (chunk) => {
            text += chunk;
          });
        child.on('close', (code) => done(`exit ${code}: ${text.trim()}`));
      })
    : 'not allowed';
  update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    status: yes ? 'completed' : 'failed',
  });
  return said;
}

async function act(text) {
  const [, verb = 'say', rest = 'Ready.'] =
    [...text.matchAll(/^\s*do: (\w+) ?(.*)$/gm)].at(-1) ?? [];
  if (verb === 'run') write(await run(rest));
  else if (verb === 'die') {
    write('Half an answer ');
    await pause(200);
    process.exit(3);
  } else if (verb === 'long') {
    for (let n = 0; n < 3000 && !stopped; n++) {
      write('wave ');
      await pause(20);
    }
  } else {
    for (const word of rest.split(' ')) {
      write(`${word} `);
      await pause(15);
    }
  }
}

async function heard({ id, method, params, result }) {
  if (method === undefined) return asked.get(id)?.(result?.outcome?.optionId === 'yes');
  if (method === 'initialize')
    return send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
        agentInfo: { name: 'e2e', version: '1.0.0' },
      },
    });
  if (method === 'session/new') return send({ id, result: { sessionId: 's1' } });
  if (method === 'session/resume') return send({ id, result: {} });
  if (method === 'session/cancel') {
    stopped = true;
    return;
  }
  if (method !== 'session/prompt')
    return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  stopped = false;
  const texts = params.prompt.filter((each) => each.type === 'text').map((each) => each.text);
  if (log) appendFileSync(`${log}.turns`, `${texts.at(-1)}\n=====\n`);
  await act(texts.at(-1));
  send({ id, result: { stopReason: stopped ? 'cancelled' : 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => void heard(JSON.parse(line)));
process.stdin.on('end', () => process.exit(0));
