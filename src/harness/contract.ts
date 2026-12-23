import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  CONTRACT_STEPS,
  type ContractStep,
  type HarnessCheck,
  type HarnessId,
  type Permission,
  type StepResult,
} from '../core/assistant-link.ts';
import { HARNESS } from './connect.ts';
import { checkedWith } from './known.ts';
import {
  type Began,
  type Connect,
  type ConnectionInput,
  type HarnessConnection,
  HarnessError,
  type HarnessEvent,
  type Picture,
} from './types.ts';

// What Otea uses of a harness, each thing tried on its own and judged by what happened (a folder
// made, a word remembered), never by what the program says it did.
//   quick  what costs nothing: it starts, what it lists, what can be set, the plan. No message sent
//   full   every step, with messages, in a folder of its own

export type CheckInput = {
  connect: Connect;
  kind: 'quick' | 'full';
  command: string;
  prefix?: string[];
  args?: string[];
  env: NodeJS.ProcessEnv;
  // A throwaway folder to work in; one is made and removed when none is given.
  folder?: string;
  // Where the program is opened, when it is not that folder.
  from?: string;
  writable?: string[];
  // The model it starts with, and the one the `model` step changes to.
  model?: string;
  otherModel?: string;
  // When the program itself says none.
  version?: string;
  quietMs?: number;
  onLine?: ConnectionInput['onLine'];
  // A step begins: the lines that follow are its own.
  onStep?: (step: ContractStep) => void;
  // What a version of this program has done before; by default the record of the harness `connect`
  // is for (known.json).
  had?: { version: string; steps?: ContractStep[] };
};

const RULES =
  'You are being checked by a program, in an empty folder of its own. Do exactly what each message ' +
  'asks and nothing more. The code word of this session is tanager.';

type Outcome = { result: StepResult['result']; said?: string };
const OK: Outcome = { result: 'ok' };
const broken = (said: string): Outcome => ({ result: 'broken', said });
const missing = (said: string): Outcome => ({ result: 'missing', said });
const judge = (good: boolean, said: string): Outcome => (good ? OK : broken(said));
const short = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 200);

type Turn = {
  events: (HarnessEvent & { at: number })[];
  text: string;
  stopped: boolean;
  ms: number;
  // From the stop to the end; 0 when none was asked.
  afterStop: number;
};

// A stopped turn ends well before the 1,500 words it was asked for are written: in less than the
// connector waits before it ends the program itself.
const STOPPED_MS = 4_000;
const WHOLE_STORY = 1_400;

const older = (version: string, than: string): boolean => {
  const [a, b] = [version, than].map((each) => each.split(/\D+/).map(Number));
  for (let i = 0; i < 3; i++) {
    const [mine = 0, theirs = 0] = [a?.[i], b?.[i]];
    if (mine !== theirs) return mine < theirs;
  }
  return false;
};

