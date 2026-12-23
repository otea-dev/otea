// The two rounds the review's code, prose and data views are looked at with (review-code.tsx): a
// diff of 100 files, a document, a table of 50 000 rows and a JSON. Made in the page, no files.

const STEMS = 'cart price order stock label search user session invoice coupon'.split(' ');

type File = { path: string; body: string };

const ts = (name: string, i: number, pct: number) => [
  `export function ${name}Total(items: Item[], rate = ${pct}) {`,
  '  let sum = 0;',
  '  for (const item of items) {',
  `    sum += item.price * item.qty; // ${i}`,
  '  }',
  '  return sum * (1 - rate / 100);',
  '}',
];

const py = (name: string, i: number) => [
  `def ${name}_total(items, rate=${i}):`,
  '    """Adds what is in the cart."""',
  '    total = sum(item.price * item.qty for item in items)',
  "    return total * (1 - rate / 100) if rate else total  # 'no rate'",
];

const css = (name: string, i: number) => [
  `.${name}-card {`,
  `  border-radius: ${8 + (i % 9)}px;`,
  '  padding: 12px 16px;',
  '  color: var(--ink);',
  '}',
];

const hunk = (at: number, ctx: string[], del: string[], add: string[]) =>
  `@@ -${at},${ctx.length + del.length} +${at},${ctx.length + add.length} @@\n${[
    ...ctx.slice(0, 2).map((l) => ` ${l}`),
    ...del.map((l) => `-${l}`),
    ...add.map((l) => `+${l}`),
    ...ctx.slice(2).map((l) => ` ${l}`),
  ].join('\n')}`;

const of = (path: string, body: string, head = ''): File => ({
  path,
  body: `diff --git a/${path} b/${path}\n${head}--- a/${path}\n+++ b/${path}\n${body}\n`,
});

function fileOf(i: number, round: number): File {
  const stem = STEMS[i % STEMS.length] ?? 'item';
  const changed = round === 2 && [1, 3, 9, 14, 30].includes(i);
  const extra = changed ? ' // second round' : '';
  if (i === 2)
    return of(
      'package-lock.json',
      hunk(
        3,
        ['{', '  "lockfileVersion": 3,'],
        Array.from({ length: 30 }, (_, k) => `    "node_modules/dep-${k}": "1.0.${k}",`),
        Array.from({ length: 30 }, (_, k) => `    "node_modules/dep-${k}": "1.1.${k}",`),
      ),
    );
  // A function that left one file and came back in another.
  const moved = [
    'export function formatPrice(value: number): string {',
    "  const fixed = value.toFixed(2).replace('.', ',');",
    "  return 'USD ' + fixed;",
    '}',
  ];
  if (i === 0)
    return of(
      'src/shop/format.ts',
      hunk(1, ['// Prices are kept in cents.', '', 'export const CENTS = 100;', ''], moved, []),
    );
  if (i === 1)
    return of(
      'src/shop/money.ts',
      hunk(
        1,
        ["import { CENTS } from './format.ts';", ''],
        [],
        [...moved, '', `export const sameMoney = (a: number, b: number) => a === b;${extra}`],
      ),
    );
  if (i === 4)
    return of(
      'src/styles/card.css',
      hunk(
        1,
        ['.card {', '  display: grid;', '}'],
        ['  border-radius: 12px;'],
        ['  border-radius: 20px;'],
      ),
      'similarity index 80%\nrename from src/styles/Card.css\nrename to src/styles/card.css\n',
    );
  const lang = i % 5 === 3 ? 'py' : i % 7 === 5 ? 'css' : 'ts';
  const name = `${stem}${i}`;
  const lines = lang === 'py' ? py(name, i) : lang === 'css' ? css(name, i) : ts(name, i, i % 20);
  const after = lines.map((l) =>
    l
      .replace(
        'sum += item.price * item.qty;',
        `sum += item.price * item.qty * (1 - item.off);${extra}`,
      )
      .replace('item.price * item.qty for', `round(item.price * item.qty, 2) for`)
      .replace(
        'padding: 12px 16px;',
        `padding: 14px 18px; /* ${changed ? 'second round' : 'room'} */`,
      ),
  );
  const same = lines.filter((l, k) => after[k] === l);
  const del = lines.filter((l, k) => after[k] !== l);
  const add = after.filter((l, k) => lines[k] !== l);
  const second = hunk(
    60 + i,
    ['', `// ${stem}: helpers`],
    [`const ${name}Limit = ${i};`],
    [`const ${name}Limit = ${i + 10};`, `const ${name}Label = '${stem} ${i}';`],
  );
  return of(`src/${stem}/${name}.${lang}`, `${hunk(10, same, del, add)}\n${second}`);
}

