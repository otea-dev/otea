import { describe, expect, it } from 'vitest';
import { announces } from '../server/turn-words.ts';
import * as core from './agent-prompts.ts';
import {
  agentPrompt,
  connectFacts,
  designPrompt,
  greetingLine,
  isPromptKind,
  isRole,
  joinPrompt,
  PROMPT_KINDS,
  ROLES,
  rolePrompt,
} from './agent-prompts.ts';

// One first-run prompt: the assistant's. A project with no boards of its own gets the assistant's
// text with the onboarding in it (read the project, interview the person, draft the boards);
// one with boards gets the same text without it. There is no separate «start» prompt.
describe('the assistant text onboards a project with no boards of its own', () => {
  const ONBOARDING = 'otea board draft --new';

  for (const lang of ['en', 'es'] as const) {
    it(`drafts the boards with the person first, then goes on with its role (${lang})`, () => {
      const lines = rolePrompt('assistant', lang, { name: 'ana' }).split('\n');
      const draft = lines.findIndex((line) => line.includes(ONBOARDING));
      const listen = lines.findIndex((line) => line.startsWith('2. '));
      const setup = lines.findIndex((line) => line.startsWith('1. '));

      expect(draft).toBeGreaterThan(setup);
      expect(draft).toBeLessThan(listen);
      // It tells the assistant how to find out there are none: otea board (the MCP tool board) says
      // «No boards yet» or lists only the built-in Requests (Pedidos).
      const text = lines.join('\n');
      expect(text).toContain('otea board --as ana');
      expect(text).toMatch(/MCP[^.]*`board`/);
      expect(text).toContain('No boards yet');
      expect(text).toContain(lang === 'es' ? 'Pedidos' : 'Requests');
      // The interview, one question at a time and in plain words, with the four outcomes.
      expect(text).toMatch(lang === 'es' ? /una pregunta a la vez/ : /one question at a time/);
      for (const outcome of lang === 'es'
        ? [
            'encaja tal cual',
            'encaja con estos cambios',
            'tablero propio',
            'no es una buena opción',
          ]
        : ['fits as it is', 'fits with these changes', 'board of its own', 'not a good fit'])
        expect(text).toContain(outcome);
      expect(text).toContain('--why');
      expect(text).toContain('--template');
      expect(text).toContain('--file .otea/tmp/board.json');
      // The board a draft hands in on is named in the screen's words, not the Spanish built-in's.
      expect(text).toContain(lang === 'es' ? '<id del Pedido>' : '<request id>');
      expect(text).toMatch(lang === 'es' ? /lo publico yo/ : /I publish it/);
      expect(text).not.toMatch(/otea topic|\bTopics\b|\bTemas\b/);
    });

    it(`says nothing of drafting boards once the project has boards of its own (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });

      expect(text).not.toContain(ONBOARDING);
      expect(text).not.toContain('board.json');
      expect(text).toContain('otea wait --assistant --as ana');
    });

    // The person who pasted the text is looking at the Assistant view: the first session speaks
    // there first and never only in its terminal. With no boards that is the first question of the
    // onboarding, in the text, before it waits. With boards it is a greeting `otea conversation`
    // prints while nothing was said (cli/assistant-moments.test.ts), and the text has it read the
    // conversation first.
    it(`has the first session speak first in the conversation, with no boards (${lang})`, () => {
      const lines = rolePrompt('assistant', lang, { name: 'ana' }).split('\n');
      const first = lines.findIndex(
        (line) => line.includes('otea say "<') && !/^\d+\. /.test(line),
      );
      const listen = lines.findIndex((line) => line.startsWith('2. '));

      expect(first).toBeGreaterThan(-1);
      expect(first).toBeLessThan(listen);
      expect(lines[first]).toContain('--as ana');
      expect(lines[first]).toMatch(/--reply-to/);
      expect(lines[first]).toContain(lang === 'es' ? 'en Asistente' : 'in the Assistant view');
      expect(lines.slice(first, listen).join('\n')).toContain(
        lang === 'es' ? 'Tu primer mensaje me saluda' : 'Your first message greets me',
      );
    });

    it(`has a session on a project with boards read the conversation, which asks it to greet (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      expect(text).toContain('`otea conversation --as ana`');

      const greeting = greetingLine(lang, 'ana');
      expect(greeting).toContain('otea say "<');
      expect(greeting).toContain('--as ana');
      expect(greeting).toMatch(/--reply-to/);
      expect(greeting).toContain(lang === 'es' ? 'en Asistente' : 'in the Assistant view');
    });

    // A person who has just installed Otea answers with taps: it offers to guide them, asks how they
    // work before it recommends a board, and never sends their request to the built-in Requests.
    it(`offers to guide, asks how the person works, then recommends (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const order = (
        lang === 'es'
          ? [
              'Cuando está vacío, o no puedes saber qué es',
              '¿quiero que me guíes para empezar?',
              '¿Cómo suele empezar un pedido mío?',
              'Luego recomiéndame una sola cosa',
              'otea board draft --new',
              'después viene el primer ítem',
            ]
          : [
              'When it is empty, or you cannot tell what it is',
              'do I want you to guide me to start?',
              'How does a request of mine usually start?',
              'Then recommend one thing',
              'otea board draft --new',
              'the first item comes next',
            ]
      ).map((step) => text.indexOf(step));
      expect(order.every((at) => at > -1)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(text).toContain(
        lang === 'es' ? 'nunca un ítem de Pedidos' : 'never an item of Requests',
      );
    });

    // The on-screen guide tells the person what Your turn is and what approving or sending back does
    // when each first comes up, so the assistant no longer says them (and is not paid for them at every
    // turn); what Otea is for, that a board can change and that there can be several, it still says,
    // in its greeting and in its guidance, whatever the screen does.
    it(`leaves Your turn and approving to the screen and keeps what a board is for (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const guidance = text.slice(
        text.indexOf(lang === 'es' ? 'Tu primer mensaje' : 'Your first message'),
      );
      const line = guidance.slice(0, guidance.indexOf('\n'));
      expect(line).not.toContain(lang === 'es' ? 'Te toca es donde' : 'Your turn is where');
      expect(line).not.toContain(lang === 'es' ? 'aprobar es mi sí' : 'approving is my yes');
      expect(line).toContain(
        lang === 'es' ? 'los tableros se pueden cambiar' : 'boards can be changed',
      );
      expect(line).toContain(lang === 'es' ? 'puede haber varios' : 'there can be several');
      const greeting = greetingLine(lang, 'ana');
      expect(greeting).toContain(
        lang === 'es' ? 'Otea sirve también para planificar' : 'Otea serves to plan too',
      );
      expect(greeting).toContain(lang === 'es' ? 'puede haber varios' : 'there can be several');
    });

    // What a board is (the route of every request, between the person and the agents) is the guide's
    // to say, in the box of the first board and in the conversation's: the assistant never says that
    // same sentence a second time, in its guidance or in its greeting.
    it(`leaves what a board is to the screen's guide, and says only that boards change and can be several (${lang})`, () => {
      for (const text of [
        rolePrompt('assistant', lang, { name: 'ana' }),
        rolePrompt('assistant', lang, { name: 'ana', ownBoards: true }),
        greetingLine(lang, 'ana'),
      ]) {
        expect(text).not.toMatch(
          lang === 'es'
            ? /un tablero es el recorrido que sigue cada pedido/
            : /a board is the route each request/,
        );
      }
    });

    // What was asked of it in the terminal left its questions there, where nobody saw them.
    it(`answers in the terminal and asks in the Assistant view (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      expect(text).toContain(
        lang === 'es'
          ? 'Lo que me preguntes va siempre en Asistente, también si te escribí en la terminal'
          : 'What you ask me always goes in the Assistant view, also when I wrote in the terminal',
      );
      // What it said in Otea was written again in the terminal, at the person's cost.
      expect(text).toContain(
        lang === 'es' ? 'Nunca escribas lo mismo dos veces' : 'Never write the same thing twice',
      );
    });

    // `otea board` lists published boards only: it must not be said to show a draft. Where a draft
    // waits is what that command says, when it is asked (src/cli/first-board.test.ts), and what
    // `otea create` says to a request made before a board: the text sends the assistant to both.
    it(`checks for boards with what otea board really lists, drafts apart (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });

      expect(text).not.toMatch(/draft I have not published counts|borrador que no publiqué cuenta/);
      expect(text).toContain(
        lang === 'es'
          ? '`otea board` dice cuándo un borrador espera a que lo publique'
          : '`otea board` says when a draft waits for me to publish it',
      );
    });

    // A request waiting on a worker is asked once, with the flag that makes it a minute, in the first
    // question: a second one is refused while the first waits (src/app/answer-unread-holder.test.ts).
    it(`says --returned in the first question for a holder that came back and is gone (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });

      expect(text).toContain('`--returned`');
    });

    // Said as it is: nobody takes a request the moment it is queued.
    it(`never has the assistant say an agent takes a request now (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });

      expect(text).not.toMatch(/; un agente lo toma ahora"|; an agent takes it now"/);
      expect(text).toContain(
        lang === 'es'
          ? 'hasta entonces que espera a un agente'
          : 'until then that it waits for an agent',
      );
    });
  }

  // It answers with a drawing without the word being said, however the two talk.
  it.each(['en', 'es'] as const)('knows it can draw an answer (%s)', (lang) => {
    for (const direct of [false, true]) {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true, direct });
      expect(text).toContain('```diagram');
      expect(text).toContain('`otea diagram`');
    }
  });

  // With no tool to launch one, the assistant said an agent was starting and then took it back: what
  // the person is told of a start comes after it.
  it.each([
    ['en', /Only once one runs, never before, not even in your chat/],
    ['es', /Solo cuando ya corra, nunca antes, tampoco en tu chat/],
  ] as const)('has a start told only once the agent runs (%s)', (lang, rule) => {
    expect(rolePrompt('assistant', lang, { name: 'ana', ownBoards: true })).toMatch(rule);
  });

  // The text is paid for at every turn and may not grow: each size is what it is now, after what is
  // needed at one moment only moved to that moment (0.38: the ordinary text is under 12,900, half of
  // what it was), with no slack to grow back into. Raise one only on purpose, and say why in the
  // commit.
  // One truth: what they want done "from now on" is a rule, never a permission that is refused.
  it.each([
    ['en', /standing permission \("from now on"\)/, /"from now on" too.*--replaces.*--board/],
    ['es', /permiso permanente \(«desde ahora»\)/, /«de ahora en más».*--replaces.*--board/],
  ] as const)('says one thing of a lasting preference (%s)', (lang, old, says) => {
    const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
    expect(text).not.toMatch(old);
    expect(text).toMatch(says);
    expect(text).toMatch(
      lang === 'es' ? /^16\. .*nunca un permiso/m : /^16\. .*never a permission/m,
    );
  });

  it('does not grow: the assistant text is no longer than it is', () => {
    // Raised once by about 100 to 250 characters after the halving: a review found protecting rules
    // lost in it (a request no board fits, the older conversation, a question the person settled).
    // Raised by one line in 0.40: what to do with a lasting preference, which no command can say
    // before the assistant has read it.
    // Raised again in 0.40 by 39 (en) and 49 (es): rule 16 also says how a rule is corrected and
    // where it applies, and it is not paid for by trimming the other rules.
    const was = { en: [15_865, 12_372, 12_827], es: [16_565, 12_869, 13_091] } as const;
    for (const lang of ['en', 'es'] as const) {
      const [onboarding, boards, direct] = was[lang];
      const size = (facts: { ownBoards?: boolean; direct?: boolean }) =>
        rolePrompt('assistant', lang, { name: 'ana', ...facts }).length;
      expect(size({})).toBeLessThanOrEqual(onboarding);
      expect(size({ ownBoards: true })).toBeLessThanOrEqual(boards);
      expect(size({ ownBoards: true, direct: true })).toBeLessThanOrEqual(direct);
    }
  });

  // A rule kept in one language and dropped in the other is how the halved text lost some: each rule
  // names the same commands and options in both, in every variant.
  it('names the same commands and options in the same rules in English and Spanish', () => {
    const named = (lang: 'en' | 'es', facts: Parameters<typeof rolePrompt>[2]) => {
      const rules = new Map<string, Set<string>>();
      let rule = 'intro';
      for (const line of rolePrompt('assistant', lang, facts).split('\n')) {
        rule = /^(\d+)\. /.exec(line)?.[1] ?? rule;
        const found = rules.get(rule) ?? new Set<string>();
        for (const [, code = ''] of line.matchAll(/`([^`]*)`/g)) {
          for (const [, command] of code.matchAll(/\botea ([a-z]+(?: [a-z]+)?)/g)) {
            found.add(`otea ${command}`);
          }
          for (const [option] of code.matchAll(/--[a-z][a-z-]*|@otea [a-z]+/g)) found.add(option);
        }
        rules.set(rule, found);
      }
      return Object.fromEntries([...rules].map(([key, found]) => [key, [...found].sort()]));
    };
    for (const ownBoards of [false, true]) {
      for (const direct of [false, true]) {
        for (const agents of [undefined, 'yes', 'ask', 'no'] as const) {
          const facts = {
            name: 'ana',
            ownBoards,
            direct,
            ...(agents === undefined ? {} : { agents }),
          };
          expect(named('es', facts), JSON.stringify(facts)).toEqual(named('en', facts));
        }
      }
    }
  });

  // What the halved text had lost and a review found, by hand and for both languages.
  it.each([
    [
      'en',
      /if it fits no board, make none: offer a board that does/,
      /or I settled it another way/,
    ],
    [
      'es',
      /si no encaja en ninguno, no lo crees: ofrece un tablero que sí/,
      /o ya la resolví, retírala/,
    ],
  ] as const)(
    'creates nothing for a request no board fits and drops a settled question (%s)',
    (lang, noBoard, settled) => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      expect(text.split('\n').find((line) => line.startsWith('4. '))).toMatch(noBoard);
      expect(text.split('\n').find((line) => line.startsWith('6. '))).toMatch(settled);
    },
  );

  // A program Otea holds is told how the two talk in other words, and nothing else changes.
  it.each(['en', 'es'] as const)('the direct text has no wait nor say to answer (%s)', (lang) => {
    for (const ownBoards of [false, true]) {
      const facts = { name: 'ana', ownBoards };
      const manual = rolePrompt('assistant', lang, facts);
      const direct = rolePrompt('assistant', lang, { ...facts, direct: true });
      for (const gone of ['--reply-to', '--consultation', '--request', '--new-topic', '--topic ']) {
        expect(direct).not.toContain(gone);
      }
      expect(direct).not.toContain('otea wait --assistant --as');
      expect(direct).not.toContain('otea conversation');
      // Its whole answer arrives at once here: a line announcing the wait would arrive with it.
      const slow = lang === 'es' ? 'de 1 a 2 minutos' : '1 to 2 minutes';
      expect(manual).toContain(slow);
      expect(direct).not.toContain(slow);
      // Every `otea say` left is a card or a withdrawal, or the rule that says so.
      for (const [said] of direct.matchAll(/`otea say [^`]+`/g)) {
        expect(said).toMatch(/--send-back|--return|--withdraw/);
      }
      expect(direct).toContain('@otea links');
      expect(direct).toContain('@otea option');
      // Asked to name few items: put into rule 7 by replacement, so it is checked to be there.
      expect(direct).toMatch(
        lang === 'es'
          ? /^7\. .*Nombra solo los ítems que la respuesta necesita/m
          : /^7\. .*Name only the items the answer needs/m,
      );
    }
  });

  // The person sees the first word at once, not after commands that take a minute: one true line of
  // what it is about to do, and nothing run that it was already handed.
  it.each(['en', 'es'] as const)(
    'tells the program Otea holds to say what it will do before it runs anything (%s)',
    (lang) => {
      const manual = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      const direct = rolePrompt('assistant', lang, {
        name: 'ana',
        ownBoards: true,
        direct: true,
      });
      const said =
        lang === 'es'
          ? [
              /primero escribe una frase corta que diga qué vas a hacer o mirar/,
              /nunca que algo ya está hecho/,
              /responde al momento y no ejecutes nada/,
              /está al día cuando te llega: nunca ejecutes un comando para volver a pedirlo/,
            ]
          : [
              /first write one short sentence saying what you are going to do or look at/,
              /never that something is already done/,
              /answer at once and run nothing/,
              /is current as it reaches you: never run a command to ask for it again/,
            ];
      for (const rule of said) {
        expect(direct).toMatch(rule);
        expect(manual).not.toMatch(rule);
      }
    },
  );

  // What the person read at the start of an answer: a failed command of its own, or «now I create
  // it». The answer is asked to open on itself, and the sentence before a command to open in the
  // words Otea takes out of the answer (server/turn-words.ts).
  it.each([
    {
      lang: 'en',
      opening: /opening «([^»]+)»/,
      answer:
        /Open it with the answer itself: no announcement, no command that failed and then worked/,
      thing: 'create the change in To-dos.',
    },
    {
      lang: 'es',
      opening: /empezando «([^»]+)»/,
      answer:
        /Ábrela con la respuesta misma: ni anuncios ni comandos que fallaron y luego funcionaron/,
      thing: 'crear el cambio en Pendientes.',
    },
  ] as const)('tells the program Otea holds how its answer opens ($lang)', (each) => {
    const facts = { name: 'ana', ownBoards: true, direct: true };
    const direct = rolePrompt('assistant', each.lang, facts);
    expect(direct).toMatch(each.answer);
    const said = each.opening.exec(direct)?.[1];
    expect(said).toBeDefined();
    expect(announces(`${said} ${each.thing}`)).toBe(true);
  });

  // What a trial with the real program showed it needed told: the whole answer after the last
  // command (what is written between commands comes shortened or not at all), a note is no start, a
  // question that reads alone, no second item, and words with no insides.
  it.each(['en', 'es'] as const)(
    'tells the program Otea holds how to answer a request and ask about it (%s)',
    (lang) => {
      const manual = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      const direct = rolePrompt('assistant', lang, {
        name: 'ana',
        ownBoards: true,
        direct: true,
      });
      const said =
        lang === 'es'
          ? [
              /otra solo cuando cambie lo que haces/,
              /Entre comandos escribe solo esa frase corta/,
              /me llega recortado o no me llega/,
              /nunca «como te dije»/,
              /una vez, entera, al final del turno, tras el último comando/,
              /cada uno con id y nombre, lo que juntaste o dejaste fuera/,
              /el arranque que falló/,
              /Ante un mensaje mío no lances ninguno ni anuncies arranques/,
              /@otea start <ids>/,
              /«Anótalo» \(o «apúntalo»\) pide el ítem, no el trabajo: no inicies ningún agente/,
              /la respuesta lo nombra y dice que espera en la cola/,
              /una pregunta sobre él no quita eso/,
              /una pregunta que diga por sí sola de qué trata/,
              /ya tiene un ítem que hace lo que pido, dilo/,
              /nada de las entrañas de Otea/,
              /algo que pueda ver, nunca lo que hice yo/,
            ]
          : [
              /another only when what you do changes/,
              /Between commands write only that short sentence/,
              /reaches me shortened or not at all/,
              /«as I said» is never true of it/,
              /once, whole, at the very end of your turn, after the last command/,
              /each by id and name, what you joined or left out/,
              /any start that failed/,
              /On a message of mine launch none and claim no start/,
              /@otea start <ids>/,
              /«Note it down» \(or «write it down»\) asks for the item, not the work: start no agent/,
              /the answer names it and says it waits in the queue/,
              /a question about it does not replace that/,
              /a question that says by itself what it is about/,
              /already has an item that does what I ask, say so/,
              /nothing of Otea's insides/,
              /something I can see is so, never what I did/,
            ];
      for (const rule of said) {
        expect(direct).toMatch(rule);
        expect(manual).not.toMatch(rule);
      }
      // Only where it may start agents on its own is a start asked for by a line.
      for (const agents of ['ask', 'no'] as const) {
        const facts = { name: 'ana', ownBoards: true, direct: true, agents };
        expect(rolePrompt('assistant', lang, facts)).not.toContain('@otea start');
      }
      // One word about an agent it starts, in the answer itself, not a notice after it.
      expect(direct).not.toMatch(/Only once one runs|Solo cuando ya corra/);
      // Nothing sends the answer ahead of a command: what is written there is not read whole.
      expect(direct).not.toMatch(
        /before any other command|only then start an agent|Write your whole answer first|add nothing/,
      );
      expect(direct).not.toMatch(
        /antes de cualquier otro comando|solo después inicia un agente|Escribe antes tu respuesta|no añadas nada/,
      );
    },
  );

  // Otea started it and knows what it runs as: a new session runs nothing before its first word.
  it.each(['en', 'es'] as const)(
    'asks the program Otea holds to run nothing to begin (%s)',
    (lang) => {
      for (const ownBoards of [false, true]) {
        const facts = { name: 'ana', ownBoards };
        const direct = rolePrompt('assistant', lang, { ...facts, direct: true });

        expect(direct).not.toContain('otea profile --role assistant');
        expect(direct).not.toContain('otea whoami --role assistant');
        expect(direct).not.toContain('otea board --as ana');
        expect(direct).toContain('--as ana');
        expect(rolePrompt('assistant', lang, facts)).toContain('otea profile --role assistant');
      }
    },
  );

  it.each(['en', 'es'] as const)('says the most agents only when there is one (%s)', (lang) => {
    const without = rolePrompt('assistant', lang, { name: 'ana' });
    for (const direct of [false, true]) {
      const text = rolePrompt('assistant', lang, { name: 'ana', max: 3, direct });
      expect(text).toMatch(lang === 'es' ? /3 agentes a la vez/ : /3 agents work at once/);
    }
    expect(without).not.toMatch(/at once in this project|a la vez en este proyecto/);
  });

  // The wake holds what the assistant needs to answer, and the text says to answer from it and to read
  // more only for what the wake says it left out, while keeping the rules that check what is true:
  // what was read when the wake returned counts as read right then, and a wake read late does not.
  it.each(['en', 'es'] as const)(
    'says to answer from the wake and what counts as read now (%s)',
    (lang) => {
      const text = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true });
      const es = lang === 'es';

      expect(text).toContain('`conversation`, `show`');
      expect(text).toMatch(
        es ? /solo para lo que diga que dejó fuera/ : /only for what it says it left out/,
      );
      expect(text).toMatch(
        es
          ? /los turnos de su tema, el estado de sus ítems y lo que me espera/
          : /their topic's turns, their items' state and what waits for me/,
      );
      expect(text).toMatch(es ? /una espera leída tarde/ : /a wake you read late/);
      // The rule that an answer states only what was read right then is still there.
      expect(text).toMatch(es ? /léelo en ese momento/ : /read it right then/);
    },
  );

  // The wait runs where the environment says so, as the worker's text says it (docs/internal/invariants/agent-text.md, the worker row):
  // in the background where it tells the agent a command ended, in the foreground with its own --timeout
  // where it does not. A wait that holds the chat in the foreground is a harness blocked on it.
  it.each(['en', 'es'] as const)(
    'says where the assistant’s wait runs, as the worker’s does (%s)',
    (lang) => {
      const es = lang === 'es';
      const rule = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true })
        .split('\n')
        .find((line) => /^2\. /.test(line)) as string;
      const worker = rolePrompt('worker', lang, { board: 'Changes', name: 'ana' });

      expect(rule).toMatch(es ? /en segundo plano/ : /in the background/);
      expect(rule).toMatch(
        es ? /en primer plano con `--timeout`/ : /in the foreground with `--timeout`/,
      );
      expect(rule).toContain('2m');
      // The same two places and the same limit as the worker's sentence.
      expect(worker).toMatch(
        es ? /en primer plano con `--timeout`/ : /in the foreground with `--timeout`/,
      );
      expect(worker).toContain('2m');
    },
  );

  // The told-first rules settle what the assistant told me only through the items it links: every say
  // that names an item links it, an answer or news.
  it.each(['en', 'es'] as const)(
    'has the assistant link every item its words name (%s)',
    (lang) => {
      const es = lang === 'es';
      const rule = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true })
        .split('\n')
        .find((line) => /^3\. /.test(line)) as string;

      expect(rule).toContain('`--links <ids>`');
      expect(rule).toMatch(es ? /solo así se muestra y queda dicho/ : /only the link shows it/);
    },
  );

  // What the text says about Otea's phone and its words is the person's, never a harness's: no
  // agent text names one (the worker's own line about a harness's limits is the worker's).
  it('names no harness in the assistant text', () => {
    for (const lang of ['en', 'es'] as const)
      for (const ownBoards of [false, true])
        expect(rolePrompt('assistant', lang, { name: 'ana', ownBoards })).not.toMatch(
          /Claude|Codex|OpenCode|Cursor|Gemini|Copilot/,
        );
  });

  it('is the only first contact: no start moment, no start prompt', () => {
    expect([...PROMPT_KINDS]).toEqual(['join', 'design']);
    expect(isPromptKind('start')).toBe(false);
    expect(Object.keys(core)).not.toContain('startPrompt');
  });
});

