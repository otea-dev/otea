// /llms.txt: what Otea is and where its texts are, for an agent that reads the site (https://llmstxt.org). Its lines are
// the site's own: the home's description and the docs' list.
import type { APIRoute } from 'astro';
import { base, diagramsBase, docsBase, npmCommand, repo, words } from '../i18n';

// set by astro.config.mjs
declare const __DOCS_LIST__: { slug: string; label: string; text?: string }[];

export const GET: APIRoute = ({ site }) => {
  const at = (path: string) => new URL(path, site).href;
  const w = words.en;
  const docs = __DOCS_LIST__.map(
    (p) => `- [${p.label}](${at(`${docsBase.en}${p.slug}/`)})${p.text ? `: ${p.text}` : ''}`,
  );
  const text = `# Otea

> ${w['meta.description']}

Install: \`${npmCommand}\`, or the desktop app for Windows, macOS and Linux. The site is also in Spanish: ${at(base.es)}

## Docs

${docs.join('\n')}

## Diagrams

- [Diagrams](${at(diagramsBase.en)}): ${w.dg.lede}
- [Guide for agents](${at(`${diagramsBase.en}guide/`)}): ${w.dg.guideDescription}
- [Editor](${at(`${diagramsBase.en}try/`)}): ${w.dg.playDescription}

## Source

- [Repository](${repo}): AGPL-3.0
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
