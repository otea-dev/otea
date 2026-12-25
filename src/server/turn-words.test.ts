import { describe, expect, it } from 'vitest';
import { announces } from './turn-words.ts';

// Which line, said before a command, is only what the assistant is about to do: that one alone
// leaves the answer. Words lost are worse than a line too many, so in doubt it stays.
describe('a line said before a command', () => {
  it.each([
    'Voy a mirar si ya hay algo sobre el cartel en Pendientes para no duplicarlo, y luego lo creo.',
    'Voy a mirar la cola.',
    'Vamos a ver qué hay.',
    'Miro la lista.',
    'Reviso el tablero.',
    'Busco el archivo.',
    'Veo qué hay en la cola.',
    'Leo las notas.',
    'Abro la página.',
    'Ahora miro la cola.',
    'Primero miro si ya existe.',
    'Déjame mirar.',
    'I will look at the board.',
    'I’ll check the queue.',
    "I'm going to read the file.",
    'Let me check.',
    'Checking the queue.',
    'Looking at the board.',
    'Now I’ll check the queue.',
    'Now I check the queue.',
    'First I will read the notes.',
    'Lo apunto en Pendientes, con cómo validarlo.',
    'Lo pongo en Pendientes, con cómo validarlo.',
    'Te lo miro.',
    'Voy a mirar en qué punto está CAM-30 y quién lo tiene.',
    'Ahora voy a revisar CAM-30.',
    'I’ll check where CAM-30 stands.',
    'Let me look at CAM-30 and PEN-2.',
  ])('leaves the answer: %s', (line) => {
    expect(announces(line)).toBe(true);
  });

  it.each([
    'Sí, la búsqueda ya ignora los acentos.',
    'El cambio es de ayer.',
    'No hay nada repetido, así que lo creo en Pendientes.',
    'No trata de eso, así que creo el pedido del botón.',
    'El salto de línea cortó el comando; lo repito desde Bash.',
    'Miro primero si PEN-2, el único que no he visto, ya trata del botón de guardar.',
    'Voy a mirar CAM-30, que lo tiene lira.',
    'Voy a poner CAM-30 en cola.',
    'I’ll drop CAM-30.',
    'Veo que la búsqueda ignora los acentos.',
    'Veo dos cosas pendientes.',
    'Voy a ser claro: la búsqueda no los ignora.',
    'Voy a mirarlo. La búsqueda ignora los acentos.',
    'Voy a preguntarte: ¿cuál prefieres?',
    'Reviso hecho: nada falta.',
    'Déjame saber cuál prefieres.',
    'Let me know which you prefer.',
    'I will not delete it.',
    'Yes, it does.',
    'Looks good.',
    'Checking is not needed here. Nothing changed.',
    'I added it to the queue.',
    'Lo creo posible.',
    'Lo tiene bea.',
    'Oui, je regarde.',
    'Ich sehe nach.',
  ])('stays in the answer: %s', (line) => {
    expect(announces(line)).toBe(false);
  });
});
