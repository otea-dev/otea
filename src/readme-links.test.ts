import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The READMEs are the first thing a newcomer reads (field study 4: ~25 minutes to a first reply).
// Every link in them must land: a file that exists, and a heading that exists in it. The English
// and the Spanish README tell the same story in the same order, and neither names a page of the
// desk by a word the desk no longer uses.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (name: string) => readFileSync(join(ROOT, name), 'utf8');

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

describe.each(['README.md', 'README.es.md', 'docs/mcp.md'])('the links of %s', (name) => {
  const file = join(ROOT, name);
  const markdown = read(name);

  it('land on a file that exists and a heading that exists in it', () => {
    const broken: string[] = [];
    for (const link of linksOf(markdown)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue; // https:, mailto:
      const [path = '', hash] = link.split('#');
      const target = path === '' ? file : join(dirname(file), path);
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

describe.each(['README.md', 'README.es.md'])('the pictures of %s', (name) => {
  it('are files that exist', () => {
    const sources = [...read(name).matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? '');
    const pictures = sources.filter((src) => !/^https?:/.test(src));
    expect(pictures.length).toBeGreaterThan(0);
    expect(pictures.filter((src) => !existsSync(join(ROOT, src)))).toEqual([]);
  });

  it('show Talk before anything else of the desk', () => {
    const markdown = read(name);
    const talk = markdown.indexOf('docs/images/desk-talk-light.png');
    expect(talk).toBeGreaterThan(-1);
    expect(talk).toBeLessThan(markdown.indexOf('docs/images/desk-your-turn-light.png'));
    expect(markdown).toContain('docs/images/desk-talk-dark.png');
  });
});

// The same sections in the same order: each English `##` heading and its Spanish one.
const SECTIONS: readonly (readonly [string, string])[] = [
  ['Start in 2 minutes', 'Empieza en 2 minutos'],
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
  ['Status', 'Estado'],
  ['Help', 'Ayuda'],
  ['License', 'Licencia'],
  ['Docs', 'Más información'],
];

describe('the two READMEs', () => {
  it('have the same sections in the same order', () => {
    expect(sectionsOf(read('README.md'))).toEqual(SECTIONS.map(([english]) => english));
    expect(sectionsOf(read('README.es.md'))).toEqual(SECTIONS.map(([, spanish]) => spanish));
  });

  it('have the same commands in their tables and the same links to the docs', () => {
    const commands = (markdown: string) =>
      [...markdown.matchAll(/^\| `(otea [^`]+)`/gm)].map((m) => (m[1] ?? '').split(' <')[0]);
    const english = commands(read('README.md'));
    expect(english.length).toBeGreaterThan(10);
    expect(commands(read('README.es.md'))).toEqual(english);

    const docs = (markdown: string) =>
      [...new Set(linksOf(markdown).filter((link) => link.startsWith('docs/')))].sort();
    expect(docs(read('README.es.md'))).toEqual(docs(read('README.md')));
  });

  it('never name a page of the desk by a word the desk no longer uses', () => {
    // 0.8: Inbox / Bandeja is Notes / Notas, Triage / Triaje is Review one by one / Revisar de a
    // uno, «Lo que salió» is History / Historial, and the secretary is the assistant.
    const stale = /\b(Inbox|Bandeja|Triage|Triaje|Lo que salió)\b/;
    const renamed = /secretary|secretari[oa]|coordinator|coordinador/i;
    for (const name of ['README.md', 'README.es.md']) {
      const markdown = read(name);
      expect(markdown.match(stale)?.[0], name).toBeUndefined();
      expect(markdown.match(renamed)?.[0], name).toBeUndefined();
      // The command is `otea notes`, never `otea bandeja`.
      expect(markdown, name).not.toMatch(/bandeja/i);
    }
    // The English README shows no Spanish name of a page, and the Spanish one no English one.
    expect(read('README.md')).not.toMatch(/Hablar|Te toca|Notas\b/);
    expect(read('README.es.md')).not.toMatch(/Quick note|Your turn|\bTalk\b|New item/);
  });
});

describe('the first steps of the READMEs', () => {
  const section = (name: string, heading: string) => {
    const markdown = read(name);
    const at = markdown.indexOf(heading);
    expect(at, `${name} has no ${heading}`).toBeGreaterThan(-1);
    const rest = markdown.slice(at + heading.length);
    return rest.slice(0, rest.indexOf('\n## '));
  };

  it('end Start in 2 minutes with the assistant, in the project folder, in both languages', () => {
    const english = section('README.md', '## Start in 2 minutes');
    expect(english).toContain('**Copy the assistant text**');
    expect(english).toContain('otea prompt --role assistant');
    expect(english).toContain('**in that same project folder**');
    expect(english).toContain('`git worktree add` and `git push`');
    expect(english).toContain('1-2 minutes');

    const spanish = section('README.es.md', '## Empieza en 2 minutos');
    expect(spanish).toContain('**Copiar el texto del asistente**');
    expect(spanish).toContain('otea prompt --role assistant');
    expect(spanish).toContain('**en esa misma carpeta del proyecto**');
    expect(spanish).toContain('`git worktree add` y `git push`');
    expect(spanish).toContain('1-2 minutos');
  });

  // D-2a14ae (field study s-real): a person who does not code gave up at «npm i -g». Each README has
  // a path for them that starts from the desktop installer, says that an empty project opens on
  // Your turn with Pick a board and that a board is published from its draft, and tells macOS users
  // the menu-bar step that puts `otea` in their agent's terminal.
  it('open a path for a person who does not code, from the installer, in both languages', () => {
    const english = section('README.md', '## Start in 2 minutes');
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

    const spanish = section('README.es.md', '## Empieza en 2 minutos');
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

  it('give the two-line pitch under the tagline', () => {
    const english = read('README.md');
    expect(english.indexOf('You talk with one agent, your assistant')).toBeLessThan(
      english.indexOf('## Start in 2 minutes'),
    );
    const spanish = read('README.es.md');
    expect(spanish.indexOf('Hablas con un solo agente, tu asistente')).toBeLessThan(
      spanish.indexOf('## Empieza en 2 minutos'),
    );
  });

  it('keep the per-harness MCP configs in docs/mcp.md, and say what connect prints', () => {
    const mcp = read('docs/mcp.md');
    for (const harness of ['Cursor', 'VS Code', 'Antigravity', 'OpenCode', 'Codex', 'Gemini CLI']) {
      expect(mcp, harness).toContain(`- ${harness}, in `);
    }
    for (const name of ['README.md', 'README.es.md']) {
      const markdown = read(name);
      expect(markdown, name).toContain('otea connect');
      expect(markdown, name).toContain('docs/mcp.md');
      expect(markdown, name).not.toContain('"mcpServers"');
    }
  });
});