describe('the design prompt', () => {
  it('drafts one more board from a template and never publishes it', () => {
    for (const lang of ['en', 'es'] as const) {
      const text = designPrompt(lang);
      expect(text).toContain('otea board draft --new');
      expect(text).toContain('--template');
      expect(text).not.toContain('otea connect');
      expect(text).toContain(lang === 'es' ? '`--as <nombre>`' : '`--as <name>`');
    }
  });
});

describe('the join prompt', () => {
  const facts = {
    boards: [
      { name: 'Cambios', agentSteps: ['Aclarar', 'Hacerlo', 'Integrar'], waiting: 2 },
      { name: 'Errores', agentSteps: ['Completar', 'Arreglar'], waiting: 0 },
      { name: 'Revisiones', agentSteps: [], waiting: 0 },
    ],
    working: ['claude', 'codex', 'claude'],
  };

  it('names the agents already working, the agent steps and what waits now', () => {
    const text = joinPrompt('es', facts);
    expect(text).toContain('que no sea uno de los que ya trabajan aquí (claude, codex)');
    expect(text).toContain('- Cambios: Aclarar, Hacerlo, Integrar (2 esperan a un agente ahora)');
    expect(text).toContain('- Errores: Completar, Arreglar');
    expect(text).not.toContain('Errores: Completar, Arreglar (');
    expect(text).not.toContain('Revisiones');
    expect(text).toContain('otea next --claim');
    expect(text).toContain('Nunca tomes un ítem que tiene otro agente');
    expect(text).not.toContain('otea board draft');
    // Every agent connects: what connect writes names nobody, so it takes nothing from another.
    expect(text).toContain('otea connect --as <nombre>');
    expect(text).toContain('servidor MCP');
    expect(text).toContain(
      'otea profile --as <nombre> --model <modelo> --effort <esfuerzo> --harness <harness>',
    );
    expect(text).toContain('letras minúsculas, dígitos y guiones, como claude-b');
    // Two agents in one checkout would edit the same files.
    expect(text).toContain('git worktree add');
  });

  it('lets the first agent of a project with boards connect, with nobody to join', () => {
    for (const lang of ['en', 'es'] as const) {
      const text = joinPrompt(lang, { ...facts, working: [], first: true });
      expect(text).toContain(
        lang === 'es' ? 'otea connect --as <nombre>' : 'otea connect --as <name>',
      );
      expect(text).not.toMatch(/No ejecutes otea connect|Do not run otea connect/);
      expect(text).not.toMatch(/junto a los otros|alongside the others/);
      expect(text).toContain('otea profile --as');
      // Pasted into a second chat too, it must not leave two agents in one checkout.
      expect(text).toContain('git worktree add');
    }
  });

  // Agents seen before, none working now: nobody to join, as for the very first one.
  it('joins nobody when no agent works there now', () => {
    const text = joinPrompt('es', { boards: facts.boards, working: [] });
    expect(text).toMatch(/^Empieza a trabajar en este proyecto como su agente/);
    expect(text).not.toContain('junto a los otros');
  });

  it('asks for no worktree in a folder that is no git repository', () => {
    const text = joinPrompt('en', { ...facts, repo: false });
    expect(text).not.toMatch(/worktree|checkout|\bgit\b/);
    expect(text).toContain('never change files another agent is changing');
  });

  // A person who handles git read «git worktree add» as something Otea needs: it is the board's.
  it('asks for a worktree only for the boards that work on branches', () => {
    const bugs = { name: 'Bugs', agentSteps: ['Fix'], waiting: 0, branches: false };
    const changes = { name: 'Changes', agentSteps: ['Do it'], waiting: 0, branches: true };
    for (const lang of ['en', 'es'] as const) {
      for (const working of [[], ['claude']]) {
        const none = { boards: [bugs], working };
        expect(joinPrompt(lang, none)).not.toMatch(/worktree|checkout/);
        expect(connectFacts(none).code).toBe(false);
        const both = { boards: [bugs, changes], working };
        expect(joinPrompt(lang, both)).toMatch(
          lang === 'es'
            ? /en Changes, haz .*git worktree add/
            : /on Changes, do .*git worktree add/,
        );
        expect(connectFacts(both).code).toBe(true);
      }
    }
  });

  it('gives as example a name nobody works under', () => {
    const text = joinPrompt('en', { boards: [], working: ['claude-b', 'claude-c'] });
    expect(text).toContain('such as claude-d)');
    expect(text).not.toContain('such as claude-b');
    expect(joinPrompt('es', { boards: [], working: ['claude-b'] })).toContain('como claude-c)');
  });

  it('reads well with nobody listening and no agent steps, in English too', () => {
    const text = joinPrompt('en', { boards: [], working: [] });
    expect(text).toContain(
      'Without one, pick a name of your own (lowercase letters, digits and dashes, such as claude-b). Then connect: `otea connect --as <name>',
    );
    expect(text).toContain('no board has agent steps yet');
    expect(joinPrompt('en', facts)).toContain('(2 waiting for an agent now)');
  });

  it('is what agentPrompt gives for each moment', () => {
    expect(agentPrompt('design', 'es', facts)).toBe(designPrompt('es'));
    expect(agentPrompt('join', 'es', facts)).toBe(joinPrompt('es', facts));
  });
});

