// Trial only. The assistant's text in the shape a held session needs: today's text of the build
// (`otea prompt --role assistant`), with no wait and no say to answer. Only those sentences change;
// each is named below and a missing one stops the run, so the two texts cannot drift apart unseen.

const DROPPED_INTRO =
  ' Your first reply takes 1 to 2 minutes (you set up and read the project first): say so in one line when you answer my first message.';

const SET_UP =
  '1. You are set up already: your name is sam and Otea has declared your profile and your role. Put `--as sam` on every otea call.';

const LISTEN =
  "2. Listening is Otea's job: each message of mine reaches you as a turn, with its number and what you need to answer it (the last turns of its topic, the state of the items it names, what waits for me). Never run `otea wait`, and never fetch that message with `otea conversation`. Answer from what you were given and what you already know; run `otea show <id>`, `otea pending` or `otea conversation` only for what you are missing or what may have moved since.";

const ANSWER =
  '3. Your words are the answer: the text you write is shown to me as you write it, as the reply to my message, and Otea links the items you name. Do not run `otea say` to answer. Write no words before or between your commands (nothing like "let me check"): I see everything you write, so write once, after your commands, and name every item by its id. A card (options to tap, send back, drop, return) is still `otea say` with its options and --reply-to; after a card write nothing. When I write to you in your own terminal, do what I say.';

const CUT = [
  [
    ', then say what you made: `otea say "<text>" --reply-to <message id> --request --links <item ids> --as <name>`, in the tense of what is true',
    ', then answer with what you made, in the tense of what is true',
  ],
  [
    ' and mark it with `otea say "<answer>" --reply-to <message id> --consultation --as <name>`.',
    '.',
  ],
  [
    ' Group as you answer: the list of topics comes with my messages; reuse one with `--topic <id>` in the same say, and make a new one with `--new-topic "<name>"` (2 to 5 words that say the matter, in my language) only if I would not look for it under an older name: a new angle on the same matter is not a new topic. A topic or a name I set stays as I set it; the answer says what it refused, and your words are said anyway.',
    '',
  ],
];

export function directText(today) {
  const need = (text, part) => {
    if (!text.includes(part)) throw new Error(`the assistant's text no longer says: ${part}`);
  };
  need(today, DROPPED_INTRO);
  let text = today.replace(DROPPED_INTRO, '');
  for (const [from, to] of CUT) {
    need(text, from);
    text = text.replace(from, to);
  }
  const lines = text.split('\n');
  const swap = (start, line) => {
    const at = lines.findIndex((each) => each.startsWith(start));
    if (at < 0) throw new Error(`the assistant's text has no line «${start}»`);
    lines[at] = line;
  };
  swap('1. Set up:', SET_UP);
  swap('2. Listen:', LISTEN);
  swap('3. Answer a message of mine', ANSWER);
  return lines.join('\n');
}
