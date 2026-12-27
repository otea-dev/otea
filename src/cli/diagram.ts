// otea diagram: how to pick a diagram's form, one example of each, and a look at a file before it is
// handed in. It reads no project and writes nothing.

import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { DIAGRAM_FORMAT, DIAGRAM_LIMITS, isDiagramJson, readDiagramDoc } from '../core/diagram.ts';
import { diagramAdvice } from '../core/diagram-advice.ts';
import { chooserText, GUIDE_FORMS, guideText, isGuideForm } from '../core/diagram-guide.ts';
import { OteaError } from '../core/errors.ts';
import { type Command, type Output, UsageError } from './command.ts';

const DIAGRAM_FILE = /\.(mmd|mermaid)$/i;

function check(path: string, named: string): Output {
  const stops = (why: string, format = ''): Output => ({
    data: { drawn: false, why },
    text: `Otea cannot draw ${named}: ${why}${format}`,
  });
  // Only diagrams are read: what cannot be read is said with its line, which of another file
  // would print what it holds.
  if (!isDiagramJson(named) && !DIAGRAM_FILE.test(named))
    return stops('a diagram is a .diagram.json, .mmd or .mermaid file');
  let source: string;
  try {
    const file = statSync(path);
    if (!file.isFile()) throw new Error('not a file');
    if (file.size > DIAGRAM_LIMITS.bytes)
      return stops(`it is over ${DIAGRAM_LIMITS.bytes / 1024} KB`);
    source = readFileSync(path, 'utf8');
  } catch {
    throw new OteaError('not_found', `There is no file to read at ${named}`);
  }
  const read = readDiagramDoc(source, named);
  if (!read.ok) return stops(read.why, isDiagramJson(named) ? `\nFormat: ${DIAGRAM_FORMAT}` : '');
  const { doc } = read;
  const advice = diagramAdvice(doc);
  // The guide's own word for boxes with nothing between them.
  const form = doc.view ?? 'flow';
  const view = form === 'flow' && doc.edges.length === 0 ? 'map' : form;
  const what = `${named} draws: ${view}, ${doc.nodes.length} boxes, ${doc.edges.length} connections.`;
  return {
    data: { drawn: true, view, advice },
    text: advice.length
      ? `${what}\nHarder to read than it needs (advice: it can still be attached):\n${advice.map((each) => `- ${each}`).join('\n')}`
      : `${what}\nNothing in it makes it hard to read.`,
  };
}

export const diagramCommand: Command = {
  name: 'diagram',
  summary:
    'How to pick a diagram form and an example of each; check <file> reads a diagram before attaching',
  args: ['what?', 'file?'],
  options: {},
  execute: ({ cwd, args: [what, file] }) => {
    if (what === 'check') {
      if (file === undefined) throw new UsageError('otea diagram check takes the file to read');
      return check(resolve(cwd, file), file);
    }
    if (file !== undefined) throw new UsageError('Only otea diagram check takes a file');
    if (what === undefined) return { data: { forms: GUIDE_FORMS }, text: chooserText() };
    if (!isGuideForm(what))
      throw new UsageError(`otea diagram takes ${GUIDE_FORMS.join(', ')} or check <file>`);
    return { data: { form: what }, text: guideText(what) };
  },
};
