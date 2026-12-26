// A real diagram the page drew badly: thirteen boxes in three zones, each with three details. As
// its agent first wrote it (`outline`: every detail a box of its own, hung by a line) and as it
// reads best (`detailed`: the details inside the box).

import type { DiagramFile } from './format.ts';

const ZONES = [
  { id: 'start', label: 'Empezar' },
  { id: 'learn', label: 'Aprender las cartas' },
  { id: 'read', label: 'Leer para alguien' },
];

const BOXES: [zone: string, label: string, details: string[]][] = [
  ['start', '01 · Metodología', ['Miro antes de leer', 'Cuaderno guiado', 'No hace falta un don']],
  [
    'start',
    '02 · El Sendero',
    ['Primeras lecturas con 22 cartas', 'Numeración igual a la web', 'Cada paso con su práctica'],
  ],
  [
    'learn',
    '03 · Los 4 Palos',
    ['Entrada más sencilla', 'Palos que se combinan', 'El palo que falta'],
  ],
  [
    'learn',
    '04 · Numerología',
    [
      'El porqué de cada número',
      'Mismo número, distinto palo',
      'La fórmula orienta, la escena decide',
    ],
  ],
  [
    'learn',
    '05 · 40 Menores',
    ['Antes, ahora y después', 'Cartas que se confunden', 'Elegir el sentido invertido'],
  ],
  ['learn', '06 · 16 Cortes', ['Sin sexo ni edad fijos', 'Persona o actitud', 'Dos cortes juntas']],
  [
    'learn',
    '07 · 22 Mayores',
    ['Tres filas contadas como historia', 'Parejas que se comparan', 'Sin miedo a la Muerte'],
  ],
  [
    'learn',
    '08 · Símbolos',
    ['Primero tu reacción', 'Agua, velo, nubes, animales', 'Un símbolo, dos sentidos'],
  ],
  [
    'read',
    '09 · Tiempos',
    ['Fijar el plazo antes', 'Tendencias, no fechas', 'Unificar los plazos'],
  ],
  [
    'read',
    '10 · La consulta',
    ['La decisión es de quien consulta', 'Preguntas sobre terceros', 'Abrir y cerrar la sesión'],
  ],
  [
    'read',
    '11 · 14 Tiradas',
    ['Cómo elegir tirada', 'Preparación y orden de lectura', 'Ejemplo completo'],
  ],
  [
    'read',
    '12 · Técnicas',
    ['Parejas neutras de elementos', 'Síntesis en 5 pasos', 'Casos con menos certeza'],
  ],
  [
    'read',
    '13 · Práctica',
    ['Rutina para una carta nueva', 'Visualizaciones guiadas', 'Hoja de repaso imprimible'],
  ],
];

const head = (i: number) => `s${String(i + 1).padStart(2, '0')}`;

export const detailed: DiagramFile = {
  format: 1,
  zones: ZONES,
  nodes: BOXES.map(([zone, label, details], i) => ({
    id: head(i),
    label,
    zone,
    kind: 'other',
    description: details.map((d) => `• ${d}`).join('\n'),
  })),
  edges: [],
};

export const outline: DiagramFile = {
  format: 1,
  zones: ZONES,
  nodes: [
    ...BOXES.map(([zone, label], i) => ({ id: head(i), label, zone, kind: 'other' })),
    ...BOXES.flatMap(([, , details], i) =>
      details.map((d, j) => ({ id: `${head(i)}-${j}`, label: `+ ${d}`, kind: 'other' })),
    ),
  ],
  edges: BOXES.flatMap(([, , details], i) =>
    details.map((_, j) => ({ id: `${head(i)}>${j}`, from: head(i), to: `${head(i)}-${j}` })),
  ),
};