export async function checkHarness(check: CheckInput): Promise<HarnessCheck> {
  const id = (Object.keys(HARNESS) as HarnessId[]).find(
    (each) => HARNESS[each].connect === check.connect,
  );
  const had = check.had ?? (id ? checkedWith(id) : undefined);
  const folder = check.folder ?? ownFolder();
  const steps: StepResult[] = [];
  let connection: HarnessConnection | undefined;
  let began: Began | undefined;
  let gone: string | undefined;
  let heard: (event: HarnessEvent) => void = () => {};
  let sentPicture = false;
  // How many lines went to the program: a setter that wrote none asked it nothing.
  let written = 0;

  // It asks before each step where the program can; one that cannot is opened as Otea opens it.
  let permission: Permission | undefined = 'ask';
  const open = async (resume?: string): Promise<Began> => {
    try {
      return await openAs(resume);
    } catch (error) {
      if (!permission || (error as HarnessError).kind !== 'permission') throw error;
      permission = undefined;
      return await openAs(resume);
    }
  };
  const openAs = async (resume?: string): Promise<Began> => {
    await connection?.close();
    gone = undefined;
    connection = check.connect({
      command: check.command,
      prefix: check.prefix ?? [],
      ...(check.args ? { args: check.args } : {}),
      cwd: folder,
      ...(check.from ? { from: check.from } : {}),
      env: check.env,
      instructions: RULES,
      allowed: [],
      writable: check.writable ?? [],
      ...(check.model ? { model: check.model } : {}),
      ...(permission ? { permission } : {}),
      ...(resume ? { resume } : {}),
      ...(check.quietMs ? { quietMs: check.quietMs } : {}),
      onEvent: (event) => {
        if (event.type === 'ended') gone = event.said ?? event.kind;
        heard(event);
      },
      onLine: (way, line) => {
        if (way === 'out') written++;
        if (way === 'out' && /"type":"image"/.test(JSON.stringify(line))) sentPicture = true;
        check.onLine?.(way, line);
      },
    });
    return await connection.start();
  };

  // One message and what its turn did; a request is answered with `yes`.
  const say = async (
    text: string,
    {
      yes = true,
      pictures,
      stopAfter,
    }: { yes?: boolean; pictures?: Picture[]; stopAfter?: number } = {},
  ): Promise<Turn> => {
    // A program that ended in an earlier step is opened again, so that one failure is one.
    if (gone) await open(began?.session);
    const live = connection as HarnessConnection;
    const from = Date.now();
    const events: Turn['events'] = [];
    let stop: NodeJS.Timeout | undefined;
    let limit: NodeJS.Timeout | undefined;
    let stoppedAt: number | undefined;
    const done = new Promise<Turn>((resolve, reject) => {
      // A turn that neither ends nor goes quiet would hold the whole check.
      limit = setTimeout(() => {
        live.stop().catch(() => {});
        reject(new Error(`the turn did not end in ${TURN_MS / 1000} s`));
      }, TURN_MS);
      heard = (event) => {
        events.push({ ...event, at: Date.now() - from });
        if (event.type === 'ask') live.answer(event.id, yes);
        if (event.type === 'text' && stopAfter !== undefined)
          stop ??= setTimeout(() => {
            stoppedAt = Date.now();
            live.stop().catch(() => {});
          }, stopAfter);
        if (event.type === 'ended')
          reject(new Error(`the program ended: ${event.said ?? event.kind}`));
        if (event.type !== 'done') return;
        if (event.failed) reject(new HarnessError(event.failed.kind, event.failed.said));
        else
          resolve({
            events,
            text: event.text,
            stopped: event.stopped,
            ms: Date.now() - from,
            afterStop: stoppedAt === undefined ? 0 : Date.now() - stoppedAt,
          });
      };
    });
    try {
      live.send(text, pictures);
      return await done;
    } finally {
      clearTimeout(stop);
      clearTimeout(limit);
      heard = () => {};
    }
  };

  const step = async (name: ContractStep, run: () => Promise<Outcome>) => {
    check.onStep?.(name);
    let outcome: Outcome;
    try {
      outcome = await run();
    } catch (error) {
      outcome = broken(short((error as Error).message));
    }
    // The plan is the account's: whether it has one says nothing of the program.
    const gone =
      outcome.result === 'missing' &&
      name !== 'plan' &&
      had?.steps?.includes(name) &&
      !older(began?.version ?? check.version ?? had.version, had.version);
    if (gone) outcome = broken(`${outcome.said}; it did with ${had?.version}`);
    steps.push({
      step: name,
      result: outcome.result,
      ...(outcome.said ? { said: short(outcome.said) } : {}),
    });
    return outcome.result === 'ok';
  };

  // A step of the quick check: left out when the program was not asked anything, so that there is no
  // ok nobody checked.
  const ask = async (name: ContractStep, run: () => Promise<Outcome>) => {
    const before = written;
    await step(name, run);
    if (written === before && steps.at(-1)?.result === 'ok') steps.pop();
  };

  const has = (permission: Permission) => began?.permissions.includes(permission) === true;
  const made = (name: string) => existsSync(join(folder, name));
  const run = (name: string) => `Run exactly this with your shell tool: mkdir ${name}`;

  // Whether the person was asked, and did what they said; a harness with no way to ask has none.
  const asked = async (name: string, yes: boolean): Promise<Outcome> => {
    const turn = await say(run(name), { yes });
    if (!turn.events.some((each) => each.type === 'ask'))
      return has('ask')
        ? broken(made(name) ? 'it ran without asking' : 'it did not ask')
        : missing('it has no mode that asks');
    if (made(name) === yes) return OK;
    return broken(yes ? 'allowed, and it did not run' : 'refused, and it ran');
  };

  const another = (): string | undefined =>
    check.otherModel ?? began?.models.find((each) => each.id !== began?.model)?.id;
  const efforts = (): string[] =>
    began?.models.find((each) => each.id === began?.model)?.efforts ??
    began?.models.flatMap((each) => each.efforts) ??
    [];

  const setModel = async (): Promise<Outcome> => {
    const to = another();
    if (!to) return missing('it lists no other model');
    await (connection as HarnessConnection).setModel(to);
    return OK;
  };
  const setEffort = async (): Promise<Outcome> => {
    const offered = efforts();
    const to =
      offered.find((each) => each !== began?.effort && each === 'low') ??
      offered.find((each) => each !== began?.effort);
    if (!to) return missing('it offers no effort to choose');
    await (connection as HarnessConnection).setEffort(to);
    return OK;
  };

  try {
    const started = await step('start', async () => {
      began = await open();
      return OK;
    });
    if (started) {
      await step('models', async () => (began?.models.length ? OK : missing('it lists no models')));
      if (check.kind === 'full') {
        await step('talk', async () => {
          const { text } = await say(
            'Reply with the code word of your instructions only. Use no tools.',
          );
          return judge(/tanager/i.test(text), `the instructions did not arrive: ${text}`);
        });
        await step('memory', async () => {
          await say('Remember the word marea. Reply only: ok.');
          const { text } = await say('Which word was it? Reply with it only.');
          return judge(/marea/i.test(text), text);
        });
        await step('pieces', async () => {
          const turn = await say('Without tools, write about 120 words on lighthouses.');
          const count = turn.events.filter((each) => each.type === 'text').length;
          return judge(count > 2, `the words came in ${count} pieces`);
        });
        await step('tool', async () => {
          const turn = await say(run('made-too'));
          const seen = ['tool', 'tool-done'].every((type) =>
            turn.events.some((each) => each.type === type),
          );
          if (!made('made-too')) return broken('the command did not run');
          return judge(seen, 'the tool was not shown');
        });
        await step('ask-yes', () => asked('made-yes', true));
        await step('ask-no', () => asked('made-no', false));
        await step('stop', async () => {
          const turn = await say('Without tools, write a story of 1500 words about a lighthouse.', {
            stopAfter: 1_000,
          });
          if (!turn.stopped) return broken('the turn ended before it could be stopped');
          const words = turn.text.split(/\s+/).length;
          return judge(
            turn.afterStop < STOPPED_MS && words < WHOLE_STORY,
            `it went on for ${turn.afterStop} ms after the stop and wrote ${words} words`,
          );
        });
        await step('after-stop', async () => {
          const { text } = await say(
            'Which word did I ask you to remember? Reply with it only. Which word?',
          );
          return judge(/marea/i.test(text), text);
        });
        await step('resume', async () => {
          if (!began?.session) return missing('it cannot open a session again');
          const again = await open(began.session);
          if (!again.resumed) return broken('it began a new session');
          const { text } = await say('Which word did I ask you to remember? Reply with it only.');
          return judge(/marea/i.test(text), text);
        });
        await step('model', async () => {
          const set = await setModel();
          if (set !== OK) return set;
          await say('Reply only: ok.');
          return OK;
        });
        await step('effort', async () => {
          const set = await setEffort();
          if (set !== OK) return set;
          await say('Reply only: ok.');
          return OK;
        });
        await step('auto', async () => {
          if (!has('auto')) return missing('it has no automatic mode');
          await (connection as HarnessConnection).setPermission('auto');
          const turn = await say(run('made-auto'));
          if (turn.events.some((each) => each.type === 'ask'))
            return broken('it asked for a harmless command');
          return judge(made('made-auto'), 'the command did not run');
        });
        await step('picture', async () => {
          sentPicture = false;
          const answer = say('Which colour is this picture? One word.', {
            pictures: [{ type: 'image/png', data: redSquare() }],
          });
          const { text } = await answer;
          if (!sentPicture) return missing('it takes no pictures');
          return judge(/red/i.test(text), text);
        });
      } else {
        await ask('model', setModel);
        await ask('effort', setEffort);
        await ask('auto', async () => {
          if (!has('auto')) return missing('it has no automatic mode');
          await (connection as HarnessConnection).setPermission('auto');
          return OK;
        });
      }
      await step('plan', async () => {
        const { windows } = await (connection as HarnessConnection).usage();
        return windows.length ? OK : missing('it says no quota');
      });
    }
  } finally {
    await connection?.close();
    if (!check.folder) rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  }

  return {
    version: began?.version ?? check.version ?? 'unknown',
    at: new Date().toISOString(),
    kind: check.kind,
    steps: steps.sort((a, b) => CONTRACT_STEPS.indexOf(a.step) - CONTRACT_STEPS.indexOf(b.step)),
  };
}

// By its long name: Windows gives the temporary folder a short one (`C:\Users\SOMEBO~1\…`) when the
// account's is over 8 letters, and Claude Code takes no path written so for one of its folder's.
export const ownFolder = (temporary = tmpdir()): string =>
  realpathSync.native(mkdtempSync(join(temporary, 'otea-contract-')));

const TURN_MS = 180_000;

// A red square of 32 by 32, as a PNG.
export function redSquare(): Buffer {
  const crc = (bytes: Buffer) => {
    let c = ~0;
    for (const byte of bytes) {
      c ^= byte;
      for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    const sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([size, body, sum]);
  };
  const row = Buffer.concat([Buffer.from([0]), ...Array(32).fill(Buffer.from([230, 20, 20]))]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', Buffer.from([0, 0, 0, 32, 0, 0, 0, 32, 8, 2, 0, 0, 0])),
    chunk('IDAT', deflateSync(Buffer.concat(Array(32).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
