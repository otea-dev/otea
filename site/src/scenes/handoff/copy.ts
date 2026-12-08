// The words of the handoff scene on the landing, in both languages. Every claim is something the desk
// shows in the scene, or something README / docs/desk.md says (SITE-SPEC §3, Truth first):
//   - a finished step lands in the person's lane, in Te toca («Revisiones»)        docs/desk.md, the app
//   - sending back asks for a note and goes to an agent for the next round        presets/tasks, the app
//   - approve and send back are the person's, on the desk or the paired phone; an agent may pass on the
//     person's words and the desk shows it as relayed, but a decision that closes an item or lands code
//     is never relayed                                                              README, docs/desk.md
//   - an approval closes the task only where the board says so: it does on the tasks board the scene shows
//   - the agent on the delivery-time task wrote «3 a 5 días» in its first round; the note asks for business days
//     (the capture, frames/*.json). The page says «the agent», never a name: the captured app names its agents
//     after the tools (claude, codex, opencode), and a name is not copy.
// Spanish follows ui/src/i18n/es.ts: neutral tú, «agregar», simple past.
import type { Lang } from '../../i18n';
import type { SceneCopy } from '../copy-types';

export const handoff: Record<Lang, SceneCopy> = {
  es: {
    title: 'Al agente le faltó una palabra',
    lede: 'Puso un plazo de «3 a 5 días» y la tienda cuenta días hábiles, así que le devuelves la tarea con una nota y apruebas la segunda ronda.',
    beats: [
      { text: 'El agente trabaja en la tarea.', steps: ['working'] },
      { text: 'Te la entrega.', steps: ['handed', 'review', 'decide-1'] },
      { text: 'La devuelves con una nota.', steps: ['notes', 'decide-send', 'sent'] },
      { text: 'El agente la entrega otra vez.', steps: ['claimed', 'handed2'] },
      { text: 'La apruebas y este tablero la cierra.', steps: ['decide-2', 'approved'] },
    ],
    stills: ['Llega a tu carril.', 'La devuelves con una nota.', 'Apruebas la segunda ronda.'],
    hint: 'Haz clic en Devolver…',
    hintTouch: 'Toca Devolver…',
    note: 'Solo tú apruebas lo que cierra una tarea o integra código. Otras decisiones tuyas puede transmitirlas un agente, y quedan marcadas.',
    replay: 'Ver otra vez',
    pause: 'Pausar la escena',
    resume: 'Reanudar la escena',
    frame:
      'El escritorio de Otea: una tarea que un agente entrega, tú devuelves con una nota y luego apruebas.',
    stepsLabel: 'Pasos de la escena',
    phone: {
      hint: 'Haz clic en Devolver…',
      hintTouch: 'Toca Devolver…',
      frame:
        'Otea en un teléfono: una tarea que un agente entrega, tú devuelves con una nota y luego apruebas.',
    },
  },
  en: {
    title: 'The agent left out a word',
    lede: 'It wrote “3 to 5 days” and the shop counts business days, so you send the task back with a note and approve the second round.',
    beats: [
      { text: 'The agent works on the task.', steps: ['working'] },
      { text: 'It reaches you.', steps: ['handed', 'review', 'decide-1'] },
      { text: 'You send it back with a note.', steps: ['notes', 'decide-send', 'sent'] },
      { text: 'The agent hands it over again.', steps: ['claimed', 'handed2'] },
      { text: 'You approve it, and this board closes it.', steps: ['decide-2', 'approved'] },
    ],
    stills: [
      'It reaches your lane.',
      'You send it back with a note.',
      'You approve the second round.',
    ],
    hint: 'Click Send back…',
    hintTouch: 'Tap Send back…',
    note: 'Only you approve what closes a task or lands code. An agent can pass on your other decisions, and they show as relayed.',
    replay: 'Watch again',
    pause: 'Pause the scene',
    resume: 'Resume the scene',
    frame: 'Otea’s desk: a task an agent hands over, you send back with a note, and then approve.',
    stepsLabel: 'Steps of the scene',
    phone: {
      hint: 'Click Send back…',
      hintTouch: 'Tap Send back…',
      frame:
        'Otea on a phone: a task an agent hands over, you send back with a note, and then approve.',
    },
  },
};
