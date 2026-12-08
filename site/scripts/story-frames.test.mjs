// The three landing scenes (talk, handoff, phone) tell one story, and their captured screens must agree:
//   - the assistant's name is its own: it never shows as the one who does, delivers or finishes a task
//     (AGENTS.md: `assistantNameFor`; README: the assistant never takes or hands off an item);
//   - an item the scenes share (same id) has the same title, the same board and the same worker in each;
//   - every scene shows the same boards in the sidebar, in the same order.
// The screens come from the real desk (scripts/capture-*.mjs); nothing here reads the app's code.
//   node --test scripts/story-frames.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const LANGS = ['es', 'en'];
const SCENES = ['talk', 'handoff', 'phone'];

const load = (scene, lang) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../src/scenes/${scene}/frames/${lang}.json`, import.meta.url)),
      'utf8',
    ),
  );

// Every string of a captured file (the markup of the screens, the fixed fields), whatever its shape.
function strings(value, into = []) {
  if (typeof value === 'string') into.push(value);
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) strings(v, into);
  return into;
}

// The words the desk says of who does a task, who delivers it and who finishes it, in both languages. Each
// pattern captures the agent's name; one that matches nothing in the real screens would hide a break, so the
// last test of this file feeds them a screen that has the name where it must not be.
const WORKER_PATTERNS = [
  /<dt>(?:Who does it|Quién lo hace)<\/dt><dd>(?:<[^>]*>)*[^<]*<\/span>([^<]+)</g, // the sheet's details
  /<b>([^<]+)<\/b> (?:hands it to you|te lo entrega|is on it|lo está haciendo|did it)/g, // the standfirst
  /(?:handed over by|entrega|done by|lo hace|lo hizo) <b>([^<]+)<\/b>/g, // a row's line
  /(?:handed off by|lo entregó) ([^<]+)</g, // the round's note
  /class="rd-who">([^<]+)</g, // the rounds
  /class="rw">· <b>([^<]+)<\/b>/g, // the rounds' header
];
// The assistant is the one Hablar's entry and status line name: «assistant is listening», «asistente está conectado».
const ASSISTANT_PATTERN =
  /(?:id="nrow-hint-hablar" hidden="">|id="tab-assistant-status" hidden="">|class="hb-status"[^>]*><span>)([^<\s]+) /g;
// An item on a list or a chip: its id, its title and, on a list, its board.
const ITEM_PATTERNS = [
  /class="hb-id">([A-Z]+-\d+)<\/span><span class="hb-ttl">([^<]+)</g, // Talk's chips
  /data-s="([A-Z]+-\d+):id">[^<]*<\/span><span class="bd"><span class="bdc">([^<]+)<\/span>/g, // a row's board
  /data-s="([A-Z]+-\d+):t">([^<]+)</g, // a row's title
];
// The sidebar names each board in its label: «Tareas, Te toca: 1 · Abiertos: 1».
const BOARD_PATTERN = /([^"<>|]+), (?:Te toca|Your turn): \d+ · /g;

const unique = (list) => [...new Set(list)];
const matches = (html, pattern) => [...html.matchAll(pattern)];

// What a capture says, read from its screens.
export function storyOf(file) {
  const html = strings(file);
  const doers = unique(
    html.flatMap((h) => WORKER_PATTERNS.flatMap((p) => matches(h, p).map((m) => m[1].trim()))),
  );
  const assistants = unique(html.flatMap((h) => matches(h, ASSISTANT_PATTERN).map((m) => m[1])));
  const titles = new Map();
  const boardOf = new Map();
  for (const h of html) {
    for (const m of matches(h, ITEM_PATTERNS[0])) titles.set(m[1], m[2]);
    for (const m of matches(h, ITEM_PATTERNS[2])) titles.set(m[1], m[2]);
    for (const m of matches(h, ITEM_PATTERNS[1])) boardOf.set(m[1], m[2]);
  }
  // the boards, in the order the sidebar lists them, from the first screen that has the sidebar
  const sidebars = html
    .map((h) => matches(h, BOARD_PATTERN).map((m) => m[1].trim()))
    .filter((b) => b.length);
  return { doers, assistants, titles, boardOf, sidebars };
}

const stories = (lang) =>
  Object.fromEntries(SCENES.map((scene) => [scene, storyOf(load(scene, lang))]));

describe('the assistant keeps its own name', () => {
  for (const lang of LANGS) {
    test(`${lang}: the screens say who the assistant is, and workers are other agents`, () => {
      for (const [scene, story] of Object.entries(stories(lang))) {
        assert.equal(
          story.assistants.length,
          1,
          `${scene}: one assistant, found ${story.assistants}`,
        );
        assert.ok(story.assistants[0].length > 1, `${scene}: the assistant's name`);
      }
      const names = unique(Object.values(stories(lang)).flatMap((s) => s.assistants));
      assert.equal(names.length, 1, `the same assistant in every scene, found ${names}`);
    });

    test(`${lang}: the assistant is never the one who does, delivers or finishes a task`, () => {
      const all = stories(lang);
      const assistant = all.talk.assistants[0];
      for (const [scene, story] of Object.entries(all)) {
        assert.ok(
          !story.doers.includes(assistant),
          `${scene}: «${assistant}» appears as a worker (${story.doers})`,
        );
      }
    });
  }

  test('the guard sees an assistant that takes a task (a screen that says it does)', () => {
    const real = load('handoff', 'en');
    const worker = storyOf(real).doers[0];
    assert.ok(worker, 'the handoff screens name a worker');
    const assistant = storyOf(real).assistants[0];
    // the same capture, with the worker's name replaced by the assistant's
    const broken = JSON.parse(JSON.stringify(real).replaceAll(worker, assistant));
    assert.ok(
      storyOf(broken).doers.includes(assistant),
      'the patterns find the assistant as a worker',
    );
  });
});

