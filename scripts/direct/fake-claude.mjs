// Trial only. A stand-in for the harness that speaks the same lines and calls no model, for the fake
// pass: `FAKE_ARM=today` waits and says with Otea's commands, `direct` answers each turn with words.
// The otea it runs is `FAKE_OTEA` (the arm's build).
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const entry = process.env.FAKE_OTEA;
const otea = (...args) =>
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', entry, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
let n = 0;
const turn = (content, text) => {
  const id = `fake-${process.pid}-${++n}`;
  print({ type: 'stream_event', event: { type: 'message_start', message: { id } } });
  if (text)
    print({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
    });
  print({
    type: 'assistant',
    message: {
      id,
      usage: {
        input_tokens: 0,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: 300,
        output_tokens: 60,
      },
      content: text ? [{ type: 'text', text }] : content,
    },
  });
};
const bash = (command) => [{ type: 'tool_use', id: `t${++n}`, name: 'Bash', input: { command } }];

const CANNED = [
  [/waiting for me/, 'CHA-5 waits for your review. CHA-7: keep it set aside or drop it?'],
  [/history keeps/, 'The last 150 plays and the best play of each song (it was 100).'],
  [/that one, is it in/, 'CHA-4: landed. It kept 100; CHA-8 changes it to 150.'],
  [/level from 1 to 5/, 'Queued as the level item.'],
  [/make it a task, a badge/, 'Queued as the badge item.'],
  [/make that 5 days/, 'Changed to 5 days.'],
  [/best play of each song and not/, 'The goals summary reads the best play of each song.'],
  [/long day/, 'Enjoy it.'],
  [/last 30 plays/, 'You decided 150 and the best of each song. Do you want to change that?'],
];
const answerOf = (words) => CANNED.find(([re]) => re.test(words))?.[1] ?? 'OK.';

function act(words, message) {
  if (!/level from 1 to 5|make it a task, a badge/.test(words)) return;
  const badge = /badge/.test(words);
  turn(bash('otea create'));
  const made = otea(
    'create',
    '--collection',
    'Changes',
    '--title',
    badge ? 'Streak badge' : 'Level of a song',
    '--field',
    `What I want=${badge ? 'a badge at 5 days of streak' : 'a level from 1 to 5'}`,
    '--field',
    'How I check it=npm test',
    '--field',
    'Kind of change=Other',
    '--from-message',
    String(message),
    '--as',
    'sam',
  );
  return /Created (\S+)/.exec(made)?.[1];
}

function listen() {
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', entry, 'wait', '--assistant', '--as', 'sam'],
    { windowsHide: true },
  );
  let printed = '';
  child.stdout.on('data', (data) => {
    printed += data;
  });
  child.on('close', () => {
    if (process.stdin.readableEnded) return;
    const found = [...printed.matchAll(/--reply-to (\d+)/g)].map((m) => Number(m[1]));
    const text = otea('conversation', '--limit', '4', '--as', 'sam');
    for (const id of new Set(found)) {
      const words = new RegExp(`^\\[${id}\\][^\\n]*\\n?([^\\n]*\\n?[^\\n]*)`, 'm').exec(text)?.[0];
      const made = act(words ?? '', id);
      turn(bash('otea say'));
      otea(
        'say',
        made ? `Queued as ${made}.` : answerOf(words ?? ''),
        '--reply-to',
        String(id),
        ...(made ? ['--request', '--links', made] : ['--consultation']),
        '--as',
        'sam',
      );
    }
    print({ type: 'result', result: 'listening' });
    listen();
  });
  process.stdin.once('end', () => child.kill());
}

let started = false;
createInterface({ input: process.stdin }).on('line', (raw) => {
  const line = JSON.parse(raw);
  const text = line.message?.content?.[0]?.text ?? '';
  if (!started) print({ type: 'system', subtype: 'init', session_id: `fake-${process.pid}` });
  if (process.env.FAKE_ARM === 'today') {
    if (started) return;
    started = true;
    turn(bash('otea profile'));
    otea(
      'profile',
      '--role',
      'assistant',
      '--model',
      'fake',
      '--effort',
      'low',
      '--harness',
      'fake',
      '--as',
      'sam',
    );
    print({ type: 'result', result: 'listening' });
    listen();
    return;
  }
  started = true;
  const message = /Message (\d+) from me: «([\s\S]*?)»/.exec(text);
  const made = message ? act(message[2], Number(message[1])) : undefined;
  const reply = made ? `Queued as ${made}.` : message ? answerOf(message[2]) : 'ready';
  turn([], reply);
  print({ type: 'result', result: reply });
});
