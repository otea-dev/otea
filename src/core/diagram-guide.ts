// How an agent picks a diagram's form: first what the person has to understand, then the form. One
// table, said short in the next step's text and in the assistant's hint, and at length by
// `otea diagram`, which also has one example of each that reads and draws no advice.

import type { Lang } from './board/template-words.ts';
import { LOOK_NAMES } from './diagram.ts';

export const GUIDE_FORMS = ['flow', 'map', 'sequence', 'timeline', 'compare', 'story'] as const;
export type GuideForm = (typeof GUIDE_FORMS)[number];

export const isGuideForm = (value: string): value is GuideForm =>
  (GUIDE_FORMS as readonly string[]).includes(value);

// `map` is no `view`: a flow with no arrows. `story` goes on any of them.
const CHOICES: readonly { form: GuideForm; en: string; es: string }[] = [
  { form: 'sequence', en: 'who talks to whom, in order', es: 'quién habla con quién y en orden' },
  { form: 'flow', en: 'steps and decisions', es: 'pasos y decisiones' },
  { form: 'map', en: 'ideas and their parts', es: 'ideas y sus partes' },
  { form: 'timeline', en: 'when', es: 'cuándo' },
  {
    form: 'compare',
    en: 'options on the same questions',
    es: 'opciones ante las mismas preguntas',
  },
  { form: 'story', en: 'something travels or changes', es: 'algo viaja o cambia' },
];

const SHORT: Readonly<Partial<Record<GuideForm, Record<Lang, string>>>> = {
  map: { en: 'map, no arrows', es: 'map, sin flechas' },
  story: { en: 'add a story', es: 'además story' },
};

export const chooserLine = (lang: Lang): string =>
  CHOICES.map((each) => `${each[lang]}: ${SHORT[each.form]?.[lang] ?? each.form}`).join('; ');

const HOW: Readonly<Partial<Record<GuideForm, string>>> = {
  map: 'map (boxes in zones, no arrows)',
  story: 'add a story to any of them',
};

export function chooserText(): string {
  return [
    'First ask: what does the person have to understand? Then choose by that; a flow is not the answer to everything.',
    ...CHOICES.map((each) => `  ${each.en}: ${HOW[each.form] ?? each.form}`),
    'Then ask: does something move through it, or turn into something else on the way (data, an order, a raw material)? If so, add a "story" over the form: the person plays it step by step and sees it change.',
    'Last: what must they not miss (where it gets stuck, the risk, the answer)? Give that box a "color" and leave the others plain; say what a box is with "kind" or "icon"; show a screen with "image". Colour on everything says nothing.',
    'The "title" is the answer in one sentence (120 characters at most), in their words, as they would tell it to someone else: not the subject ("Refunds"), but what the drawing says ("Refund it if it is sealed or faulty, never after 60 days"). "why" (one sentence) is a small note on the form chosen. Labels of 40 characters at most, the rest in "description".',
    'What anyone who knows the matter knows, say it. What only they know (their prices, their tasks), never make up as a fact and never leave as an empty box: put a likely example and say it is one ("for example: ..."), or a suspicion said as one, in the box itself and in the title when it rests on it.',
    'Before you hand it in, read their words again, one by one: does each thing they named or asked ("sometimes", "each with its tasks", "covers everything") have its place in the drawing, as a box, a line or a colour and not only in small text? Would someone who sees only the drawing, for ten seconds, have the answer? "kind" words (service, store) are for technical readers: leave them out for the rest.',
    'One with an example: otea diagram <flow|map|sequence|timeline|compare|story>. Check a file before handing it in: otea diagram check <file>.',
    'The assistant, answering the person, writes the same JSON in a ```diagram block of its reply: it is drawn in the conversation.',
  ].join('\n');
}

