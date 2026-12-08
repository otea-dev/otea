// The words of the «desk to phone» scene on the landing, in both languages. Every claim is something the desk or
// the phone shows in the scene, or something README / docs/phone.md says (SITE-SPEC §3, Truth first):
//   - the desk shows a QR with a pairing code that lasts ten minutes and works once                     docs/phone.md, the dialog
//   - the phone opens the address the QR carries, on the same network, and pairs: it gets a key of its own,
//     which the person revokes from the desk                                                           docs/phone.md, the pairing screen
//   - from the phone the person approves, sends back and answers                                       README
//   - Tailscale is optional: it is what reaches Otea away from home and what push notifications need   README, docs/phone.md
//   - approving closes an item only where the board says so: here the piece's outline is approved, and the Contenido
//     board goes on to Redactar / Write (Esquema, Redactar, Poner en línea), so the piece stays with the agents; the
//     task of the Tareas board is the one the handoff scene closed, before this scene begins
//   - another agent wrote the outline of the newsletter piece (PIE-1), as the capture shows; the page never names it
// The address on the QR is a made-up one (the capture says so): the film carries nothing of this computer.
// Spanish follows ui/src/i18n/es.ts: neutral tú, «agregar», simple past; the app says «teléfono», never «celular» or «móvil».
import type { Lang } from '../../i18n';
import type { SceneCopy } from '../copy-types';

export const phone: Record<Lang, SceneCopy> = {
  es: {
    title: 'Otro agente termina cuando ya estás en el sofá',
    lede: 'Emparejas el teléfono una vez, con un código QR. Después lees el esquema del boletín y lo apruebas sin levantarte.',
    beats: [
      { text: 'El escritorio muestra un código QR.', steps: ['qr'] },
      { text: 'El teléfono lo escanea y se empareja.', steps: ['camera', 'decide-pair'] },
      { text: 'Abres Otea en el teléfono.', steps: ['paired', 'decide-open', 'toca'] },
      {
        text: 'Apruebas el esquema y pasa a Redactar.',
        steps: ['decide-row', 'review', 'decide-approve', 'approved'],
      },
    ],
    stills: [
      'El código dura diez minutos.',
      'El teléfono recibe su propia clave.',
      'El esquema del agente.',
      'Aprobado, pasa a Redactar.',
    ],
    hint: 'Haz clic en el botón azul.',
    hintTouch: 'Toca el botón azul.',
    note: 'Funciona en la misma red que tu computadora. Fuera de casa, y para recibir avisos, está Tailscale, que es opcional.',
    replay: 'Ver otra vez',
    pause: 'Pausar la escena',
    resume: 'Reanudar la escena',
    frame:
      'El escritorio de Otea con su código QR de emparejamiento y, a su lado, un teléfono que se empareja, abre Otea y aprueba el esquema de una pieza.',
    stepsLabel: 'Pasos de la escena',
  },
  en: {
    title: 'Another agent finishes when you’re already on the sofa',
    lede: 'Pair your phone once, with a QR code. Then read the newsletter outline and approve it without getting up.',
    beats: [
      { text: 'The desk shows a QR code.', steps: ['qr'] },
      { text: 'The phone scans it and pairs.', steps: ['camera', 'decide-pair'] },
      { text: 'You open Otea on the phone.', steps: ['paired', 'decide-open', 'toca'] },
      {
        text: 'You approve the outline and it moves on to Write.',
        steps: ['decide-row', 'review', 'decide-approve', 'approved'],
      },
    ],
    stills: [
      'The code lasts ten minutes.',
      'The phone gets its own key.',
      'The agent’s outline.',
      'Approved, it moves on to Write.',
    ],
    hint: 'Click the blue button.',
    hintTouch: 'Tap the blue button.',
    note: 'It works on the same network as your computer. Tailscale is optional, for when you’re out and for notifications.',
    replay: 'Watch again',
    pause: 'Pause the scene',
    resume: 'Resume the scene',
    frame:
      'Otea’s desk with its pairing QR code and, beside it, a phone that pairs, opens Otea and approves the outline of a piece.',
    stepsLabel: 'Steps of the scene',
  },
};
