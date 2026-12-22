// Trial only. A small ACP client over an adapter's stdio (newline-delimited JSON-RPC), written
// against the protocol with no library: initialize, session/new, session/prompt, session/update,
// session/request_permission, session/cancel, session/resume.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function acpAgent({ entry, cwd, env, file, onPermission }) {
  const spawnedAt = Date.now();
  const child = spawn(process.execPath, [entry], { cwd, env, windowsHide: true });
  const messages = [];
  const listeners = new Set();
  const pending = new Map();
  const permissions = [];
  const out = file ? createWriteStream(file) : undefined;
  let next = 1;
  let errors = '';
  let exit;
  const ended = new Promise((done) => {
    child.on('close', (code) => {
      exit = code;
      for (const [, each] of pending) each.fail(new Error(`adapter ended with ${code}: ${errors}`));
      pending.clear();
      done(code);
    });
  });
  child.stderr.on('data', (data) => {
    errors += data;
  });
  child.stdin.on('error', () => {});
  const write = (object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...object })}\n`);
  createInterface({ input: child.stdout }).on('line', (raw) => {
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      return;
    }
    const stamped = { at: Date.now(), ...line };
    messages.push(stamped);
    out?.write(`${JSON.stringify(stamped)}\n`);
    if (line.method === 'session/request_permission') {
      permissions.push({
        at: stamped.at,
        tool: line.params.toolCall,
        options: line.params.options,
      });
      const outcome = onPermission?.(line.params);
      // No answer: the request stays open, as with a person who has not looked yet.
      if (outcome !== undefined) write({ id: line.id, result: { outcome } });
    } else if (line.method === undefined && pending.has(line.id)) {
      const waiting = pending.get(line.id);
      pending.delete(line.id);
      if (line.error)
        waiting.fail(new Error(`${line.error.message} ${JSON.stringify(line.error.data ?? '')}`));
      else waiting.done(line.result);
    } else if (line.id !== undefined && line.method) {
      write({ id: line.id, error: { code: -32601, message: 'not offered by this client' } });
    }
    for (const each of listeners) each(stamped);
  });
  return {
    child,
    messages,
    permissions,
    spawnedAt,
    ended,
    errors: () => errors,
    exited: () => exit,
    request(method, params) {
      const id = next++;
      return new Promise((done, fail) => {
        pending.set(id, { done, fail });
        write({ id, method, params });
      });
    },
    notify(method, params) {
      write({ method, params });
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    initialize() {
      return this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
    },
    async close(ms = 15_000) {
      child.stdin.end();
      const code = await Promise.race([ended, new Promise((done) => setTimeout(done, ms, 'open'))]);
      if (code === 'open') this.kill();
      out?.end();
      return code;
    },
    // Only this process's own child, while it still runs, by its PID.
    kill() {
      if (exit !== undefined || child.exitCode !== null || child.pid === undefined) return;
      console.log(`ending pid ${child.pid}: ${child.spawnargs.join(' ').slice(0, 160)}`);
      try {
        if (process.platform === 'win32')
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        else child.kill('SIGKILL');
      } catch {
        // It had ended.
      }
    },
  };
}

export const chunkOf = (line) =>
  line.method === 'session/update' && line.params.update.sessionUpdate === 'agent_message_chunk'
    ? line.params.update.content?.text
    : undefined;

// ---- what Claude Code itself keeps of a session ----------------------------------------------------------

// Its transcript (the sessions of this trial only): what each call to the model was sent and wrote,
// which the adapter does not pass on call by call.
export function transcriptOf(sessionId) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
  if (!existsSync(projects)) return undefined;
  for (const folder of readdirSync(projects)) {
    const file = join(projects, folder, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return undefined;
}

export function removeTranscript(sessionId) {
  const file = transcriptOf(sessionId);
  if (file) rmSync(file, { force: true });
}

// One entry for each call to the model, in the shape the bench's `asRun` reads.
export function callsOf(sessionId) {
  const file = transcriptOf(sessionId);
  if (!file) return [];
  const calls = new Map();
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    const usage = line.type === 'assistant' ? line.message?.usage : undefined;
    if (!usage) continue;
    const before = calls.get(line.message.id);
    const plain = usage.input_tokens ?? 0;
    const read = usage.cache_read_input_tokens ?? 0;
    const written = usage.cache_creation_input_tokens ?? 0;
    calls.set(line.message.id, {
      at: Date.parse(line.timestamp),
      context: plain + read + written,
      plain,
      read,
      written,
      writtenHour: usage.cache_creation?.ephemeral_1h_input_tokens ?? 0,
      output: Math.max(before?.output ?? 0, usage.output_tokens ?? 0),
    });
  }
  return [...calls.values()];
}
