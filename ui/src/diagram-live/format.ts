// The diagram an agent hands in (`*.diagram.json`, format 1), as the design's «Formato» gives it.
// The real format and its validation live in src/core/diagram.ts (branch feat/diagram-format:
// DiagramDoc, DocZone, DocNode, DocEdge). Every type the canvas takes from the file is here and only
// here, in the same shape, so theirs can take this file's place.

export type DiagramZone = { id: string; label: string; parent?: string };

export type DiagramNode = {
  id: string;
  label: string;
  // client, service, worker, store, queue, external; another word is shown as it is.
  kind?: string;
  zone?: string;
  status?: string;
  description?: string;
  files?: string[];
};

export type EdgeStyle = 'sync' | 'async' | 'secret';

export type DiagramEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: EdgeStyle;
};

export type DiagramFile = {
  format: 1;
  title?: string;
  zones: DiagramZone[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
};
