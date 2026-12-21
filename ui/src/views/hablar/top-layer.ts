// What opens over the conversation's head, one at a time: the assistant's connection steps (Away.tsx) or
// the list of what waits for the person (TeEspera.tsx). Both are asked to stay open by the person's own
// tap, and two open together drew over one another (the list over the steps, both shifted, a tap
// landing on what was shown by mistake). HablarView holds the one answer and both read it; while one is
// the layer the other is shut, and when it closes the other goes back to what it was (the person's last
// tap, or what its content asks).
export type TopLayer = 'connect' | 'te' | null;
