// Trial only. One Claude Code process held over its stream-json protocol, with no terminal: messages
// are written to stdin, what it does comes back line by line, and a tool it may not run by itself
// arrives as a control request that this process answers.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';

export function claudeStream({
  cwd,
  env,
  args,
  command = 'claude',
  lead = [],
  file,
  onPermission,
}) {
  const spawnedAt = Date.now();
  const child = spawn(command, [...lead, ...args], { cwd, env, windowsHide: true });
  const lines = [];
  const out = file ? createWriteStream(file) : undefined;
  const listeners = new Set();
  const permissions = [];
  let errors = '';
  let exit;
  const ended = new Promise((done) => {
    child.on('close', (code) => {
      exit = code;
      done(code);
      for (const each of listeners) each(undefined);
    });
    child.on('error', (error) => {
      errors += error.message;
      exit = -1;
      done(-1);
    });
  });
  child.stderr.on('data', (data) => {
    errors += data;
  });
  child.stdin.on('error', () => {});
  const write = (object) => child.stdin.write(`${JSON.stringify(object)}\n`);
  createInterface({ input: child.stdout }).on('line', (raw) => {
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      return;
    }
    const stamped = { at: Date.now(), ...line };
    lines.push(stamped);
    out?.write(`${JSON.stringify(stamped)}\n`);
    if (line.type === 'control_request' && line.request?.subtype === 'can_use_tool') {
      permissions.push({ at: stamped.at, tool: line.request.tool_name, input: line.request.input });
      const answer = onPermission?.(line.request);
      // No answer: the request stays open, as with a person who has not looked yet.
      if (answer !== undefined)
        write({
          type: 'control_response',
          response: { subtype: 'success', request_id: line.request_id, response: answer },
        });
    }
    for (const each of listeners) each(stamped);
  });
  return {
    child,
    lines,
    spawnedAt,
    permissions,
    errors: () => errors,
    exited: () => exit,
    ended,
    send(text) {
      write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
    },
    // Resolves with the first line that matches, or undefined after `ms` or at the process's end.
    until(match, ms) {
      return new Promise((done) => {
        const finish = (value) => {
          clearTimeout(timer);
          listeners.delete(look);
          done(value);
        };
        const look = (line) => {
          if (line === undefined || match(line)) finish(line);
        };
        const timer = setTimeout(() => finish(undefined), ms);
        listeners.add(look);
        if (exit !== undefined) finish(undefined);
      });
    },
    // Stdin closed, as when the program that holds the session goes: wait for the process to end by
    // itself; after `ms` its tree is ended by its PID. Only this process's own child, still running.
    async close(ms = 15_000) {
      child.stdin.end();
      const code = await Promise.race([ended, new Promise((done) => setTimeout(done, ms, 'open'))]);
      if (code === 'open') this.kill();
      out?.end();
      return code;
    },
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

export const textDeltaOf = (line) =>
  line.type === 'stream_event' &&
  !line.parent_tool_use_id &&
  line.event?.type === 'content_block_delta' &&
  line.event.delta?.type === 'text_delta'
    ? line.event.delta.text
    : undefined;

// What the harness says each model used in the whole process, in the bench's units, with every cache
// write at the dearer rate (it does not say the 5-minute and 1-hour split here): an upper bound that
// also counts calls with no turn of their own.
export function unitsByModelUsage(lines) {
  const last = lines.findLast((line) => line.type === 'result' && line.modelUsage);
  if (!last) return 0;
  return (
    Object.values(last.modelUsage).reduce(
      (sum, use) =>
        sum +
        (use.inputTokens ?? 0) +
        (use.cacheReadInputTokens ?? 0) * 0.1 +
        (use.cacheCreationInputTokens ?? 0) * 2 +
        (use.outputTokens ?? 0) * 5,
      0,
    ) / 1000
  );
}
