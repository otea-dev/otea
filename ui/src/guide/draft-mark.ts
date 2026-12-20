import type { App } from '../app/context.tsx';

// Whether a Pedido is the one that handed in the draft their assistant made, and that waits for them
// (the moment «This asks for another board» lights its row: in Studio's list, the board's row, and in
// Te toca, the Pedido). Only the assistant's own: the Pedido was made under its name, the same reading
// `assistantDrafts` (moments.ts) makes for when the moment is due.
export const isAssistantDraft = (
  pedido: { createdBy: { name: string } } | undefined,
  assistant: App['assistant'],
): boolean => pedido !== undefined && assistant != null && pedido.createdBy.name === assistant.name;