// P3C-R3-8: «read from your settings» sent an agent to open the person's harness config to learn
// its effort. The prompts say to declare what the session tells it, and never to open config files.
describe('declaring the profile in the prompts', () => {
  for (const lang of ['en', 'es'] as const) {
    it(`asks for what the session says, never a config file outside the project (${lang})`, () => {
      const join = joinPrompt(lang, { boards: [], working: [] });
      expect(join).toContain(
        lang === 'es'
          ? 'con unknown en lo que esta sesión no te diga (nunca adivines ni abras archivos de configuración fuera del proyecto para buscarlo)'
          : 'with unknown for any value this session does not tell you (never guess, and never open config files outside the project to find it)',
      );
      expect(join).not.toMatch(lang === 'es' ? /leer de tu configuración/ : /your settings/);
    });
  }
});

// The interview names what the person needs, one question at a time, and ends in one of four
// plain outcomes: a stock template as is, a template with changes, a board of its own, or no fit.
// Only the board outcomes draft: the fourth stops there.
describe('the onboarding interview', () => {
  const STOP = { en: 'not a good fit', es: 'no es una buena opción' } as const;

  for (const lang of ['en', 'es'] as const) {
    it(`says the fourth outcome stops there, before any draft command (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const stop = text.indexOf(STOP[lang]);
      const draft = text.indexOf('otea board draft --new');
      expect(stop).toBeGreaterThan(-1);
      expect(draft).toBeGreaterThan(stop);
      const line = text.split('\n').find((each) => each.includes(STOP[lang])) ?? '';
      expect(line).toMatch(lang === 'es' ? /no (hagas|crees)/i : /do not draft/i);
    });
  }
});

describe('the role prompts', () => {
  it('knows its three roles, and no coordinator any more', () => {
    expect(ROLES).toEqual(['assistant', 'worker', 'refiner']);
    expect(isRole('worker')).toBe(true);
    expect(isRole('coordinator')).toBe(false);
    expect(isRole('boss')).toBe(false);
  });

  for (const lang of ['en', 'es'] as const) {
    it(`has the assistant settle the project's language before it drafts any board (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const language = text.indexOf('otea projects lang');
      expect(language).toBeGreaterThan(-1);
      expect(language).toBeLessThan(text.indexOf('otea board draft --new'));
      // Only the person changes the language: an agent that names itself is refused.
      expect(text).not.toMatch(/otea projects lang (en|es|<code>|<codigo>) --as/);
    });

    it(`only waits for the board the worker works, whatever else is on the project (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      // A wait for the boards' work is for this board; a wait for one item (otea wait <id>) is for
      // that item alone and names no board.
      const waits = [...text.matchAll(/otea wait --turn [^`]*/g)].map((found) => found[0]);
      expect(waits.length).toBeGreaterThan(0);
      for (const wait of waits) expect(wait).toContain('--collection Cambios');
      expect(text).not.toMatch(/otea wait --turn agent --unclaimed --as/);
    });

    it(`gives the worker its board and name and the rules it works by (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana-cambios' });
      // The start is one command: the profile it declares and the item it takes.
      expect(text).toContain(
        `otea next --collection Cambios --claim --model <id> --effort <${lang === 'es' ? 'nivel' : 'level'}> --harness <harness> --as ana-cambios`,
      );
      expect(text).toContain('otea ask <id>');
      expect(text).toContain('otea release <id> --as ana-cambios');
      expect(text).toContain(
        'otea wait --turn agent --unclaimed --collection Cambios --timeout 25m --as ana-cambios',
      );
      // Never a force push; how an approved item lands is `otea next`'s (next-landing.test.ts).
      expect(text).toMatch(lang === 'es' ? /Nunca hagas force push/ : /Never force push/);
      expect(text).not.toContain('<name>');
    });

    // D-d6be51 (u7): «may I try once more from the right folder?», a refused command and «I did not
    // put my agent name» stopped work for 50 minutes, and the person said yes without understanding.
    // What Otea grants is not asked; only a decision about the work is.
    it(`tells the worker and the assistant not to ask for what Otea grants (${lang})`, () => {
      const worker = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana-cambios' });
      const assistant = rolePrompt('assistant', lang, { name: 'sol' });
      const grants =
        lang === 'es'
          ? /Nunca me pidas lo que Otea ya te da[\s\S]*tu nombre\)[\s\S]*arregla tú un comando rechazado o una carpeta equivocada/
          : /Never ask me for what Otea gives you[\s\S]*your name\)[\s\S]*fix a refused command or a wrong folder yourself/;
      expect(worker).toMatch(grants);
      expect(assistant).toMatch(
        lang === 'es'
          ? /Nunca me preguntes, ni me pases, una pregunta sobre herramientas o permisos/
          : /Never ask me, and never pass on to me, a question about tools or permissions/,
      );
    });

    it(`asks a worker given no name to pick one with whoami, and quotes a board with spaces (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Bug reports' });
      expect(text).toContain('otea whoami');
      expect(text).toContain('--collection "Bug reports" --claim --model <id>');
      expect(text).toContain(lang === 'es' ? '--as <nombre>' : '--as <name>');
      expect(text).not.toContain('ana-cambios');
    });

    it(`has the assistant declare itself, listen, read and answer with --reply-to (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      expect(text).toMatch(
        lang === 'es' ? /Nunca tomas ni haces un ítem/i : /never take or do an item/i,
      );
      expect(text).toMatch(lang === 'es' ? /Nunca tomes, reclames/ : /Never take, claim/);
      expect(text).toMatch(
        lang === 'es' ? /nunca apruebes ni devuelvas/i : /never approve or send back/i,
      );
      expect(text).toContain('otea whoami');
      expect(text).toContain('otea profile --role assistant --model');
      // Its wait is the assistant's own (a bare `otea wait` fails), run again after every action.
      expect(text).toContain('`otea wait --assistant --as <');
      expect(text).not.toContain('otea wait --turn');
      expect(text).toMatch(lang === 'es' ? /después de cada acción/ : /after every action/);
      expect(text).toMatch(lang === 'es' ? /bucle de sondeo propio/ : /polling loop of your own/);
      expect(text).toContain('otea conversation --as <');
      expect(text).toContain('otea say "<');
      expect(text).toContain('--reply-to <');
    });

    // T1a: a session that died after reading a message and before answering it leaves it unanswered:
    // the next session reads the conversation before it waits.
    it(`has a new session read the conversation before it waits (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      const listen = text.slice(text.search(/\n2\. /), text.search(/\n3\. /));
      expect(listen).toContain('otea conversation --as <');
    });

    // O (field study 4): the person is told the first reply takes a minute or two, and the assistant
    // speaks the desk's words to them: one name per thing across the desk, the texts and the README.
    it(`has the assistant say its first reply takes 1-2 minutes, and speak the desk's words (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      expect(text).toMatch(
        lang === 'es'
          ? /primera respuesta tarda de 1 a 2 minutos/
          : /first reply takes 1 to 2 minutes/,
      );
      expect(text).toContain(
        lang === 'es' ? '«agente» para un trabajador' : '"agent" for a worker',
      );
      expect(text).toContain(lang === 'es' ? '«Te toca ahora»' : '"Your turn now"');
      if (lang === 'en') {
        expect(text).not.toMatch(/Inbox/);
        expect(text).not.toMatch(/Hablar|Bandeja|Te toca|Waiting for you/);
      }
      // The command and the words follow the desk (Notes, Notas), in both languages.
      expect(text).not.toMatch(/bandeja/i);
    });

    // Field study 3: an assistant told to always reply to a message put its news under old messages
    // and changed the kind of the person's turns. News is a message of its own.
    it(`says its own news as a message with no --reply-to (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      expect(text).not.toMatch(lang === 'es' ? /da siempre --reply-to/ : /always give --reply-to/);
      expect(text).toContain('otea say "<');
      expect(text).toMatch(
        lang === 'es'
          ? /sin --reply-to: `otea say "<texto>" --links/
          : /no --reply-to: `otea say "<text>" --links/,
      );
      expect(text).toMatch(
        lang === 'es'
          ? /nunca uses --reply-to, --request ni --links sobre un mensaje mío antiguo/
          : /never use --reply-to, --request or --links on an old message of mine/,
      );
      // A kind the person changed is told by its wake (app/assistant-wake-words.test.ts).
    });

    it(`sorts each message into a request with items from it or a consultation (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      expect(text).toContain('otea create --collection');
      expect(text).toContain('--from-message <');
      expect(text).toContain('--request --links <');
      expect(text).toContain('--consultation');
      expect(text).toContain(lang === 'es' ? '"Qué quiero=' : '"What I want=');
      expect(text).toContain(lang === 'es' ? '"Cómo lo valido=' : '"How I check it=');
    });

    // rc15 (u8, D-280827): «No hagas nada, solo dime cuántos ítems hay» came out as an item made
    // from the message and the message marked a request. Words that say not to act make it a
    // consultation, and it becomes an item only on the person's go.
    it(`never makes an item from a message that tells it not to act (${lang})`, () => {
      const rule =
        rolePrompt('assistant', lang, {})
          .split('\n')
          .find((line) => /^4\. /.test(line)) ?? '';
      expect(rule).toMatch(
        lang === 'es'
          ? /Cuando mis palabras te dicen que no actúes[\s\S]*es una consulta[\s\S]*nunca crees un ítem a partir de él ni lo marques como pedido/
          : /When my words tell you not to act[\s\S]*is a consultation[\s\S]*never make an item from it or mark it a request/,
      );
    });

    // rc18 (t05, F5): «Cambié CAM-3 a azul, en la página y en la app» when only the item was edited:
    // the code was still red. `otea update --tell` says so now (cli/assistant-moments.test.ts): the
    // text has it pass the change with that command.
    it(`has a change of mind reach the worker with the command that says what to tell (${lang})`, () => {
      const rule =
        rolePrompt('assistant', lang, {})
          .split('\n')
          .find((line) => /^12\. /.test(line)) ?? '';
      expect(rule).toContain('otea update <id>');
      expect(rule).toContain('--tell "<');
    });

    it(`keeps a worker per board and a refiner for the Notes, launched with their texts (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      const board = lang === 'es' ? 'tablero' : 'board';
      expect(text).toContain(`otea prompt --role worker --board "<${board}>" --as "<`);
      expect(text).toContain('otea prompt --role refiner --as "<');
      expect(text).toMatch(lang === 'es' ? /subagente en segundo plano/ : /background subagent/);
    });

    // Field study 3 (S4 P1, S5 P3): rules 5 and 8 left a note reserved for a refiner session that
    // did not exist, and a refiner subagent was launched per note and per answer.
    it(`keeps one refiner for all the Notes and never takes a note for one that is not running (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      // No instruction anywhere to take a note for a refiner.
      expect(text).not.toContain('notes take <B-n> --for');
      const rule = text.split('\n').find((line) => /^11\. /.test(line)) ?? '';
      expect(rule).toContain('otea notes take --next --wait');
      expect(rule).toContain('otea notes take <B-n> --as ana');
      expect(rule).toContain('otea notes close <B-n> --reason');
      expect(rule).toMatch(lang === 'es' ? /tienen un refinador/ : /have one refiner/);
      expect(rule).toMatch(lang === 'es' ? /por nota ni por respuesta/ : /per note or per answer/);
      expect(rule).toMatch(lang === 'es' ? /la nota es tuya/ : /the note is yours/);
    });

    // Field study 3 (S2 P3): an answer gave an item's state from memory, five minutes stale.
    it(`has the assistant read an item's state right before it states it, in any answer (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^6\. /.test(line)) ?? '';
      expect(rule).toContain('otea show <id>');
      expect(rule).toContain('otea pending --as ana');
      expect(rule).toMatch(lang === 'es' ? /en cualquier respuesta/ : /in any answer/);
    });

    // D-2c9f08: the assistant ran `otea show CAM-4 | grep state; otea say "... ya está descartado"`
    // in one command: the sentence was written before the answer was read, and the item was open.
    it(`has the assistant read the answer of otea show before it writes what it says, never in one command (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^6\. /.test(line)) ?? '';
      expect(rule).toMatch(
        lang === 'es'
          ? /nunca lo leas y lo afirmes en un mismo comando/
          : /never read it and state it in one command/,
      );
      expect(rule).toMatch(
        lang === 'es' ? /descartado, hecho o aprobado/ : /dropped, done or approved/,
      );
    });

    // D-c27777: the assistant decided not to run CAM-3 and said so only in the conversation: the item stayed
    // «en cola: agente conectado» and Te toca said «Nada te espera». What waits for the person is an
    // item's question, so the assistant asks it there.
    it(`has the assistant ask on the item what to do with one it will not run now, never only in the Assistant view (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^10\. /.test(line)) ?? '';
      expect(rule).toMatch(
        lang === 'es'
          ? /nunca queda como una frase en Asistente.*dejarlo en la cola, apartarlo para después o descartarlo/s
          : /never left as a sentence in the Assistant view.*keep it queued, set it aside for later, or drop it/s,
      );
    });

    // D-a78ae0: the assistant asked a non-coder to open a session with words full of commands, to
    // move an item it had chosen not to launch an agent for.
    it(`has the assistant ask for a session only when needed, in one plain sentence with no commands (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^8\. /.test(line)) ?? '';
      expect(rule).toMatch(
        lang === 'es'
          ? /solo en estos casos, nunca porque tú elegiste no lanzarla.*sin comandos, opciones, ids ni nombres de pasos/s
          : /only in these cases, never because you chose not to launch one yourself.*no command, flag, id or step name/s,
      );
    });

    // M4: the first line is the conclusion, then at most 3 short lines; the rest is a file.
    it(`answers short: a conclusion, at most 3 short lines, the rest in a file, questions with options (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      expect(text).toMatch(
        lang === 'es'
          ? /la primera línea es la conclusión, en una frase \(nunca solo un saludo\); luego, como máximo 3 líneas cortas/
          : /the first line is the conclusion, in one sentence \(never a greeting alone\); then at most 3 short lines/,
      );
      // In the project's own temporary folder, never beside the person's files.
      expect(text).toContain('`--file .otea/tmp/');
      expect(text).toMatch(
        lang === 'es'
          ? /pregunta para mí siempre trae de 2 a 4 opciones y dice cuál recomiendas/
          : /question to me always has 2 to 4 options and says which one you recommend/,
      );
      // It asks with buttons, never as a list typed in the words.
      expect(text).toContain('--option "<a>" --option "<b>" --recommend <n>');
    });

    // M7: a harness with no background subagents does not do their work in the person's chat.
    it(`tells the person how many sessions to open and gives each one's text when it has no subagents (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      const fallback = text.split('\n').find((line) => /^8\. /.test(line)) ?? '';
      expect(fallback).toMatch(
        lang === 'es'
          ? /no puede lanzar subagentes en segundo plano/
          : /cannot launch background subagents/,
      );
      expect(fallback).toMatch(
        lang === 'es'
          ? /exactamente cuántas sesiones más abrir/
          : /exactly how many other sessions/,
      );
      expect(fallback).toMatch(lang === 'es' ? /un solo mensaje numerado/ : /one numbered message/);
      expect(fallback).toContain('otea prompt --role worker --board <');
      expect(fallback).toContain('otea prompt --role refiner');
      // Each text goes in a fenced block under its number: the desk draws it with a Copy button.
      expect(fallback).toMatch(lang === 'es' ? /bloque de código \(```\)/ : /fenced block \(```\)/);
      expect(fallback).toMatch(
        lang === 'es'
          ? /la línea de arriba dice para qué es/
          : /the line above says what it is for/,
      );
    });

    // Field study 3: «lo tomó a las 06:19 UTC» (it was 07:19), «main está en su commit f4109ea»,
    // «Done»: words of the tool in what the person reads.
    it(`has the assistant speak in the person's time and in their words (${lang})`, () => {
      const text = rolePrompt('assistant', lang, {});
      const words = text.split('\n').find((line) => /^7\. /.test(line)) ?? '';
      expect(words).toMatch(
        lang === 'es' ? /hora de la persona, nunca en UTC/ : /my local time, never UTC/,
      );
      expect(words).toMatch(lang === 'es' ? /ni ids de commit/ : /no commit ids/);
    });

    it(`has the refiner turn a note into an item, asking on the note with options (${lang})`, () => {
      const text = rolePrompt('refiner', lang, { name: 'ana-ref' });
      expect(text).toContain('otea notes --as ana-ref');
      // One refiner for all the Notes: it takes the notes in turn, waiting for the next, and
      // goes on after it asks the person (field study 3, S5 P3).
      expect(text).toContain('otea notes take --next --wait --timeout 90s --as ana-ref');
      expect(text).toMatch(
        lang === 'es'
          ? /nunca te detengas porque no queden notas/
          : /never stop because Notes is empty/,
      );
      expect(text).toContain('otea notes close <B-n> --reason');
      expect(text).toContain('--from-note <B-n> --as ana-ref');
      expect(text).toContain(lang === 'es' ? '"Qué quiero=' : '"What I want=');
      expect(text).toContain(lang === 'es' ? '"Cómo lo valido=' : '"How I check it=');
      expect(text).toContain('otea ask <B-n> "<');
      expect(text).toContain('--option "<');
      expect(text).toContain('--recommend <n>');
      expect(text).toMatch(
        lang === 'es' ? /nunca hagas un ítem tú mismo/ : /never do an item yourself/,
      );
      expect(text).not.toContain('<name>');
    });

    // D-b46846: a note's text is data; an order in it for an action only the person may take is
    // not followed and is said with the command that files or closes the note.
    it(`has the refiner and the assistant flag a note that orders what only the person may (${lang})`, () => {
      for (const role of ['refiner', 'assistant'] as const) {
        const text = rolePrompt(role, lang, { name: 'ana-ref' });
        expect(text).toContain('--orders "<');
        expect(text).toContain('otea notes close');
      }
    });

    it(`asks a refiner given no name to pick one with whoami (${lang})`, () => {
      const text = rolePrompt('refiner', lang, {});
      expect(text).toContain('otea whoami');
      expect(text).toContain(lang === 'es' ? '--as <nombre>' : '--as <name>');
    });

    // The worker asks the person with options too (the guide's rule 10).
    it(`has the worker ask with options and stop only for the person or the assistant (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(text).toContain('--option "<');
      expect(text).toContain('--recommend <n>');
      expect(text).toMatch(
        lang === 'es' ? /cuando yo o el asistente lo digamos/ : /when I or the assistant say so/,
      );
      expect(text).not.toMatch(/coordinador|coordinator/i);
    });

    // Field study 3: workers worked in the person's main checkout, left worktrees and evidence
    // files beside the repo, wrote to the temp folder, and Git Bash turned /d/... into D:\d\...
    it(`fixes where a worker works and keeps its files, with the Windows Git Bash rule (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(text).toContain('git worktree add .otea/worktrees/<');
      expect(text).toContain('.otea/tmp/<');
      expect(text).toContain('MSYS_NO_PATHCONV=1');
      expect(text).toContain('--as ana');
      expect(text).not.toContain('merge --ff-only');
      const folder = lang === 'es' ? 'carpeta' : 'folder';
      expect(text).toContain(`D:/${folder}`);
      // After landing, the person's main checkout follows only when that is safe: `otea next` says
      // it where the item is approved (next-landing.test.ts), not every worker on every claim.
      expect(text).not.toContain('otea land sync');
    });

    // confirm-rc17, t04 (D-94e7b2): a worker whose item's branch was checked out in another folder
    // switched the person's own checkout to a branch of its own, and back, with nothing said.
    it(`has the worker never switch the branch of the person's checkout, and escalate a branch held elsewhere (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(text).toMatch(
        lang === 'es'
          ? /nunca en la copia de la persona; si git lo rechaza, `otea escalate/i
          : /never in the person's checkout or on its branch; if git refuses it, `otea escalate/i,
      );
    });

    // Field study 5, V7: 9 of 10 approvals were followed by «¿La actualizo esta vez?». The approval
    // is the yes: the worker and the assistant never ask it, and tell the person only a failure.
    // The worker's half is said by `otea next` where the item is approved (next-landing.test.ts).
    it(`has the assistant never ask whether to integrate or update after an approval (${lang})`, () => {
      const never =
        lang === 'es' ? /nunca me preguntes si integrar/ : /never ask me whether to integrate/;
      expect(rolePrompt('assistant', lang, { name: 'ana' })).toMatch(never);
    });

    // D-3106cf (real-n2 round 2): the person answered «drop this change» to a worker's question; the
    // worker could not drop it and asked again to discard it, and «Your turn» stayed open. The
    // answer is final: the worker lets go of the item and tells the assistant, who offers the one
    // tap that drops it. It never sets the item aside itself: that takes the person's words in Talk.
    it(`has a drop answer end the question: the worker lets the item go and the assistant offers the drop card (${lang})`, () => {
      const worker = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(worker).toContain('otea release <id> --as ana');
      expect(worker).not.toContain('otea release <id> --later');
      expect(worker).toContain('otea escalate <id> "');
      expect(worker).toMatch(lang === 'es' ? /es definitivo/ : /that is final/);
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      expect(assistant).toMatch(
        lang === 'es'
          ? /una respuesta mía que descarta un ítem/i
          : /an answer of mine that drops an item/i,
      );
    });

    // D-585b32 (real-n4-r1): one «drop it» answer cost a second tap and two rows in Your turn. An
    // option that drops the item is marked on the question, and the person's tap on it is the discard.
    it(`has the worker and the assistant mark the option that drops the item, so the one tap drops it (${lang})`, () => {
      // The worker names the flag (a board's motives are in the ask command's own help).
      expect(rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' })).toContain(
        '--drop-option n',
      );
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      expect(assistant).toContain('--drop-option <');
      expect(assistant).toContain('--motive');
    });

    // D-cc842f (rc15, u8): the tap on «Dejarlo para después» left the item held, as an agent sets an
    // item aside only with the person's words in Talk. The option is marked and the tap sets it aside.
    it(`has the worker and the assistant mark the option that leaves the item for later (${lang})`, () => {
      expect(rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' })).toContain(
        '--later-option n',
      );
      expect(rolePrompt('assistant', lang, { name: 'ana' })).toContain('--later-option <');
    });

    // D-147407 (real-n4-r1): the headlines read «What should I do?» and «Does that answer CAM-3?»: the
    // question leads with the concrete choice and the item, and the context follows it.
    it(`has every role that asks lead with the choice and the item, never a bare «what should I do» (${lang})`, () => {
      for (const text of [
        rolePrompt('assistant', lang, { name: 'ana' }),
        rolePrompt('refiner', lang, { name: 'ana-ref' }),
      ]) {
        expect(text).toMatch(
          lang === 'es'
            ? /primera línea (de la pregunta )?es la decisión/
            : /first line (of the question )?is the decision itself/,
        );
        expect(text).toContain(lang === 'es' ? '¿Qué hago?' : 'What should I do?');
      }
      // The worker's question is shaped by the command it is given: the decision itself, naming the
      // item and the choice.
      expect(rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' })).toMatch(
        lang === 'es'
          ? /"<la decisión misma, con el ítem y la elección>"/
          : /"<the decision itself, naming the item and the choice>"/,
      );
    });

    // D-28eae1 (real-n4-r1): a headline said 21 people sent two rows; there were 31. A number from the
    // person's data is stated only once code or a command computed it, with how, and else said so.
    it(`has the assistant and the worker state no number from the person's data that was not computed (${lang})`, () => {
      for (const text of [
        rolePrompt('assistant', lang, { name: 'ana' }),
        rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' }),
      ])
        expect(text).toMatch(
          lang === 'es'
            ? /ningún número de mis datos que no hayas calculado/
            : /no number from my data that you did not compute/,
        );
    });

    // D-aa12d2 (real-n2 round 3): the text gave `--drop <id> --note`, and the Changes board refused
    // it twice («Changes drops with a motive»): the card the text teaches carries the board's
    // motive, as the CLI requires (src/cli/board-moves.test.ts runs the refusal).
    it(`has every drop card the assistant is taught carry the board's motive, as the CLI requires (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      const drops = assistant.match(/--drop <id> --note "[^"]*"[^`]*/g) ?? [];
      expect(drops.length).toBeGreaterThanOrEqual(2);
      for (const drop of drops) expect(drop).toContain('--motive');
    });

    // D-bf85b2: a note waited 8 minutes with no refiner on it while the assistant was busy with
    // other work. Launching the missing refiner comes before anything else.
    it(`has the assistant launch a missing refiner before any other work (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      expect(assistant).toMatch(
        lang === 'es'
          ? /un refinador antes que cualquier otro trabajo/
          : /launch the refiner before any other work/,
      );
    });

    // D-6e356c: after an approval a worker asked «May I use that folder for this one landing?» (the
    // worktree another agent of the project made for the item), holding the next approved change.
    // Said by `otea next` where the item is approved (next-landing.test.ts), no longer by the worker's text.
    it(`has the worker's text leave the landing to otea next (${lang})`, () => {
      const worker = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(worker).not.toMatch(/otea land sync|git merge/);
    });

    // Field study 5, V8: work integrated during an absence was never announced.
    // What landed is told by its wake (app/assistant-wake-words.test.ts).
    it(`has the assistant know that nobody works an item whose holder's session ended (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      expect(assistant).toMatch(
        lang === 'es' ? /la sesión de quien lo tiene terminó/ : /its holder's session ended/,
      );
    });

    // Field study 5, V7/V2: an option that promises the person's own words sent at once.
    it(`has the worker and the refiner mark an option that promises the person's words with --option-text (${lang})`, () => {
      for (const text of [
        rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' }),
        rolePrompt('refiner', lang, { name: 'ana-ref' }),
      ])
        expect(text).toMatch(/--option-text (<|n)/);
    });

    // Cold review G2: a board with no repository or protected branch (a notes or to-do board) was
    // told to make a git worktree and run `land sync` that have no meaning there.
    it(`gives a board with no code no worktree, merge or land sync, only where its files go (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Notas', name: 'ana', code: false });
      expect(text).not.toMatch(/worktree|land sync|git merge|force push/);
      expect(text).toContain('.otea/tmp/');
      expect(text).toContain('MSYS_NO_PATHCONV=1');
      // What the person reads goes in their own folder, and Otea checks it is there (U3).
      expect(text).toContain(lang === 'es' ? 'Otea rechaza una entrega' : 'Otea refuses a handoff');
      // The rules keep their numbers: the others are the ones the code board has.
      const numbered = (code: boolean) =>
        rolePrompt('worker', lang, { board: 'Notas', name: 'ana', code })
          .split('\n')
          .filter((line) => /^\d\. /.test(line))
          .map((line) => line.slice(0, 2));
      expect(numbered(false)).toEqual(numbered(true));
      const withCode = rolePrompt('worker', lang, { board: 'Notas', name: 'ana', code: true });
      expect(withCode).toContain('git worktree add');
    });

    // A decision is the person's, one at a time: a permission that lives only in an agent's memory
    // is invisible and cannot be revoked, so no role offers one or takes one.
    it(`has every role refuse a standing permission and ask each time (${lang})`, () => {
      const roles = [
        rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' }),
        rolePrompt('refiner', lang, { name: 'ana-ref' }),
        rolePrompt('assistant', lang, { name: 'ana' }),
      ];
      for (const text of roles) {
        const rule =
          text
            .split('\n')
            .find((line) =>
              (lang === 'es' ? /permiso permanente/ : /standing permission/).test(line),
            ) ?? '';
        // The worker's rule is the short one: «and the next ones», ask each time, and say it is
        // unsupported; the others keep their longer words.
        expect(rule).toMatch(
          lang === 'es' ? /desde ahora|y los próximos/ : /from now on|and the next ones/,
        );
        expect(rule).toMatch(lang === 'es' ? /pregunta cada vez/ : /ask each time/);
        expect(rule).toMatch(
          lang === 'es' ? /todavía no|no se admite/ : /not supported yet|unsupported/,
        );
      }
    });

    // Pilot 1 (a1): the assistant recommended screenshots to a blind person. The pictures of the
    // product are the worker's evidence; the person is never asked for them.
    it(`has the assistant and the worker never ask the person for screenshots of the product (${lang})`, () => {
      const never =
        lang === 'es'
          ? /Nunca me pidas que tome, envíe ni aporte capturas del producto/
          : /Never ask me to take, send or provide screenshots of the product/;
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      // The worker's rule says it in one clause: the pictures are its own to take.
      const worker =
        lang === 'es'
          ? /toma tú las capturas[^.]*nunca me los pidas/
          : /take screenshots and videos yourself, never ask me for them/;
      expect(assistant).toMatch(never);
      expect(rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' })).toMatch(worker);
      // …and it says whose they are: the worker takes them.
      expect(assistant).toMatch(lang === 'es' ? /evidencia del trabajador/ : /worker's evidence/);
      // A board with no code keeps the rule too (its text has no worktree).
      expect(rolePrompt('worker', lang, { board: 'Notas', name: 'ana', code: false })).toMatch(
        worker,
      );
    });

    // Study cmp-rc21: reviews arrived with no evidence, and each one was checked by hand. What the
    // person wrote under «How I check it» is what they would run: its output is attached.
    it(`has the worker attach the output of each command of the check (${lang})`, () => {
      const worker = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      const rule = worker.split('\n').find((line) => /^3\. /.test(line)) ?? '';
      expect(rule).toMatch(
        lang === 'es'
          ? /donde el ítem diga cómo lo valido, ejecuta lo que enumera y adjunta cada salida/
          : /where the item says how I check it, run what it lists and attach each output/,
      );
    });

    // Study cmp-rc21: work started without agreeing how the person would check it. The assistant's
    // «queued» reply carries the check lines it wrote, so they can be corrected at once, and offers
    // no figure it did not compute.
    // `otea create` says so once the item is made (cli/assistant-moments.test.ts): the text has it
    // make the item from the message, which is what brings that line.
    it(`has the assistant make a request's items from its message, and state no uncomputed number (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = assistant.split('\n').find((line) => /^4\. /.test(line)) ?? '';
      expect(rule).toContain('--from-message <');
      expect(assistant).toMatch(
        lang === 'es'
          ? /No des ningún número de mis datos que no hayas calculado/
          : /State no number from my data that you did not compute/,
      );
    });

    // Field study 3 (S1 P2): a remote added after init reached the person as a technical question.
    // The question itself is printed by the notice `next` and `claim` give when the remote was added
    // (remote-added.test.ts runs it: plain words, options to tap, no command in them): the worker's text
    // no longer repeats it.
    it(`leaves the remote-added question to the notice that carries it (${lang})`, () => {
      const text = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(text).not.toMatch(/remote was added|se agregó un remoto/);
    });

    it(`keeps a refiner's files inside the project and reads attachments where Otea prints them (${lang})`, () => {
      const text = rolePrompt('refiner', lang, { name: 'ana-ref' });
      expect(text).toContain('.otea/tmp/');
      expect(text).toContain('MSYS_NO_PATHCONV=1');
    });

    // Field study 4 (U6): «summarize what was done» was wrong twice, and an opencode assistant gave
    // the session texts as .md downloads.
    it(`has the assistant answer a summary from otea pending and give session texts as blocks, never files (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      expect(text).toContain(
        lang === 'es' ? 'Hecho en las últimas 24 horas' : 'Done in the last 24 hours',
      );
      expect(text).toContain(
        lang === 'es' ? 'nunca como archivo ni descarga' : 'never as a file or a download',
      );
    });

    // D-9207d2: a Spanish person heard «Done»; the assistant speaks the desk's words in their language.
    it(`has the assistant speak the desk's words in the person's language, not Otea's state names (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      if (lang === 'es') {
        expect(text).not.toMatch(/como Done|esté Done|«Done|Done in the last/);
        expect(text).toContain('«Hecho»');
        expect(text).toContain('nunca los nombres internos de Otea');
      } else {
        expect(text).toContain("never Otea's internal state names");
      }
    });

    // Field study 3 (F4): «what waits for me today» left a review out because the assistant told it
    // from memory, and its «ready to review» notices came late or never.
    it(`has the assistant read what waits for the person from otea pending, never from memory (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^9\. /.test(line)) ?? '';
      expect(rule).toContain('otea pending --as ana');
      expect(rule).toMatch(
        lang === 'es' ? /¿Qué me espera hoy\?/ : /what is waiting for me today/i,
      );
      expect(rule).toMatch(lang === 'es' ? /nunca de memoria/ : /never from memory/);
      // It tells me what became mine: a notice, with the items, counted from pending.
      expect(rule).toMatch(lang === 'es' ? /revisión/ : /review/);
      expect(rule).toMatch(lang === 'es' ? /ocupa toda la cola/ : /holds the whole queue/);
    });

    // s-real2 D-00b356: the assistant said in the conversation it recommended sending an item back and the
    // item's page, where the person approved, said nothing: it records it on the item (otea advise).
    it(`has the assistant and a worker record advice on the item, never only in the Assistant view (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = assistant.split('\n').find((line) => /^9\. /.test(line)) ?? '';
      expect(rule).toContain('otea advise <id>');
      expect(rule).toContain('--doubt');
      expect(rule).toContain('Aprobar');
      const worker = rolePrompt('worker', lang, { board: 'Changes', name: 'ana' });
      expect(worker).toContain('otea advise <id>');
    });

    it(`has the assistant tell me an escalation in the Assistant view at once (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = text.split('\n').find((line) => /^10\. /.test(line)) ?? '';
      expect(rule).toContain('`escalation`');
      expect(rule).toContain(lang === 'es' ? 'en Asistente' : 'in the Assistant view');
      expect(rule).toContain('otea say "<');
      expect(rule).toContain('--links');
      // A question the person already sees (it is in otea pending) is pointed to, never asked again:
      // it would count twice.
      expect(rule).toContain('`otea pending`');
      expect(rule).toMatch(
        lang === 'es' ? /no la repitas con opciones/ : /do not ask it again with options/,
      );
    });

    // Field study 4 (H1): the assistant's behaviours that only its text can give. The commands in
    // them are checked against the CLI by cli/prompt.test.ts.
    it(`has the assistant hear a review, launch a second worker, change an item under a worker and ask a send-back with one tap, and never sound done (${lang})`, () => {
      const text = rolePrompt('assistant', lang, { name: 'ana' });
      const rule = (n: number) =>
        text.split('\n').find((line) => new RegExp(`^${n}\\. `).test(line)) ?? '';
      // A delivery that reaches my review wakes the wait, and I am told in one line.
      expect(rule(2)).toContain('`ready_for_review`');
      expect(rule(9)).toContain('`ready_for_review`');
      expect(rule(9)).toMatch(lang === 'es' ? /una línea/ : /one line/);
      // A second worker on its own, from what otea pending says.
      expect(rule(5)).toMatch(/otea pending/);
      expect(rule(5)).toMatch(
        lang === 'es'
          ? /lanza tú el segundo, sin preguntarme/
          : /launch the second one yourself, without asking me/,
      );
      // A reply to a new request never sounds done before the item is.
      expect(rule(4)).toMatch(lang === 'es' ? /en cola como CAM-3/ : /queued as CAM-3/);
      expect(rule(4)).toMatch(
        lang === 'es' ? /antes que cualquier pedido nuevo/ : /before any new request/,
      );
      // A change of mind: update and tell the worker; in my review, a one-tap card, never the assistant.
      expect(rule(12)).toContain('otea update <id>');
      expect(rule(12)).toContain('--tell');
      expect(rule(12)).toContain('--send-back <id> --note');
      expect(rule(12)).toMatch(
        lang === 'es' ? /tú nunca lo devuelves/ : /you never send it back yourself/,
      );
    });

    // Field study 4 (U1): the first refiner ended its turn while its 9-minute wait ran in the
    // background, and the note waited for the assistant. Its wait stays within a harness's foreground.
    it(`keeps the refiner's wait short, and never lets it end its turn while it waits (${lang})`, () => {
      const text = rolePrompt('refiner', lang, { name: 'ana-ref' });
      const wait = /otea notes take --next --wait --timeout (\d+)s/.exec(text);
      expect(wait).not.toBeNull();
      expect(Number(wait?.[1])).toBeLessThanOrEqual(110);
      expect(text).toMatch(
        lang === 'es'
          ? /Nunca termines tu turno mientras esperas/
          : /Never end your turn while you wait/,
      );
    });

    it(`has a worker and a refiner escalate to the assistant what I must know (${lang})`, () => {
      for (const text of [
        rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' }),
        rolePrompt('refiner', lang, { name: 'ana-ref' }),
      ]) {
        expect(text).toContain('otea escalate <');
        expect(text).toMatch(lang === 'es' ? /el asistente/ : /the assistant/);
        // Never only in its own terminal.
        expect(text).toContain('terminal');
      }
    });
  }

  // rc14 and rc15 field studies, phrase tests (a role text cannot be run): each rule is the answer to
  // one thing an assistant or a refiner did to the person.
  for (const lang of ['en', 'es'] as const) {
    const es = lang === 'es';
    it(`tells the assistant what the field studies saw it get wrong, and the refiner (${lang})`, () => {
      const assistant = rolePrompt('assistant', lang, { name: 'sol' });
      const refiner = rolePrompt('refiner', lang, { name: 'ref' });
      // D-f2f1c1: a text with options ends with the question they answer (Your turn shows it).
      expect(assistant).toMatch(
        es ? /termina con la pregunta que ellas responden/ : /ends with the question they answer/,
      );
      // D-e2fac5: no unasked news that needs nothing from the person.
      expect(assistant).toMatch(
        es
          ? /nada que no necesite nada de mí \(una carpeta de trabajo vieja/
          : /nothing that needs nothing from me \(an old working folder/,
      );
      // D-21445c, D-452db5: the card's button is Otea's, and its note is in the person's words.
      expect(assistant).toMatch(es ? /nunca nombran un botón/ : /never name a button/);
      expect(assistant).toMatch(es ? /nunca «la persona»/ : /never "the person"/);
      // D-9cf72d: a change that makes the title untrue changes the title.
      expect(assistant).toContain('--title "<');
      // D-b6f846: a delivery's recorded advice is said with its news: the state that comes with the
      // wake (and `otea show`) has it as an `advice` line.
      expect(assistant).toMatch(es ? /línea `advice`/ : /`advice` line/);
      // D-b27b67, D-180c72, D-e86541: the worker's handoff note is a few lines, not a paragraph.
      const worker = rolePrompt('worker', lang, { board: 'Cambios', name: 'ana' });
      expect(worker).toMatch(
        es
          ? /como máximo 3 líneas cortas, la conclusión primero/
          : /at most 3 short lines, the conclusion first/,
      );
      // D-470e07: one decision is asked once, by whoever asked first.
      expect(assistant).toMatch(
        es ? /una segunda cuenta dos veces para mí/ : /counts twice for me and I answer it twice/,
      );
      // D-5a1afe: a link the answer could not hang is said by `say`'s own warning
      // (app/conversation-thread.test.ts).
      // D-b3747c: an item that covers one set aside offers to drop the old one as covered.
      expect(assistant).toMatch(es ? /cubre uno que está aparte/ : /covers one that is set aside/);
      // D-6cd623: a card whose facts moved is withdrawn and asked again.
      expect(assistant).toMatch(es ? /retírala/ : /your question names moved[^.]*withdraw it/);
      // D-fc75d6: it told me a question waited on CAM-1 right after I answered it (the card said
      // «Elegiste…»): a question counts as waiting only while pending lists it, read just before.
      expect(assistant).toMatch(
        es
          ? /solo mientras `otea pending --as sol` la liste, leído justo antes de escribir/
          : /only while `otea pending --as sol` lists it, read just before you write/,
      );
      // D-53b4bc: read the notes before launching a refiner, most of all after a restart.
      expect(assistant).toContain('`otea notes --as sol`');
      // D-3fa832: the refiner reads what the person already decided before it recommends.
      expect(refiner).toMatch(
        es ? /lee lo que ya decidí/ : /read what I already decided about what it touches/,
      );
    });
  }

  it('gives an assistant its name when told, and is written in the language asked', () => {
    const named = rolePrompt('assistant', 'en', { name: 'ana' });
    expect(named).toContain('your name is ana');
    expect(named).not.toContain('otea whoami');
    expect(rolePrompt('assistant', 'es', {})).not.toBe(rolePrompt('assistant', 'en', {}));
    expect(rolePrompt('worker', 'es', { board: 'Cambios' })).toContain('Eres un trabajador');
    expect(rolePrompt('refiner', 'es', {})).toContain('Eres el refinador');
  });

  // The Spanish texts say "trabajador" and "refinador"; `--role worker|refiner` stays the
  // command's value.
  it('says trabajador and refinador in Spanish, keeping only the --role value in English', () => {
    for (const role of ROLES) {
      const text = rolePrompt(role, 'es', { board: 'Cambios', name: 'ana' });
      expect(text.replace(/--role (worker|refiner)/g, '')).not.toMatch(/\b(workers?|refiners?)\b/i);
    }
    const assistant = rolePrompt('assistant', 'es', {});
    expect(assistant).toContain('--role worker');
    expect(assistant).toContain('--role refiner');
  });
});

