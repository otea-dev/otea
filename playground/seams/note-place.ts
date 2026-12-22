// Stands where the canvas's model names an arrow the person proposes. Nothing is proposed here.

export const proposedArrowId = (arrow: { from: string; to: string }): string =>
  `new:${arrow.from}->${arrow.to}`;
