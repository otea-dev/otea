// The screens of the «desk to phone» scene: every state the scene shows, in the order it shows them, split by
// where it is (the desk or the phone). The capture script (scripts/capture-phone.mjs) must write each one for
// each language, and the scene reads them by these names; a screen that is missing fails the capture, the
// manifest test and the scene itself.
export const PHONE_STATES = {
  desk: [
    'qr', // the desk's pairing dialog: the real pairing code and its QR
  ],
  phone: [
    'pair', // the phone opened the address the QR carries: «Emparejar con …»
    'paired', // paired: the phone has its own key and can open Otea
    'toca', // Te toca on the phone, with the task that waits for review
    'review', // the task opened: Aprobar and Devolver…
    'approved', // approved: back on Te toca, the task closed
  ],
};

// The screens of a capture that the scene needs and the capture does not have (none, when it is whole), named
// `desk/<screen>` or `phone/<screen>`.
export function missingStates(capture, needed = PHONE_STATES) {
  return Object.entries(needed).flatMap(([where, names]) =>
    names.filter((name) => !capture?.[where]?.states?.[name]).map((name) => `${where}/${name}`),
  );
}
