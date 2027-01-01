import type {
  LinkFailureKind,
  LinkModel,
  Permission,
  PlanWindow,
  TurnUsage,
} from '../core/assistant-link.ts';
import type { Lang } from '../core/board/template-words.ts';
import { withoutSecrets } from './failures.ts';

// One session of a harness, held open by Otea: the same for every one of them. What differs lives in
// its connector (claude.ts, codex.ts, acp.ts) and nowhere else.

export type Picture = { type: string; data: Buffer };

export type Began = {
  // What resumes this session later; absent when this harness cannot.
  session?: string;
  // Whether the session asked for was really resumed: false when it had to begin a new one.
  resumed: boolean;
  // The process of the harness itself (never a shell or a wrapper above it) and when it started, for
  // the session guard to know its commands.
  pid: number;
  version?: string;
  models: LinkModel[];
  model?: string;
  effort?: string;
  permissions: Permission[];
  permission?: Permission;
  // The plan's name, when it says it.
  plan?: string;
};

export type HarnessEvent =
  // A new piece of writing begins (after a tool, or a second paragraph of its own): a blank line goes between.
  | { type: 'block' }
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; what: string }
  | { type: 'tool-done'; id: string; failed: boolean }
  // May come between turns (an agent of its own), and waits until answered or taken back, over the
  // turns that follow.
  | { type: 'ask'; id: string; what: string; why?: string }
  // A request it took back by itself.
  | { type: 'ask-gone'; id: string }
  // The turn is over. `text`: all it wrote in it. `failed`: why, when it did not end well.
  | {
      type: 'done';
      text: string;
      stopped: boolean;
      failed?: { kind: LinkFailureKind; said?: string };
      usage?: TurnUsage;
    }
  // It began a turn nobody asked for (an agent of its own ended): its words follow as usual.
  | { type: 'own-turn' }
  // The program is gone; nothing else comes. Never after close(). `usage`: of the turn it cut.
  | { type: 'ended'; kind: LinkFailureKind; said?: string; usage?: TurnUsage };

export type HarnessConnection = {
  // Fails with a HarnessError. Called once.
  start(): Promise<Began>;
  // One turn at a time: a second send before `done` is a mistake of the caller's and throws.
  send(text: string, pictures?: Picture[]): void;
  // Ends the turn that runs; `done` follows with `stopped`. Nothing when none runs. A program that
  // does not stop in 5 s is ended: `done`, then `ended`.
  // `gentle`: Otea lets go of a turn nobody asked for, so the program is never ended for it: one
  // that goes on finishes, and a turn that finished by itself is reported as it was, not stopped.
  // It does nothing where stopping would also end an agent the program has in the background, or
  // where the program cannot say whether it has one (only Claude Code does).
  stop(options?: { gentle?: boolean }): Promise<void>;
  answer(ask: string, yes: boolean): void;
  // 'now': it holds already. 'next': it holds from the next message, for a harness that cannot
  // change a running turn (Codex). One it does not have is refused ('refused'), and the one it had
  // stays.
  setModel(id: string): Promise<'now' | 'next'>;
  setEffort(effort: string): Promise<'now' | 'next'>;
  setPermission(permission: Permission): Promise<'now' | 'next'>;
  // The plan's windows now; none when the harness does not say.
  usage(): Promise<{ plan?: string; windows: PlanWindow[] }>;
  // Whether an agent or a command of its own is at work in the background, one that only waits in
  // Otea's wait apart. Absent from a program that cannot say (only Claude Code does).
  helperAtWork?(): boolean;
  // Those, one entry each, with the agent name it works under where the program shows it; undefined
  // when it knows of one and cannot count them.
  helpersAtWork?(): (string | undefined)[] | undefined;
  // Ends the program and everything below it.
  close(): Promise<void>;
};

export type ConnectionInput = {
  // The program and what goes before its own arguments (`node <script>` for one npm installed), found
  // by src/harness/found.ts: never through a shell.
  command: string;
  prefix: string[];
  // For `custom`: the arguments the person gave.
  args?: string[];
  cwd: string;
  // Where the program is opened, when that is not where it works: a command of the person's own may
  // name a file of the project, and is checked in a folder apart.
  from?: string;
  env: NodeJS.ProcessEnv;
  // The rules it works by, given as the harness's own instructions where it has a place for them.
  instructions: string;
  // Commands that run without asking, whatever the permission (Otea's own command line).
  allowed: string[];
  // Folders it may write to besides the project (Otea's home), for one with a sandbox.
  writable: string[];
  // The language of Otea's own words in what the person reads of it (words.ts); English when none.
  lang?: Lang;
  model?: string;
  effort?: string;
  permission?: Permission;
  resume?: string;
  // The tokens a new session of this project was seen to begin with (compact-at.ts).
  start?: number;
  onEvent: (event: HarnessEvent) => void;
  // Every line that goes and comes, for the contract check's record.
  onLine?: (way: 'in' | 'out', line: unknown) => void;
  // How long a turn may go with no sign, with no tool running and nothing asked (90 s).
  quietMs?: number;
  // How long it may take to answer as it starts, which a busy computer makes slow (60 s).
  startMs?: number;
};

export type Connect = (input: ConnectionInput) => HarnessConnection;

export class HarnessError extends Error {
  readonly kind: LinkFailureKind;
  readonly said: string | undefined;
  constructor(kind: LinkFailureKind, said?: string) {
    const told = said === undefined ? undefined : withoutSecrets(said);
    super(told === undefined ? kind : `${kind}: ${told}`);
    this.name = 'HarnessError';
    this.kind = kind;
    this.said = told;
  }
}
