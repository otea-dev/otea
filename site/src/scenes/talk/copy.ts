// The words of the «one message, several tasks» scene on the landing, in both languages. Every claim is something
// the desk shows in the scene, or something README / docs/working-with-agents.md says (SITE-SPEC §3, Truth first):
//   - Talk is the conversation with the assistant, whose living mark shows whether it listens or thinks   README
//   - a request becomes items on the boards (`otea create --from-message`), tied to the message          docs/working-with-agents.md
//   - Otea starts no worker; the assistant, a session of your own agent, launches one per board that has work as a
//     background subagent, or tells you how many sessions to open when your harness cannot       README, docs/working-with-agents.md
//   - it never does an item itself, and what closes an item or lands code is never relayed               README
// The assistant's own lines on the screen («Listo: dejé tres tareas…») are what an assistant says there (the
// capture has the fictional assistant say them); the scene claims nothing beyond them.
// Spanish follows ui/src/i18n/es.ts: neutral tú, «agregar», simple past.
import type { Lang } from '../../i18n';
import type { SceneCopy } from '../copy-types';

export const talk: Record<Lang, SceneCopy> = {
  es: {
    title: 'Le pides tres cosas al asistente',
    lede: 'Las reparte en tres tableros y lanza un agente para cada uno. Si tu herramienta no puede lanzarlos, te dice cuántas sesiones abrir.',
    beats: [
      { text: 'Escribes un mensaje.', steps: ['listening', 'typing', 'decide-send'] },
      { text: 'El asistente lo lee.', steps: ['sent', 'read'] },
      { text: 'Crea tres tareas, cada una en su tablero.', steps: ['replied'] },
      { text: 'Lanza un agente para cada una.', steps: ['taken'] },
    ],
    stills: [
      'El mensaje, enviado.',
      'Las tres tareas que salieron de él.',
      'Cada una con su agente.',
    ],
    hint: 'Haz clic en Enviar.',
    hintTouch: 'Toca Enviar.',
    note: 'El asistente no hace las tareas ni las aprueba.',
    replay: 'Ver otra vez',
    pause: 'Pausar la escena',
    resume: 'Reanudar la escena',
    frame:
      'El escritorio de Otea, en Asistente: un mensaje con tres cosas que el asistente convierte en tres tareas, una en cada tablero, y que tres agentes toman.',
    stepsLabel: 'Pasos de la escena',
    phone: {
      hint: 'Haz clic en Enviar.',
      hintTouch: 'Toca Enviar.',
      frame:
        'Otea en un teléfono, en Asistente: un mensaje con tres cosas que el asistente convierte en tres tareas, una en cada tablero, y que tres agentes toman.',
    },
  },
  en: {
    title: 'You ask the assistant for three things',
    lede: 'It sorts them onto three boards and launches an agent for each. If your harness can’t launch agents, it tells you how many sessions to open.',
    beats: [
      { text: 'You write a message.', steps: ['listening', 'typing', 'decide-send'] },
      { text: 'The assistant reads it.', steps: ['sent', 'read'] },
      { text: 'It creates three tasks, each on its board.', steps: ['replied'] },
      { text: 'It launches an agent for each.', steps: ['taken'] },
    ],
    stills: ['The message, sent.', 'The three tasks it became.', 'An agent on each.'],
    hint: 'Click Send.',
    hintTouch: 'Tap Send.',
    note: 'The assistant does not do the tasks or approve them.',
    replay: 'Watch again',
    pause: 'Pause the scene',
    resume: 'Resume the scene',
    frame:
      'Otea’s desk, in Assistant: one message with three things that the assistant turns into three tasks, one on each board, and that three agents take.',
    stepsLabel: 'Steps of the scene',
    phone: {
      hint: 'Click Send.',
      hintTouch: 'Tap Send.',
      frame:
        'Otea on a phone, in Assistant: one message with three things that the assistant turns into three tasks, one on each board, and that three agents take.',
    },
  },
};