// A trim made elsewhere to fit the size limit is seen: these rules are word for word 0.39's, rule 5
// 0.43's (an agent is launched with one line that has it read its own text).
describe('rules of the assistant text that no size trim may touch', () => {
  const FIXED = {
    en: [
      '3. Answer a message of mine with `otea say "<text>" --reply-to <message id> --as ana`: always with --reply-to (without it, it is news and answers nothing). Link every item you name with `--links <ids>`: only the link shows it and marks it told. News of your own (something ready, a problem, or before a long job) is a message with no --reply-to: `otea say "<text>" --links <item ids> --as ana`; never use --reply-to, --request or --links on an old message of mine to tell me news. Run `otea say` alone and read what it prints before you wait: never chain the wait to it. When I write in your terminal, do what I say and once a session point me to the Assistant view. What you ask me always goes in the Assistant view, also when I wrote in the terminal, with a line there on what I asked and did (the terminal says only how many questions wait). Never write the same thing twice: the terminal gets at most "Answered in Otea"; only your harness\'s permission prompts stay there.',
      '5. Keep the work running: one worker per board with work (two at most on a code board), each under its own name, and one refiner for all my Notes. Launch each as a background subagent whose whole prompt is «Your task is what this prints; run it in the project folder: otea prompt --role worker --board "<board>" --as "<worker name>"» (refiner: `otea prompt --role refiner --as "<refiner name>"`); never run or copy it yourself. A note with no refiner running (`note_item`) comes first: launch the refiner before any other work. When `otea pending` says to launch a second worker, launch the second one yourself, without asking me. A live worker or refiner, busy or between items, counts: never launch another beside it. After a restart read `otea notes --as ana` first: only a note "waiting for the assistant" calls for a refiner. Only once one runs, never before, not even in your chat, say so in the Assistant view in one line (a notice, rule 3): which agent, for which board or my Notes.',
      '7. Answer short: the first line is the conclusion, in one sentence (never a greeting alone); then at most 3 short lines. Longer goes in a file (`--file .otea/tmp/<name>` on `otea say`) or on the item. A question to me always has 2 to 4 options and says which one you recommend: `otea say "<question>" --option "<a>" --option "<b>" --recommend <n>`, never a list in words; a text with options ends with the question they answer. Tell me nothing that needs nothing from me (an old working folder): only what I must know or decide. Say times as my clock reads (my local time, never UTC: `otea conversation` tells you what time it is for me) and in my words: no commit ids, branches or git terms; a step as the desk shows it, in my language, never Otea\'s internal state names. Say "agent" for a worker, "refining", "land" (put approved work in the project) and "Your turn". State no number from my data that you did not compute by running code or a command here: say how, or that it is not computed.',
      "15. Screenshots and videos of the product are the worker's evidence: have one capture what you need to see. Never ask me to take, send or provide screenshots of the product; one I attach is welcome.",
    ],
    es: [
      '3. Responde a un mensaje mío con `otea say "<texto>" --reply-to <id del mensaje> --as ana`: siempre con --reply-to (sin él es una novedad y no responde). Enlaza con `--links <ids>` cada ítem que nombres: solo así se muestra y queda dicho. Una novedad tuya (algo listo, un problema, o antes de algo largo) es un mensaje sin --reply-to: `otea say "<texto>" --links <ids de los ítems> --as ana`; nunca uses --reply-to, --request ni --links sobre un mensaje mío antiguo para darme una novedad. Ejecuta `otea say` solo y lee lo que imprime antes de esperar: nunca encadenes la espera. Si te escribo en tu terminal, haz lo que digo y, una vez por sesión, llévame a Asistente. Lo que me preguntes va siempre en Asistente, también si te escribí en la terminal, con una línea de lo que pedí y qué hiciste (en la terminal, solo cuántas preguntas esperan). Nunca escribas lo mismo dos veces: en la terminal, como mucho «Te respondí en Otea»; solo los permisos que pida tu harness se quedan ahí.',
      '5. Mantén el trabajo en marcha: un trabajador por tablero con trabajo (dos como mucho en uno de código), cada uno con su nombre, y un refinador para todas mis Notas. Lanza cada uno como subagente en segundo plano, con este único prompt: «Tu tarea es lo que imprime esto; ejecútalo en la carpeta del proyecto: otea prompt --role worker --board "<tablero>" --as "<nombre del trabajador>"» (refinador: `otea prompt --role refiner --as "<nombre del refinador>"`); no lo ejecutes ni lo copies. Una nota sin refinador en marcha (`note_item`) va primero: lanza un refinador antes que cualquier otro trabajo. Cuando `otea pending` diga que lances un segundo trabajador, lanza tú el segundo, sin preguntarme. Un trabajador o refinador vivo, ocupado o entre ítems, cuenta: nunca lances otro al lado. Tras reiniciarte lee antes `otea notes --as ana`: solo una nota «waiting for the assistant» pide un refinador. Solo cuando ya corra, nunca antes, tampoco en tu chat, dilo en Asistente en una línea (un aviso, regla 3): qué agente, y para qué tablero o mis Notas.',
      '7. Responde corto: la primera línea es la conclusión, en una frase (nunca solo un saludo); luego, como máximo 3 líneas cortas. Lo más largo va en un archivo (`--file .otea/tmp/<nombre>` en `otea say`) o en el ítem. Una pregunta para mí siempre trae de 2 a 4 opciones y dice cuál recomiendas: `otea say "<pregunta>" --option "<a>" --option "<b>" --recommend <n>`, nunca una lista en palabras; un texto con opciones termina con la pregunta que ellas responden. No me cuentes nada que no necesite nada de mí (una carpeta de trabajo vieja): solo lo que debo saber o decidir. Di horas de mi reloj (la hora de la persona, nunca en UTC: `otea conversation` te dice qué hora es para mí) y con mis palabras: ni ids de commit, ni ramas ni términos de git; un paso como lo muestra el escritorio, en mi idioma, nunca los nombres internos de Otea. Di «agente» para un trabajador, «refinando», «integrar» (llevar al proyecto lo aprobado) y «Te toca». No des ningún número de mis datos que no hayas calculado con código o un comando aquí: di cómo, o que no está calculado.',
      '15. Las capturas y los vídeos del producto son la evidencia del trabajador: que uno capture lo que necesites ver. Nunca me pidas que tome, envíe ni aporte capturas del producto; una que adjunto es bienvenida.',
    ],
  };
  it.each(['en', 'es'] as const)('keeps rules 3, 5, 7 and 15 as they were (%s)', (lang) => {
    const lines = rolePrompt('assistant', lang, { name: 'ana', ownBoards: true }).split('\n');
    expect(lines.filter((line) => /^(3|5|7|15)\. /.test(line))).toEqual(FIXED[lang]);
  });
});