export function diffText(round: 1 | 2): string {
  const files = Array.from({ length: 99 }, (_, i) => fileOf(i, round));
  files.push(
    round === 2
      ? of(
          'src/shop/coupon.ts',
          hunk(1, [], [], ['export const COUPON = 0.1;', 'export const MAX_USES = 3;']),
          'new file mode 100644\n',
        )
      : fileOf(99, round),
  );
  return files.map((f) => f.body).join('');
}

export function proseText(round: 1 | 2): string {
  const two = round === 2;
  const sections = Array.from({ length: 24 }, (_, i) =>
    [
      `## ${i + 1}. ${STEMS[i % STEMS.length]}`,
      `The store keeps one record for each ${STEMS[i % STEMS.length]}. It is written when the person confirms and read again on every page.`,
    ].join('\n\n'),
  );
  return [
    '# Checkout guide',
    `Orders ${two ? 'under 40' : 'over 50'} euros ship for free. See [the rates](${two ? '/rates/2027' : '/rates/2026'}) before you change a price.`,
    '- Add the product to the cart\n- ' +
      (two ? 'Choose a delivery day and a time slot' : 'Choose a delivery day') +
      '\n- Pay with a card' +
      (two ? '\n- Get the receipt by mail' : ''),
    `| Region | Days | Price |\n|---|---|---|\n| North | 2 | 4 |\n| South | ${two ? 2 : 3} | 5 |\n| Islands | 6 | ${two ? 9 : 8} |`,
    `\`\`\`sh\nnpm run build\nnpm run ${two ? 'check' : 'test'}\n\`\`\``,
    two ? '' : 'We do not ship on holidays.',
    two
      ? '> A note: returns are free for 30 days, with the receipt.'
      : '> A note: returns are free for 15 days.',
    ...sections,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function tableText(round: 1 | 2, rows = 50_000): string {
  const two = round === 2;
  const out = ['id,product,category,price,stock,warehouse,updated'];
  for (let i = 1; i <= rows; i++) {
    if (two && i === 12) continue;
    const price = two && i % 250 === 3 ? (i % 90) + 12 : (i % 90) + 10;
    const stock = two && i % 4000 === 7 ? 0 : (i * 7) % 300;
    out.push(
      `${i},"${STEMS[i % STEMS.length]}, size ${i % 5}",c${i % 12},${price},${stock},W${i % 4},2026-12-${String(1 + (i % 28)).padStart(2, '0')}`,
    );
  }
  if (two) out.push('50001,new arrival,c1,25,10,W1,2026-12-22');
  return `${out.join('\n')}\n`;
}

export function jsonText(round: 1 | 2): string {
  const two = round === 2;
  return JSON.stringify(
    {
      store: { name: 'Brisa', locale: 'es-AR', open: true },
      shipping: {
        free_from: two ? 40 : 50,
        zones: two ? ['north', 'south', 'islands'] : ['north', 'south'],
      },
      payments: { card: true, ...(two ? { installments: 3 } : { cash: true }) },
      catalog: Array.from({ length: 400 }, (_, i) => ({
        id: i + 1,
        name: `${STEMS[i % STEMS.length]} ${i + 1}`,
        price: two && i === 5 ? 99 : (i % 90) + 10,
      })),
    },
    null,
    2,
  );
}
