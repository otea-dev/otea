import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The READMEs and the getting-started pages are the first thing a newcomer reads (field study 4: ~25
// minutes to a first reply). Every link in them must land: a file that exists, and a heading that
// exists in it. The English and the Spanish page of each tell the same story in the same order, and
// none names a page of the desk by a word the desk no longer uses.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (name: string) => readFileSync(join(ROOT, name), 'utf8');

const README = ['README.md', 'README.es.md'] as const;
const START = ['docs/getting-started.md', 'docs/getting-started.es.md'] as const;

// Markdown outside fenced code, so a command in a block is never read as a link.
function prose(markdown: string): string {
  let fenced = false;
  return markdown
    .split('\n')
    .filter((line) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      return !fenced && !/^\s*```/.test(line);
    })
    .join('\n');
}

// GitHub's anchor of a heading: lower case, anything but letters, digits, spaces, hyphens and
// underscores dropped, spaces to hyphens; a heading that repeats gets -1, -2.
function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const line of prose(markdown).split('\n')) {
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1];
    if (heading === undefined) continue;
    const base = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .trim()
      .replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}

function linksOf(markdown: string): string[] {
  return [...prose(markdown).matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map(
    (match) => match[1] ?? '',
  );
}

// The `##` sections, in order.
const sectionsOf = (markdown: string): string[] =>
  prose(markdown)
    .split('\n')
    .flatMap((line) => /^## (.+?)\s*$/.exec(line)?.[1] ?? []);

describe.each([...README, ...START, 'docs/mcp.md'])('the links of %s', (name) => {
  const file = join(ROOT, name);
  const markdown = read(name);

  it('land on a file that exists and a heading that exists in it', () => {
    const broken: string[] = [];
    for (const link of linksOf(markdown)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue; // https:, mailto:
      const [path = '', hash] = link.split('#');
      let target = path === '' ? file : join(dirname(file), path);
      // A Spanish page of the docs points to the English file name (the site picks the language),
      // and its anchor is the heading of the Spanish twin.
      const twin = target.replace(/\.md$/i, '.es.md');
      if (name.endsWith('.es.md') && name.startsWith('docs/') && existsSync(twin)) target = twin;
      if (!existsSync(target)) {
        broken.push(`${link} (no such file)`);
        continue;
      }
      if (hash !== undefined && /\.md$/i.test(target)) {
        if (!anchors(readFileSync(target, 'utf8')).has(hash)) broken.push(`${link} (no heading)`);
      }
    }
    expect(broken).toEqual([]);
  });
});

// The owner put these there on purpose, and a rewrite of the READMEs once dropped them without saying so.
it.each(README)(
  '%s opens with its badges: npm, the download, the CI, the license and Node',
  (name) => {
    const head = read(name).split('\n## ')[0] ?? '';
    for (const [link, picture] of [
      ['https://www.npmjs.com/package/@otea/cli', 'img.shields.io/npm/v/@otea/cli'],
      ['https://github.com/otea-dev/otea/releases/latest', 'img.shields.io/github/v/release/'],
      ['https://github.com/otea-dev/otea/actions/workflows/ci.yml', 'ci.yml/badge.svg'],
      ['LICENSE', 'badge/license-'],
      ['https://nodejs.org/', 'badge/node-'],
    ] as const) {
      const badge = head.split('\n').find((line) => line.includes(picture));
      expect(badge, picture).toContain(`href="${link}"`);
    }
  },
);

describe.each([...README, ...START])('the pictures of %s', (name) => {
  it('are files that exist', () => {
    const sources = [...read(name).matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? '');
    const pictures = sources.filter((src) => !/^https?:/.test(src));
    expect(pictures.length).toBeGreaterThan(0);
    expect(pictures.filter((src) => !existsSync(join(ROOT, dirname(name), src)))).toEqual([]);
  });
});

describe.each(START)('the pictures of %s', (name) => {
  it('show Talk before anything else of the desk', () => {
    const markdown = read(name);
    const talk = markdown.indexOf('images/desk-talk-light.png');
    expect(talk).toBeGreaterThan(-1);
    expect(talk).toBeLessThan(markdown.indexOf('images/desk-your-turn-light.png'));
    expect(markdown).toContain('images/desk-talk-dark.png');
  });
});

// The same sections in the same order: each English `##` heading and its Spanish one.
const START_SECTIONS: readonly (readonly [string, string])[] = [
  ['Start in 2 minutes', 'Empieza en 2 minutos'],
  ['To define a project', 'Para definir un proyecto'],
  ['What your assistant does, and what it never does', 'Qué hace tu asistente y qué nunca hace'],
  ['The desk and the phone', 'El escritorio y el teléfono'],
  ['Your phone and notifications', 'Tu teléfono y los avisos'],
  ['What Otea stops, and what it cannot', 'Qué frena Otea y qué no puede frenar'],
  ['Install', 'Instalar'],
  ['Connect your agent with MCP', 'Conecta tu agente por MCP'],
  ['Everyday commands', 'Comandos de cada día'],
  ['What Otea writes in your repo', 'Qué escribe Otea en tu repo'],
  ['Upgrade and remove', 'Actualizar y quitar'],
  ['Why Otea, and when not', 'Por qué Otea, y cuándo no'],
  ['Docs', 'Más información'],
];
const README_SECTIONS: readonly (readonly [string, string])[] = [
  ['Install', 'Instalar'],
  ['Your first assistant', 'Tu primer asistente'],
  ['Who it is for', 'Para quién es'],
  ['What leaves your computer', 'Qué sale de tu computadora'],
  ['Docs', 'Documentación'],
  ['Status and help', 'Estado y ayuda'],
  ['License', 'Licencia'],
];

describe('the English and the Spanish pages', () => {
  it('have the same sections in the same order', () => {
    expect(sectionsOf(read('docs/getting-started.md'))).toEqual(START_SECTIONS.map(([en]) => en));
    expect(sectionsOf(read('docs/getting-started.es.md'))).toEqual(
      START_SECTIONS.map(([, es]) => es),
    );
    expect(sectionsOf(read('README.md'))).toEqual(README_SECTIONS.map(([en]) => en));
    expect(sectionsOf(read('README.es.md'))).toEqual(README_SECTIONS.map(([, es]) => es));
  });

  it('have the same commands in their tables and the same links to the docs', () => {
    const commands = (markdown: string) =>
      [...markdown.matchAll(/^\| `(otea [^`]+)`/gm)].map((m) => (m[1] ?? '').split(' <')[0]);
    const english = commands(read('docs/getting-started.md'));
    expect(english.length).toBeGreaterThan(10);
    expect(commands(read('docs/getting-started.es.md'))).toEqual(english);

    // A README's pages of the docs: the Spanish one points to the Spanish first page.
    const docs = (markdown: string) =>
      [
        ...new Set(
          linksOf(markdown)
            .filter((link) => link.startsWith('docs/'))
            .map((link) => (link.split('#')[0] ?? '').replace('.es.md', '.md')),
        ),
      ].sort();
    expect(docs(read('README.es.md'))).toEqual(docs(read('README.md')));
    expect(linksOf(read('README.md'))).toContain('docs/security.md#what-leaves-the-machine');
    // and the Spanish one to the Spanish pages, which all of the docs have
    const spanish = linksOf(read('README.es.md')).filter((link) => /^docs\/.+\.md/.test(link));
    expect(spanish).toContain('docs/security.es.md#qué-sale-del-equipo');
    expect(spanish.filter((link) => !link.includes('.es.md'))).toEqual([]);
  });

  it('never name a page of the desk by a word the desk no longer uses', () => {
    // 0.8: Inbox / Bandeja is Notes / Notas, Triage / Triaje is Review one by one / Revisar uno
    // por uno, «Lo que salió» is History / Historial, and the secretary is the assistant.
    const stale = /\b(Inbox|Bandeja|Triage|Triaje|Lo que salió)\b/;
    const renamed = /secretary|secretari[oa]|coordinator|coordinador/i;
    for (const name of [...README, ...START]) {
      const markdown = read(name);
      expect(markdown.match(stale)?.[0], name).toBeUndefined();
      expect(markdown.match(renamed)?.[0], name).toBeUndefined();
      // The command is `otea notes`, never `otea bandeja`.
      expect(markdown, name).not.toMatch(/bandeja/i);
    }
    // The English pages show no Spanish name of a page, and the Spanish ones no English one.
    for (const name of ['README.md', 'docs/getting-started.md']) {
      expect(read(name), name).not.toMatch(/Hablar|Te toca|Notas\b/);
    }
    for (const name of ['README.es.md', 'docs/getting-started.es.md']) {
      expect(read(name), name).not.toMatch(/Quick note|Your turn|\bTalk\b|New item/);
    }
  });
});

describe('the list of docs at the end of the getting-started pages', () => {
  it('names every page of docs/ with a line of its own: the site shows it as the description of the page', () => {
    const slugs = readdirSync(join(ROOT, 'docs'))
      .filter((f) => f.endsWith('.md') && !f.endsWith('.es.md'))
      .map((f) => f.slice(0, -3))
      .filter((slug) => slug !== 'getting-started');
    for (const file of START) {
      const said = new Map(
        [...read(file).matchAll(/^- \[[^\]]+\]\(([\w-]+)\.md\):\s*(.+)$/gm)].map((m) => [
          m[1],
          m[2] ?? '',
        ]),
      );
      // a search result needs a sentence (site/scripts/check-seo.mjs)
      const poor = slugs.filter((s) => (said.get(s) ?? '').replaceAll('`', '').length < 40);
      expect(poor, file).toEqual([]);
    }
  });
});

describe('the first steps', () => {
  const section = (name: string, heading: string) => {
    const markdown = read(name);
    const at = markdown.indexOf(heading);
    expect(at, `${name} has no ${heading}`).toBeGreaterThan(-1);
    const rest = markdown.slice(at + heading.length);
    return rest.slice(0, rest.indexOf('\n## '));
  };

  // A button's words as the app has them, so a page that names one that was renamed fails here.
  const button = (lang: 'en' | 'es', key: string) => {
    const catalog = read(`ui/src/i18n/${lang}/hablar.ts`);
    const found = catalog.match(new RegExp(`'${key.replaceAll('.', '\\.')}': '([^']+)'`));
    expect(found, `${lang} has no ${key}`).not.toBeNull();
    return found?.[1] ?? '';
  };

  it('name the two buttons that give the assistant text, as the app says them', () => {
    for (const [lang, readme, start] of [
      ['en', 'README.md', 'docs/getting-started.md'],
      ['es', 'README.es.md', 'docs/getting-started.es.md'],
    ] as const) {
      const words = [button(lang, 'orb.connect'), button(lang, 'connect.s.2.copy')];
      for (const word of words) {
        expect(read(readme), readme).toContain(`**${word}**`);
        expect(read(start), start).toContain(`**${word}**`);
      }
    }
  });

  it('of the getting-started pages end with the assistant, in the project folder, in both languages', () => {
    const english = section('docs/getting-started.md', '## Start in 2 minutes');
    expect(english).toContain('click **Connect**');
    expect(english).toContain('**Or by hand**');
    expect(english).toContain('otea prompt --role assistant');
    expect(english).toContain('**in that same project folder**');
    expect(english).toContain('`git worktree add` and `git push`');

    const spanish = section('docs/getting-started.es.md', '## Empieza en 2 minutos');
    expect(spanish).toContain('haz clic en **Conectar**');
    expect(spanish).toContain('**O a mano**');
    expect(spanish).toContain('otea prompt --role assistant');
    expect(spanish).toContain('**en esa misma carpeta del proyecto**');
    expect(spanish).toContain('`git worktree add` y `git push`');
  });

  // D-2a14ae (field study s-real): a person who does not code gave up at «npm i -g». The first page
  // has a path for them that starts from the desktop installer, says that an empty project opens on
  // Your turn with Pick a board and that a board is published from its draft, and tells macOS users
  // the menu-bar step that puts `otea` in their agent's terminal.
  it('of the getting-started pages open a path for a person who does not code, from the installer', () => {
    const english = section('docs/getting-started.md', '## Start in 2 minutes');
    expect(english).toMatch(/Without a terminal/);
    expect(english).toMatch(/Download the installer/);
    expect(english).toContain('**Pick a board**');
    expect(english).toContain('**Publish**');
    expect(english).toContain('**Install the otea command**');
    const noTerminal = english.slice(
      english.indexOf('**Without a terminal.**'),
      english.indexOf('**Then, the same for both:**'),
    );
    expect(noTerminal.length).toBeGreaterThan(100);
    expect(noTerminal).not.toMatch(/npm i -g|otea start/);

    const spanish = section('docs/getting-started.es.md', '## Empieza en 2 minutos');
    expect(spanish).toMatch(/Sin terminal/);
    expect(spanish).toMatch(/Descarga el instalador/);
    expect(spanish).toContain('**Elegir un tablero**');
    expect(spanish).toContain('**Publícalo**');
    expect(spanish).toContain('**Instalar el comando otea**');
    const sinTerminal = spanish.slice(
      spanish.indexOf('**Sin terminal.**'),
      spanish.indexOf('**Después, igual para los dos:**'),
    );
    expect(sinTerminal.length).toBeGreaterThan(100);
    expect(sinTerminal).not.toMatch(/npm i -g|otea start/);
  });

  // The README is where most people land: what it says must be enough to get to a first assistant,
  // the two ways to install, the macOS command, the two ways to connect it, and the one place to go for
  // the rest (what to allow an agent opened by hand is there).
  it('of each README are enough to start, and send the rest to the docs', () => {
    const needs: Record<string, string[]> = {
      'README.md': [
        'npm i -g @otea/cli',
        'otea start',
        '**Connect**',
        'otea prompt --role assistant',
        'working-with-agents.md#how-the-assistant-is-connected',
        '**Install the otea command**',
        'https://github.com/otea-dev/otea/releases/latest',
      ],
      'README.es.md': [
        'npm i -g @otea/cli',
        'otea start',
        '**Conectar**',
        'otea prompt --role assistant',
        'working-with-agents.es.md#cómo-se-conecta-el-asistente',
        '**Instalar el comando otea**',
        'https://github.com/otea-dev/otea/releases/latest',
      ],
    };
    for (const [name, words] of Object.entries(needs)) {
      for (const word of words) expect(read(name), `${name}: ${word}`).toContain(word);
    }
  });

  it('keep the per-harness MCP configs in docs/mcp.md, and say what connect prints', () => {
    const mcp = read('docs/mcp.md');
    for (const harness of ['Cursor', 'VS Code', 'Antigravity', 'OpenCode', 'Codex', 'Gemini CLI']) {
      expect(mcp, harness).toContain(`- ${harness}, in `);
    }
    for (const name of START) {
      const markdown = read(name);
      expect(markdown, name).toContain('otea connect');
      expect(markdown, name).toContain('mcp.md');
      expect(markdown, name).not.toContain('"mcpServers"');
    }
  });
});