describe('one item is the same item in every scene', () => {
  for (const lang of LANGS) {
    test(`${lang}: an id the scenes share has the same title, board and worker`, () => {
      const all = stories(lang);
      const shared = [];
      for (const a of SCENES) {
        for (const b of SCENES) {
          if (a >= b) continue;
          for (const [id, title] of all[a].titles) {
            if (!all[b].titles.has(id)) continue;
            shared.push(`${a}/${b}:${id}`);
            assert.equal(
              all[b].titles.get(id),
              title,
              `${id} is titled differently in ${a} and ${b}`,
            );
            const boards = [all[a].boardOf.get(id), all[b].boardOf.get(id)].filter(Boolean);
            assert.ok(
              boards.length < 2 || boards[0] === boards[1],
              `${id} is on two boards: ${boards}`,
            );
          }
        }
      }
      assert.ok(shared.length >= 3, `the three scenes share an item (found ${shared})`);
    });

    test(`${lang}: the task the handoff and the phone follow is one of the talk's three items`, () => {
      const talk = load('talk', lang);
      for (const scene of ['handoff', 'phone']) {
        const { id } = load(scene, lang);
        assert.ok(
          talk.ids.includes(id),
          `${scene} follows ${id}, which the talk scene does not make (${talk.ids})`,
        );
        assert.ok(stories(lang)[scene].titles.has(id), `${scene}: the screens show ${id}`);
        assert.equal(
          stories(lang)[scene].titles.get(id),
          stories(lang).talk.titles.get(id),
          `${scene}: ${id}'s title`,
        );
      }
    });

    // claude (tasks) is the worker of the handoff's task, opencode (content) of the phone's piece; codex (bugs) carries
    // the third item in both. Nobody else does anything (scripts/capture-lib.mjs: WORKERS).
    test(`${lang}: each scene follows the item of its board's agent, and the only agents are the three of the project`, () => {
      const { handoff, phone } = stories(lang);
      assert.deepEqual(
        [...handoff.doers].sort(),
        ['claude', 'codex', 'opencode'],
        'handoff: the three agents carry the three items',
      );
      assert.deepEqual(
        [...phone.doers].sort(),
        ['claude', 'codex', 'opencode'],
        'phone: the same three agents',
      );
      const handoffTask = load('handoff', lang);
      const phonePiece = load('phone', lang);
      assert.match(
        JSON.stringify(handoffTask.states.review.sheet),
        /<b>claude<\/b>|>claude</,
        'the handoff review sheet names claude',
      );
      assert.match(
        JSON.stringify(phonePiece.phone.states.review.sheet),
        /opencode/,
        'the phone review sheet names opencode',
      );
    });

    test(`${lang}: the handoff follows the tasks board's item and the phone the content board's`, () => {
      const talk = stories(lang).talk;
      const boards = (id) => talk.titles.has(id) && [...load('talk', lang).ids].indexOf(id);
      // the talk makes the items in the boards' order (bugs, tasks, content): the second is the tasks board's, the third the content board's
      assert.equal(boards(load('handoff', lang).id), 1, 'the handoff follows the second item');
      assert.equal(boards(load('phone', lang).id), 2, 'the phone follows the third item');
    });
  }
});

