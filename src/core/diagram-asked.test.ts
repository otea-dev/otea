import { describe, expect, it } from 'vitest';
import { asksForDiagram, namesDiagram } from './diagram-asked.ts';

describe('words that ask for a diagram', () => {
  it.each([
    'Un diagrama con las 13 secciones y lo que se sumaría en cada una',
    'DIAGRAMA DE FLUJO del alta.',
    'Haz el organigrama',
    'quiero un flujograma, por favor',
    'un mapa  mental de la idea',
    'Mapa conceptual',
    'Draw a Flow chart of it.',
    'a mind map: what goes where',
    'the org chart',
    'two diagrams',
  ])('asks: %s', (text) => expect(asksForDiagram([text])).toBe(true));

  it.each([
    'El esquema de la base de datos',
    'Fix `diagram` in the parser',
    'the file src/core/diagram.ts fails',
    'see orders.diagram.json',
    'rename diagram-layout and the diagram_style key',
    'read https://example.com/diagram/1',
    '```\nflowchart LR\n```',
    'diagramación de la revista',
  ])('does not ask: %s', (text) => expect(asksForDiagram([text])).toBe(false));

  it('reads a picture by its file name or its caption', () => {
    expect(namesDiagram('diagrama.png')).toBe(true);
    expect(namesDiagram('secciones_diagrama-v2.png')).toBe(true);
    expect(namesDiagram('captura.png', 'Diagrama de las secciones')).toBe(true);
    expect(namesDiagram('captura.png', 'node shot.mjs src/diagram.ts')).toBe(false);
    expect(namesDiagram('portada.png')).toBe(false);
  });
});
