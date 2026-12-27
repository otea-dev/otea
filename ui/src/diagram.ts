// The Mermaid flowchart src/core/diagram.ts parses (the strict subset attach checks too), for the
// diagram module, which says why a file cannot be drawn and marks the source lines a version adds.

export {
  type Diagram,
  type DiagramEdge,
  type DiagramNode,
  type Direction,
  type Parsed,
  parseDiagram,
} from '../../src/core/diagram.ts';

// The lines of a version that the one before did not have, by their text.
export function addedLines(current: string, previous: string | undefined): Set<number> {
  if (previous === undefined) return new Set();
  const before = new Set(previous.split(/\r?\n/).map((line) => line.trim()));
  return new Set(
    current
      .split(/\r?\n/)
      .flatMap((line, index) => (line.trim() !== '' && !before.has(line.trim()) ? [index] : [])),
  );
}