// ── the world goes forward: the scenes play in page order (talk, handoff, phone) and are one project ──
// The numbers the desk shows (the boards' counts, the sections of Te toca, «Cerrados», what the day's recap says
// the person did, the agents pill) are facts of one project, so across the scenes none of them may go backwards
// and no item that was in progress may vanish (AGENTS.md: what Otea shows must be true).

const pageOrder = (lang) => {
  const talk = load('talk', lang);
  const handoff = load('handoff', lang);
  const phone = load('phone', lang);
  return [
    ...Object.entries(talk.states).map(([name, s]) => ({
      scene: 'talk',
      name,
      navs: s.regions.navs,
      topbar: s.regions.topbar,
    })),
    ...Object.entries(handoff.states).map(([name, s]) => ({ scene: 'handoff', name, ...s })),
    // the phone scene opens on the desk's pairing dialog, then the phone is the one that shows Te toca
    { scene: 'phone', name: 'desk-qr', ...phone.desk.states.qr },
    ...['toca', 'review', 'approved'].map((name) => ({
      scene: 'phone',
      name,
      ...phone.phone.states[name],
    })),
  ];
};

const text = (html) => (html ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ');
const SECTIONS = ['atasco', 'preguntas', 'revisiones', 'propios', 'encamino', 'cerrados'];

// What one screen says, as numbers. A screen with no list (Talk's, the phone's pairing) has no sections or rows.
export function readScreen(screen) {
  const boards = new Map();
  // each board's sidebar row says its counts in a visually hidden label: «Tareas, Te toca: 1 · Abiertos: 1»
  for (const m of (screen.navs ?? '').matchAll(
    /<span class="visually-hidden">([^<]+?), (?:Te toca|Your turn): (\d+) · (?:Abiertos|Open): (\d+)<\/span>/g,
  )) {
    boards.set(m[1].trim(), { turn: Number(m[2]), open: Number(m[3]) });
  }
  const pill = text(screen.topbar).match(/(\d+) (trabajando|working|conectad[oa]s?|connected)/);
  const head = text(screen.head);
  const said = (re) => (head.match(re) ? Number(head.match(re)[1]) : null);
  const blocks = screen.blocks ?? [];
  // A section the list does not draw counts as none, except «Cerrados»: the phone never draws it, so it says nothing.
  const sections = blocks.some((b) => b.kind === 'sec')
    ? Object.fromEntries(
        SECTIONS.map((s) => [
          s,
          blocks.find((b) => b.key === `sec:${s}`)?.count ?? (s === 'cerrados' ? null : 0),
        ]),
      )
    : null;
  // The phone folds «En camino» into one line («El IVA sale… y 1 más»): its items are not rows to follow by id.
  const folded = blocks.some((b) => b.key?.startsWith('fold:'));
  return {
    boards,
    pill: pill ? { working: /trabajando|working/.test(pill[2]), n: Number(pill[1]) } : null,
    delivered: said(/(?:entregaron|handed over) (\d+)/),
    approved: said(/(?:aprobaste|you approved) (\d+)/),
    sentBack: said(/(?:devolviste|sent back) (\d+)/),
    sections,
    rows:
      sections && !folded
        ? blocks.filter((b) => b.kind === 'row').map((b) => ({ id: b.key, look: b.look }))
        : null,
  };
}

// What breaks in a timeline of screens, each as a sentence naming the scene and the screen. Empty when it holds.
export function storyBreaks(screens, talkIds) {
  const breaks = [];
  const at = (s) => `${s.scene}/${s.name}`;
  const never = new Map(); // a number that only goes up: its name -> {value, where}
  const up = (s, name, value) => {
    if (value === null || value === undefined) return;
    const before = never.get(name);
    if (before && value < before.value)
      breaks.push(`${name} went from ${before.value} (${before.where}) to ${value} (${at(s)})`);
    else never.set(name, { value, where: at(s) });
  };
  const seen = new Map(talkIds.map((id) => [id, 'talk']));
  let closed = 0;
  let totalAtTalk = null;
  for (const s of screens) {
    const r = readScreen(s);
    up(s, 'the recap «handed over»', r.delivered);
    up(s, 'the recap «approved»', r.approved);
    up(s, 'the recap «sent back»', r.sentBack);
    if (r.sections) {
      if (r.sections.cerrados !== null) closed = Math.max(closed, r.sections.cerrados);
      up(s, '«Cerrados»', r.sections.cerrados);
      // the sections of Te toca add up to what the sidebar says is open
      const openBySections = SECTIONS.filter((x) => x !== 'cerrados').reduce(
        (n, x) => n + r.sections[x],
        0,
      );
      const openByBoards = [...r.boards.values()].reduce((n, b) => n + b.open, 0);
      if (openBySections !== openByBoards)
        breaks.push(
          `${at(s)}: the sections of Te toca count ${openBySections} open, the boards ${openByBoards}`,
        );
      // the agents pill says how many items agents hold right now: no more than «En camino» holds
      const pillWorking = r.pill?.working ? r.pill.n : 0;
      if (pillWorking > r.sections.encamino)
        breaks.push(
          `${at(s)}: the pill says ${pillWorking} working, «En camino» holds ${r.sections.encamino}`,
        );
      if (r.rows) {
        // an item that was ever shown as a row is still a row: nothing in progress vanishes
        for (const id of seen.keys())
          if (!r.rows.some((row) => row.id === id))
            breaks.push(`${at(s)}: ${id} (shown in ${seen.get(id)}) is gone`);
        for (const row of r.rows) if (!seen.has(row.id)) seen.set(row.id, at(s));
        // and, with every row on the list, the pill counts exactly the items an agent is working on
        const working = r.rows.filter((row) => row.look === 'working').length;
        if (pillWorking !== working)
          breaks.push(
            `${at(s)}: the pill says ${pillWorking} working, the list shows ${working} items with an agent`,
          );
      }
    }
    // every item of the project is open or closed: the total never goes down, and is the three the talk made
    if (r.boards.size) {
      const total = [...r.boards.values()].reduce((n, b) => n + b.open, 0) + closed;
      up(s, 'the items of the project (open and closed)', total);
      if (s.scene === 'talk' && s.name === 'taken') totalAtTalk = total;
      else if (totalAtTalk !== null && total !== totalAtTalk)
        breaks.push(`${at(s)}: the project has ${total} items, the talk made ${totalAtTalk}`);
    }
  }
  return breaks;
}

describe('the world goes forward across the scenes, in page order', () => {
  for (const lang of LANGS) {
    test(`${lang}: no count goes back and no item in progress vanishes`, () => {
      assert.deepEqual(storyBreaks(pageOrder(lang), load('talk', lang).ids), []);
    });
  }

  test('the guard sees an item that vanishes, a count that goes back and a pill that disagrees', () => {
    const screens = pageOrder('en');
    const ids = load('talk', 'en').ids;
    const lose = (screen) => ({ ...screen, blocks: screen.blocks.filter((b) => b.key !== ids[0]) });
    const handoff = screens.findIndex((s) => s.scene === 'handoff' && s.blocks);
    const vanished = screens.map((s, i) => (i === handoff ? lose(s) : s));
    assert.match(storyBreaks(vanished, ids).join('\n'), new RegExp(`${ids[0]} .* is gone`));

    const rewound = screens.map((s) =>
      s.scene === 'phone' && s.name === 'toca'
        ? {
            ...s,
            head: s.head.replace(
              /you approved <span class="n you"><span class="nv" data-v="\d+">\d+/,
              'you approved <span class="n you"><span class="nv" data-v="0">0',
            ),
          }
        : s,
    );
    const approved = readScreen(
      screens.find((s) => s.scene === 'handoff' && s.name === 'approved'),
    ).approved;
    assert.ok(approved >= 1, 'the handoff ends with an approval');
    assert.match(storyBreaks(rewound, ids).join('\n'), /approved» went from/);

    const pill = screens.map((s) =>
      s.scene === 'handoff' && s.name === 'working'
        ? { ...s, topbar: s.topbar.replace(/\d+ working/, '9 working') }
        : s,
    );
    assert.match(storyBreaks(pill, ids).join('\n'), /pill says 9 working/);
  });
});

describe('every scene shows the same project', () => {
  for (const lang of LANGS) {
    test(`${lang}: the same boards in the sidebar, in the same order, on every screen`, () => {
      const all = stories(lang);
      const talk = all.talk.sidebars[0];
      assert.equal(talk.length, 3, `the talk scene's boards: ${talk}`);
      for (const [scene, story] of Object.entries(all)) {
        assert.ok(story.sidebars.length > 0, `${scene}: a sidebar`);
        for (const boards of story.sidebars)
          assert.deepEqual(boards, talk, `${scene}: ${boards} is not ${talk}`);
      }
    });
  }
});

// ── the phone's forms tell the same story (talk and handoff in the app's own phone layout) ──
// The phone folds the agents' items into one line («El IVA sale… y 2 más») and has no rail on screen, so what is checked is
// what it does show: the same assistant, the same item with the same title, the same boards, and the same counts going
// forward.
describe('the phone forms keep the story', () => {
  const phoneStories = (lang) => ({
    talk: storyOf(load('talk', `phone-${lang}`)),
    handoff: storyOf(load('handoff', `phone-${lang}`)),
  });

  for (const lang of LANGS) {
    test(`${lang}: the same assistant, and the assistant is never a worker`, () => {
      const desk = stories(lang).talk.assistants[0];
      for (const [scene, story] of Object.entries(phoneStories(lang))) {
        assert.deepEqual(story.assistants, [desk], `${scene}: the assistant is ${desk}`);
        assert.ok(!story.doers.includes(desk), `${scene}: «${desk}» appears as a worker`);
      }
    });

    test(`${lang}: the item the handoff follows is the talk's second, with the same title and agent`, () => {
      const talk = load('talk', `phone-${lang}`);
      const handoff = load('handoff', `phone-${lang}`);
      assert.deepEqual(talk.ids, load('talk', lang).ids, 'the same three items, in the same order');
      assert.equal(handoff.id, load('handoff', lang).id);
      const found = phoneStories(lang);
      assert.equal(
        found.handoff.titles.get(handoff.id),
        found.talk.titles.get(handoff.id),
        'the same title in both',
      );
      assert.equal(
        found.handoff.titles.get(handoff.id),
        stories(lang).talk.titles.get(handoff.id),
        'and as the desk calls it',
      );
      // the agent of the tasks board does it: nobody else shows up as the doer
      assert.deepEqual([...new Set(found.handoff.doers)], ['claude']);
      assert.match(JSON.stringify(handoff.states.review.sheet), /<b>claude<\/b>/);
    });

    test(`${lang}: the same boards, in the same order`, () => {
      const desk = stories(lang).talk.sidebars[0];
      for (const [scene, story] of Object.entries(phoneStories(lang))) {
        assert.ok(story.sidebars.length > 0, `${scene}: a list of boards`);
        for (const boards of story.sidebars) assert.deepEqual(boards, desk, scene);
      }
    });

    test(`${lang}: no count goes back, from the talk to the phone scene, on the phone's screens`, () => {
      const talk = load('talk', `phone-${lang}`);
      const handoff = load('handoff', `phone-${lang}`);
      const phone = load('phone', lang);
      const screens = [
        ...Object.entries(talk.states).map(([name, s]) => ({
          scene: 'talk(phone)',
          name,
          navs: s.regions.navs,
          topbar: s.regions.topbar,
        })),
        ...Object.entries(handoff.states).map(([name, s]) => ({
          scene: 'handoff(phone)',
          name,
          ...s,
        })),
        { scene: 'phone', name: 'desk-qr', ...phone.desk.states.qr },
        ...['toca', 'review', 'approved'].map((name) => ({
          scene: 'phone',
          name,
          ...phone.phone.states[name],
        })),
      ];
      // The phone never draws «Cerrados», so what it closed is not on its screens: the project's total (open and closed) is
      // the desk's check. On the phone the task closing shows as the open items going from three to two, and the recap
      // saying that the person approved one.
      const breaks = storyBreaks(screens, talk.ids).filter(
        (b) => !b.startsWith('the items of the project'),
      );
      assert.deepEqual(breaks, []);
      const open = (name) =>
        [...readScreen(handoff.states[name]).boards.values()].reduce((n, b) => n + b.open, 0);
      assert.equal(open('review2'), 3);
      assert.equal(open('approved'), 2, 'approving the task closes it');
      assert.equal(readScreen(handoff.states.approved).approved, 1);
      assert.equal(readScreen(handoff.states.handed2).sentBack, 1);
    });
  }
});