// What the wait adds to a message of the person's that asks for something best seen: said there,
// where it is due, never in the assistant's fixed text.
export const DRAWN_ANSWER_LINE =
  'They ask for a diagram: `otea diagram` helps pick the form, and a ```diagram block (the JSON of a .diagram.json) in your reply is drawn in the conversation.';

type Guide = { use: string; not: string; example: Record<string, unknown> };

const box = (id: string, label: string, more: Record<string, string> = {}) => ({
  id,
  label,
  ...more,
});
const line = (id: string, from: string, to: string, label?: string) => ({
  id,
  from,
  to,
  ...(label === undefined ? {} : { label }),
});

const GUIDES: Readonly<Record<GuideForm, Guide>> = {
  flow: {
    use: 'the person follows steps in order and sees where it forks.',
    not: 'who says what to whom is the point (sequence), or nothing really follows anything (map).',
    example: {
      format: 1,
      title: 'A wrong password never leaves the form',
      why: 'What happens to a sign-in, and where it can end',
      nodes: [
        box('form', 'Sign-in form'),
        box('check', 'Password right?', { shape: 'diamond' }),
        box('home', 'Home page'),
        box('retry', 'Says what is wrong'),
      ],
      edges: [
        line('e1', 'form', 'check'),
        line('e2', 'check', 'home', 'yes'),
        line('e3', 'check', 'retry', 'no'),
      ],
    },
  },
  map: {
    use: 'the person has to see what belongs together: ideas, parts, areas. Boxes in zones and no arrows ("view": "map").',
    not: 'one part really calls, sends or leads to another: then draw those lines, as a flow.',
    example: {
      format: 1,
      view: 'map',
      title: 'The shop is two jobs: selling, and what comes after',
      why: 'What the shop is made of, not an order',
      zones: [
        { id: 'sell', label: 'Selling' },
        { id: 'after', label: 'After the sale' },
      ],
      nodes: [
        box('catalog', 'Catalog', { zone: 'sell' }),
        box('cart', 'Cart', { zone: 'sell' }),
        box('returns', 'Returns', { zone: 'after', description: '30 days\nRefund to the card' }),
        box('support', 'Support', { zone: 'after' }),
      ],
    },
  },
  sequence: {
    use: 'who talks to whom and in what order: a request and its answers. Messages are the edges, in the order of the file; an answer is dashed ("style": "async").',
    not: 'the same one does every step (flow), or there is no order (map).',
    example: {
      format: 1,
      view: 'sequence',
      title: 'You get a receipt only once the bank accepts',
      why: 'The order of the messages is what breaks',
      nodes: [box('you', 'You', { icon: 'person' }), box('app', 'App'), box('bank', 'Bank')],
      edges: [
        line('m1', 'you', 'app', 'Pay'),
        line('m2', 'app', 'bank', 'Charge the card'),
        { ...line('m3', 'bank', 'app', 'Accepted'), style: 'async' },
        { ...line('m4', 'app', 'you', 'Receipt'), style: 'async' },
        { ...line('m5', 'bank', 'app', 'Refused'), style: 'async' },
        { ...line('m6', 'app', 'you', 'Try another card'), style: 'async' },
      ],
      frames: [
        {
          id: 'f1',
          kind: 'either',
          label: 'card accepted',
          from: 'm3',
          to: 'm6',
          branches: [{ from: 'm5', label: 'card refused' }],
        },
      ],
    },
  },
  timeline: {
    use: 'when things happen and in what order. Each box says its "when"; boxes stand in the order of the file; zones are periods.',
    not: 'the dates do not matter and only the order of steps does (flow).',
    example: {
      format: 1,
      view: 'timeline',
      title: 'Launch on 1 April, two weeks after the freeze',
      why: 'The dates are the decision',
      zones: [
        { id: 'before', label: 'Before launch' },
        { id: 'after', label: 'After launch' },
      ],
      nodes: [
        box('beta', 'Closed beta', { zone: 'before', when: '3 March' }),
        box('freeze', 'Code freeze', { zone: 'before', when: '17 March' }),
        box('launch', 'Launch', { zone: 'after', when: '1 April' }),
        box('review', 'First review', { zone: 'after', when: '15 April' }),
      ],
    },
  },
  compare: {
    use: 'two or more options answering the same questions. A zone is an option, "row" is the question, a box is that answer.',
    not: 'there is one option, or each has points of its own that answer no shared question (map).',
    example: {
      format: 1,
      view: 'compare',
      title: 'Our server costs the same always; the cloud saves us the upkeep',
      why: 'Two ways to host, on what decides it',
      zones: [
        { id: 'own', label: 'Our own server' },
        { id: 'cloud', label: 'Cloud service' },
      ],
      nodes: [
        box('own-cost', 'Fixed, paid yearly', { zone: 'own', row: 'Cost' }),
        box('cloud-cost', 'Grows with use', { zone: 'cloud', row: 'Cost' }),
        box('own-care', 'We update it', { zone: 'own', row: 'Upkeep' }),
        box('cloud-care', 'They update it', { zone: 'cloud', row: 'Upkeep' }),
      ],
    },
  },
  story: {
    use: 'something travels through the drawing or changes on the way. Steps play one by one over any form: "say" a sentence, the boxes and connections it lights, "carries" what travels, "becomes" what it turns into (the next step carries it by its new name).',
    not: 'the steps would only repeat the labels already drawn.',
    example: {
      format: 1,
      title: 'Nothing is packed until it is paid',
      why: 'What the order becomes at each stop',
      nodes: [box('shop', 'Shop'), box('pay', 'Payments'), box('store', 'Warehouse')],
      edges: [line('e1', 'shop', 'pay'), line('e2', 'pay', 'store')],
      story: [
        {
          id: 's1',
          say: 'The cart leaves the shop as an order with no money yet',
          edges: ['e1'],
          carries: 'order',
        },
        {
          id: 's2',
          say: 'Once the bank answers, the order can be packed',
          nodes: ['pay'],
          becomes: 'paid order',
        },
        {
          id: 's3',
          say: 'The warehouse gets it and packs it',
          edges: ['e2'],
          carries: 'paid order',
        },
      ],
    },
  },
};

