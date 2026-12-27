// The picture of one answer to the assistant's question of how the person likes their diagrams: the
// same three boxes drawn that way, so the choice is made by looking. Read by the answer's words, so
// a question asked when there were four answers keeps its pictures.

import { likingOfWords } from '../../../src/core/diagram-look.ts';
import { MiniDiagram } from './MiniDiagram.tsx';

export default function StyleOptionPicture({ option }: { option: string }) {
  const liking = likingOfWords(option);
  return liking ? <MiniDiagram liking={liking} /> : null;
}
