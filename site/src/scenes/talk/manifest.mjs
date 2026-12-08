// The screens of the «one message, several tasks» scene: every state the scene shows, in the order it
// shows them. The capture script (scripts/capture-talk.mjs) must write each one for each language, and the
// scene reads them by these names; a screen that is missing fails the capture, the manifest test and the
// scene itself.
export const TALK_STATES = [
  'empty', // Talk with nothing said: the assistant listens, the box is empty
  'sent', // the message is sent: it stands in the thread, waiting to be read
  'read', // the assistant holds the message
  'replied', // it made an item on each board and answered: the branch of queued items hangs from its reply
  'taken', // an agent per board took its item
];

// The screens of a capture that the scene needs and the capture does not have (none, when it is whole).
export const missingStates = (states, needed = TALK_STATES) =>
  needed.filter((name) => !states?.[name]);
