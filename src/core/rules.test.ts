import { describe, expect, it } from 'vitest';
import { fitRules, type Rule, rulesSection, ruleTouches } from './rules.ts';

const topic = (...topics: string[]) =>
  ({ where: { kind: 'topics', topics } }) as Pick<Rule, 'where'> as Rule;
const touches = (topics: string, words: string) =>
  ruleTouches(topic(...topics.split(',')), { collection: 'c', words: `${words}\nChanges` });

describe('which topic rules a task says', () => {
  it.each([
    ['country', 'List of countries in the form'],
    ['dependency', 'Update dependencies'],
    ['luz', 'Las luces del tema oscuro'],
    ['translate', 'Add a translation of the menu'],
    ['prueba', 'Probar el pago con tarjeta'],
    ['diseño', 'Rediseñar la página de inicio'],
    ['traducción', 'Traducir el menú'],
    ['style', 'Restyle the header'],
    ['deploy', 'Deployment script for staging'],
    ['document', 'Documentation of the API'],
    ['test', 'Testing the checkout flow'],
    ['checkout', 'Fix check-out page'],
    ['login', 'The log in screen is blank'],
    ['envío', 'Calcular el costo de ENVIO'],
    ['PR', 'Open the PRs smaller'],
    ['mes', 'El resumen de los meses'],
    ['release notes', 'Write the notes of the release'],
  ])('"%s" is said by "%s"', (topics, words) => {
    expect(touches(topics, words)).toBe(true);
  });

  it.each([
    ['test', 'Show the testimonials of customers'],
    ['form', 'Format the dates'],
    ['log', 'Add a login page'],
    ['car', 'The cart is empty after reload'],
    ['pan', 'The settings panel'],
    ['mes', 'Arreglar el mensaje de error'],
    ['cart', 'Carta de bienvenida a clientes'],
    ['de', 'Cambiar el color de la portada'],
    ['the', 'Fix the header'],
    ['no', 'El total no se ve'],
    ['release notes', 'Release the lock on save'],
    ['home page', 'The About page is slow'],
  ])('"%s" is not said by "%s"', (topics, words) => {
    expect(touches(topics, words)).toBe(false);
  });
});

describe('what of the rules fits in next', () => {
  const given = (ref: string) => ({ ref, text: `${ref} ${'x'.repeat(190)}`, assistant: false });
  const many = (letter: string, n: number) =>
    Array.from({ length: n }, (_, at) => given(`${letter}${at + 1}`));

  it('keeps whole rules within about 900 tokens, the project’s own first', () => {
    const fitted = fitRules({
      general: many('g', 30),
      project: many('p', 30),
      maybe: [{ ...given('p31'), topics: ['logo'] }],
      left: 2,
    });
    const text = rulesSection(fitted).join('\n');

    expect(text.length).toBeLessThanOrEqual(3600);
    expect(fitted.project.length).toBeGreaterThan(5);
    expect(fitted.general).toEqual([]);
    const shown = fitted.project.length + fitted.general.length + (fitted.maybe?.length ?? 0);
    expect(fitted.left).toBe(2 + 61 - shown);
    expect(text).toContain(`${fitted.left} more rules not shown here: otea rules --all`);
    for (const rule of fitted.project) expect(text).toContain(rule.text);
  });

  it('shows an unmatched topic rule for the agent to judge', () => {
    const text = rulesSection(
      fitRules({
        general: [],
        project: [],
        maybe: [{ ref: 'p1', text: 'Dos decimales', assistant: false, topics: ['dinero'] }],
        left: 0,
      }),
    ).join('\n');

    expect(text).toContain('Only if your task touches it:\n    - [dinero] Dos decimales');
  });
});
