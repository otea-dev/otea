// The screens of the handoff scene: every state the scene shows, in the order it shows them. The capture
// script (scripts/capture-handoff.mjs) must write each one for each language, and the scene reads them
// by these names; a screen that is missing fails the capture, the manifest test and the scene itself.
export const HANDOFF_STATES = [
  'working', // the agent has the task: it is on the way, in the agents' lane
  'handed', // the agent handed it over: it is in Revisiones, in the person's lane
  'review', // the person opened it: the sheet, with Aprobar and Devolver…
  'notes', // Devolver… asked for the note
  'sent', // sent back with the note: the task goes back to the agents' lane
  'claimed', // an agent took it again
  'handed2', // handed over again, the second round
  'approved', // approved: the task closes
];

// On the phone the item is a page pushed over the list, and sending it back closes that page: the second round opens
// the item again, a screen the desk (which keeps the sheet beside the list) has no need of.
export const PHONE_HANDOFF_STATES = [...HANDOFF_STATES, 'review2'];

// The screens of a capture that the scene needs and the capture does not have (none, when it is whole).
export const missingStates = (states, needed = HANDOFF_STATES) =>
  needed.filter((name) => !states?.[name]);
