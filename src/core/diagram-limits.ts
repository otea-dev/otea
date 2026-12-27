import { ID_LENGTH } from './note-place.ts';

// What one diagram file holds at most: past these a person cannot read the drawing and Otea would
// spend long on it, so the file is refused with which limit it went over (nothing is cut short).
export const DIAGRAM_LIMITS = {
  bytes: 256 * 1024,
  nodes: 200,
  edges: 400,
  zones: 50,
  // Zones inside zones, and frames inside frames.
  depth: 6,
  id: ID_LENGTH,
  label: 120,
  description: 1000,
  files: 20,
  path: 300,
  // kind, status, when, and the datum of a story.
  word: 40,
  // Why this form, and what a step of a story says.
  sentence: 200,
  // The name of a picture.
  name: 255,
  frames: 50,
  notes: 100,
  steps: 20,
} as const;