// The example as the text of a file.
export const exampleFile = (form: GuideForm): string => JSON.stringify(GUIDES[form].example);

// The kinds the canvas draws in a way of their own (ui/src/diagram-live/kinds.ts); any other word is
// a plain box that says it.
export const GUIDE_KINDS = [
  'person',
  'client',
  'phone',
  'service',
  'worker',
  'schedule',
  'store',
  'queue',
  'files',
  'external',
  'ai',
  'security',
] as const;

// What the example of a frame does not say by itself, and a small model got wrong.
const FRAMES =
  'When only one of several things happens, write the messages of the first case, then those of the next, one after another, and put them all in one frame: "kind": "either", "from" and "to" the first and the last message of all of them, "label" the first case; each other case is one of "branches", its "from" the first message of that case. Other kinds, with no branches: "loop" (repeats), "optional" (only sometimes).';

export function guideText(form: GuideForm): string {
  const { use, not } = GUIDES[form];
  return [
    `${form}: use it when ${use}`,
    `Not when ${not}`,
    'Example (name the file something.diagram.json):',
    exampleFile(form),
    ...(form === 'sequence' ? [FRAMES] : []),
    `A box's "kind" (${GUIDE_KINDS.join(', ')}) gives it a shape, an icon and a colour of its own; "shape", "icon" and "color" change each. Looks, all optional: ${LOOK_NAMES.replace(/; view:.*$/, '')}.`,
    ...(form === 'story'
      ? []
      : ['If something travels or changes on the way, add a story: otea diagram story.']),
    'Then: otea diagram check <file>, and attach it. If you change it later, keep the ids it had.',
  ].join('\n');
}
