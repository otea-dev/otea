// The drawings of a reply, read before it is said: a ```diagram block Otea cannot read refuses the
// whole reply with the reason and the place, as a .diagram.json is refused when attached; one that
// reads but is hard to understand is said, with the advice of `otea diagram check`. A Mermaid block
// is never refused: what Otea does not read goes on with the Mermaid library.

import {
  DIAGRAM_FORMAT,
  type DiagramDoc,
  readDiagramDoc,
  readDiagramJson,
} from '../core/diagram.ts';
import { diagramAdvice } from '../core/diagram-advice.ts';
import { OteaError } from '../core/errors.ts';
import { projectPath } from '../core/project-path.ts';
import { drawingsOf } from '../core/said-diagrams.ts';
import { pictureAt } from '../server/assistant-picture.ts';

// A box's picture is drawn only when it is one of the project's: else its words.
function unseen(doc: DiagramDoc, root: string): string[] {
  return doc.nodes.flatMap(({ label, image }) => {
    const path = image && projectPath(image);
    return !image || (path && pictureAt(root, path) !== undefined)
      ? []
      : [
          `box «${label}»: "image" is no picture of this project the conversation may show, so the box is drawn with its words; give its path from the project's folder`,
        ];
  });
}

export function checkDrawings(text: string, root: string): string[] {
  return drawingsOf(text).flatMap((block, at) => {
    const where = `\`\`\`${block.lang} block ${at + 1} (line ${block.from + 1} of your reply)`;
    if (block.inside)
      return [
        `${where}: it stands inside a list or HTML, where the person sees its source and no drawing; start its fences at the margin, with an empty line before`,
      ];
    const read =
      block.lang === 'diagram'
        ? readDiagramJson(block.code, { said: true })
        : readDiagramDoc(block.code, 'said.mmd');
    if (!read.ok) {
      if (block.lang === 'mermaid') return [];
      throw new OteaError(
        'evidence_not_accepted',
        `Nothing was said: Otea cannot draw the ${where}: ${read.why}\nFormat: ${DIAGRAM_FORMAT}`,
      );
    }
    return [...diagramAdvice(read.doc), ...unseen(read.doc, root)].map(
      (advice) => `${where}: ${advice}`,
    );
  });
}
