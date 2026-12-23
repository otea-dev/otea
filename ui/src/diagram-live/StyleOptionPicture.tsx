// The picture of one answer to the assistant's question of how the person likes their diagrams: the
// same three boxes drawn that way, so the choice is made by looking. The answers stand in the order
// of STYLE_ANSWERS, as the server wrote them.

import { STYLE_ANSWERS } from '../../../src/core/diagram-look.ts';
import { MiniDiagram } from './MiniDiagram.tsx';

export default function StyleOptionPicture({ index }: { index: number }) {
  const style = STYLE_ANSWERS[index];
  return style ? <MiniDiagram style={style} /> : null;
}
