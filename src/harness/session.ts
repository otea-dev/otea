import type { LinkFailureKind, TurnUsage } from '../core/assistant-link.ts';
import { startFailure, withoutSecrets } from './failures.ts';
import { type LineProcess, lineProcess } from './line-process.ts';
import { type ConnectionInput, HarnessError } from './types.ts';

// What every connector does alike: hold the program, wait for the answers to what it asks of it, and
// keep the turn that runs. A connector only says how its harness's lines read.

const QUIET_MS = 90_000;
const START_MS = 60_000;
const REQUEST_MS = 30_000;
// How long a turn asked to stop may go on before its program is ended: the person's Stop always
// stops.
const STOP_MS = 5_000;

export type Failed = { kind: LinkFailureKind; said?: string };

export type Session = ReturnType<typeof session>;

// `measure` says what the turn that ends cost and forgets it: the connector's, which counts.
export function session(
  input: ConnectionInput,
  measure: () => TurnUsage | undefined = () => undefined,
) {
  const cost = () => {
    const usage = measure();
    return usage ? { usage } : {};
  };
  const quietMs = input.quietMs ?? QUIET_MS;
  const startMs = input.startMs ?? START_MS;
  let program: LineProcess | undefined;
  let gone: HarnessError | undefined;
  let closed = false;
  let started = false;

  const waiting = new Map<
    string,
    { done: (value: never) => void; fail: (error: HarnessError) => void }
  >();

  // The turn that runs. Only what was asked of the person outlives it: an agent of the program's own
  // may ask after the turn that launched it.
  let busy = false;
  let stuck: NodeJS.Timeout | undefined;
  let stopping = false;
  // Stopping only to let go of a turn (`gentle`): the program is not ended for it.
  let soft = false;
  let words = '';
  let acted = false;
  let newBlock = false;
  const tools = new Set<string>();
  const asks = new Set<string>();

  const emit: ConnectionInput['onEvent'] = (event) => {
    if (!closed && !gone && started) input.onEvent(event);
  };

  // An update may leave a program that takes a message and never answers in words read here: a turn
  // with no sign, with no tool running and nothing asked of the person, is over. A turn that the
  // person stops is watched whatever runs.
  let quiet: NodeJS.Timeout | undefined;
  const watch = () => {
    clearTimeout(quiet);
    if (!busy || ((!stopping || soft) && (tools.size > 0 || asks.size > 0))) return;
    quiet = setTimeout(() => end('silent', `no sign for ${quietMs / 1000} s`), quietMs);
  };

  const failWaiting = (error: HarnessError) => {
    for (const { fail } of waiting.values()) fail(error);
    waiting.clear();
  };

  // The program is gone, or as good as: told once, and ended.
  function end(kind: LinkFailureKind, said?: string): void {
    if (gone || closed) return;
    const error = new HarnessError(kind, said);
    emit({
      type: 'ended',
      kind,
      ...(error.said ? { said: error.said } : {}),
      ...(busy ? cost() : {}),
    });
    gone = error;
    busy = false;
    clearTimeout(quiet);
    clearTimeout(stuck);
    failWaiting(gone);
    void program?.end();
  }

  // `byItself`: the harness says the turn ran to its end, whatever was asked of it.
  const done = (failed?: Failed, byItself = false) => {
    if (!busy || gone || closed) return;
    busy = false;
    clearTimeout(quiet);
    clearTimeout(stuck);
    tools.clear();
    const stopped = stopping && !(soft && byItself);
    emit({
      type: 'done',
      text: words,
      stopped,
      ...(failed && !stopped
        ? {
            failed: {
              kind: failed.kind,
              ...(failed.said === undefined ? {} : { said: withoutSecrets(failed.said) }),
            },
          }
        : {}),
      ...cost(),
    });
    stopping = false;
    soft = false;
  };

  const begin = () => {
    busy = true;
    stopping = false;
    soft = false;
    words = '';
    acted = false;
    newBlock = false;
    tools.clear();
    watch();
  };

  return {
    input,
    get pid() {
      return program?.pid ?? 0;
    },
    get busy() {
      return busy;
    },
    get stopping() {
      return stopping;
    },
    get wrote() {
      return words !== '';
    },
    get acted() {
      return acted;
    },
    end,

    open(args: string[], onLine: (line: Record<string, unknown>) => void): void {
      program = lineProcess({
        command: input.command,
        args: [...input.prefix, ...args],
        cwd: input.from ?? input.cwd,
        env: input.env,
        onLine: (line) => {
          if (gone || closed) return;
          // A shape nobody expected ends this session, never the server that holds it.
          try {
            input.onLine?.('in', line);
            watch();
            onLine(line);
          } catch (error) {
            end('protocol', `a line it sent could not be read: ${(error as Error).message}`);
          }
        },
        onEnd: ({ missing, said }) => {
          const kind = missing ? 'not-found' : started ? 'ended' : startFailure(said);
          end(kind, said || undefined);
        },
      });
    },

    write(message: unknown): void {
      input.onLine?.('out', message);
      program?.write(message);
    },

    // Sends what `send` writes and waits for `settle` with the same key. `ms` 0: it lasts what the
    // turn lasts, which the silence limit watches.
    request<T>(key: string, what: string, send: () => void, ms = REQUEST_MS): Promise<T> {
      if (gone) return Promise.reject(gone);
      if (closed) return Promise.reject(new HarnessError('ended', 'closed'));
      const limit = ms === 0 ? 0 : started ? ms : startMs;
      return new Promise<T>((done, fail) => {
        const timer = limit
          ? setTimeout(() => {
              waiting.delete(key);
              fail(new HarnessError('silent', `${what}: no answer in ${limit / 1000} s`));
            }, limit)
          : undefined;
        waiting.set(key, {
          done: (value: T) => {
            clearTimeout(timer);
            done(value);
          },
          fail: (error) => {
            clearTimeout(timer);
            fail(error);
          },
        });
        send();
      });
    },

    settle(key: string, value: unknown, error?: { kind: LinkFailureKind; said?: string }): void {
      const mine = waiting.get(key);
      if (!mine) return;
      waiting.delete(key);
      if (error) mine.fail(new HarnessError(error.kind, error.said));
      else mine.done(value as never);
    },

    // The session is ready: from now on what happens is told.
    ready(): void {
      if (gone) throw gone;
      started = true;
    },

    // Starting failed: the program goes, and the caller gets why.
    async abort(error: unknown): Promise<never> {
      const why =
        error instanceof HarnessError
          ? error
          : new HarnessError('protocol', (error as Error).message);
      // A program that ended explains a request it never answered better than the request does.
      const cause = gone ?? why;
      closed = true;
      failWaiting(cause);
      await program?.end();
      throw cause;
    },

    // Before a message is written: one turn at a time.
    turn(): void {
      if (gone) throw gone;
      if (closed) throw new HarnessError('ended', 'closed');
      if (busy) throw new Error('a turn is already running');
      begin();
    },

    // A turn the program began by itself.
    ownTurn(): void {
      if (busy || gone || closed || !started) return;
      begin();
      emit({ type: 'own-turn' });
    },

    block(): void {
      if (busy && words !== '') newBlock = true;
    },

    text(text: string): void {
      if (!busy || text === '') return;
      if (newBlock) {
        newBlock = false;
        words += '\n\n';
        emit({ type: 'block' });
      }
      words += text;
      emit({ type: 'text', text });
    },

    tool(id: string, what: string): void {
      if (!busy) return;
      acted = true;
      tools.add(id);
      this.block();
      emit({ type: 'tool', id, what });
      watch();
    },

    toolDone(id: string, failed: boolean): void {
      if (!tools.delete(id)) return;
      emit({ type: 'tool-done', id, failed });
      watch();
    },

    // Work of the program's own that says nothing while it lasts: the silence limit waits for it.
    hold(id: string): void {
      tools.add(id);
      watch();
    },

    free(id: string): void {
      if (tools.delete(id)) watch();
    },

    ask(id: string, what: string, why?: string): void {
      asks.add(id);
      emit({ type: 'ask', id, what, ...(why ? { why } : {}) });
      watch();
    },

    // Whether it still waited: an answer to one that does not is not written.
    answered(id: string): boolean {
      const was = asks.delete(id);
      watch();
      return was;
    },

    askGone(id: string): void {
      if (!asks.delete(id)) return;
      emit({ type: 'ask-gone', id });
      watch();
    },

    // Asked to stop: false when no turn runs. A gentle stop never loosens the person's.
    stop(gentle = false): boolean {
      if (!busy || gone || closed) return false;
      soft = gentle && (!stopping || soft);
      stopping = true;
      clearTimeout(stuck);
      if (!soft)
        stuck = setTimeout(() => {
          done();
          end('protocol', `it did not stop in ${STOP_MS / 1000} s, so Otea ended it`);
        }, STOP_MS);
      watch();
      return true;
    },

    done,

    async close(): Promise<void> {
      closed = true;
      busy = false;
      clearTimeout(quiet);
      clearTimeout(stuck);
      failWaiting(new HarnessError('ended', 'closed'));
      await program?.end();
    },
  };
}
