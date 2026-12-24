// The diagram of «how it works»: the figure draws it and the file beside it is written from the same
// objects, so the two cannot disagree. Before the change the person asks for, and after it.

export type Lang = 'es' | 'en';
type Item = { id: string; [field: string]: string };
type File = { format: 1; title: string; nodes: Item[]; edges: Item[] };
export type Line = { text: string; mark?: 'added' | 'changed' | undefined };
type Places = Record<string, { x: number; y: number }>;

const WORDS = {
  es: {
    title: 'Pedido en línea',
    buyer: 'Quien compra',
    shop: 'Tienda',
    orders: 'Pedidos',
    pay: 'Cobros',
    bank: 'Banco',
    retry: 'Reintentos',
    buys: 'compra',
    sends: 'envía',
    charges: 'cobra',
    checks: 'valida',
    queues: 'encola',
    retries: 'reintenta',
  },
  en: {
    title: 'Online order',
    buyer: 'Buyer',
    shop: 'Shop',
    orders: 'Orders',
    pay: 'Payments',
    bank: 'Bank',
    retry: 'Retries',
    buys: 'buys',
    sends: 'sends',
    charges: 'charges',
    checks: 'checks',
    queues: 'queues',
    retries: 'retries',
  },
};

export const FILE = { es: 'pedido.diagram.json', en: 'order.diagram.json' };

const node = (id: string, label: string, kind: string): Item => ({ id, label, kind });
const edge = (id: string, from: string, to: string, label: string): Item => ({
  id,
  from,
  to,
  label,
});

export function exampleOf(lang: Lang): { before: File; after: File } {
  const w = WORDS[lang];
  const nodes = [
    node('buyer', w.buyer, 'person'),
    node('shop', w.shop, 'client'),
    node('orders', w.orders, 'service'),
    node('pay', w.pay, 'service'),
    node('bank', w.bank, 'external'),
  ];
  const edges = [
    edge('e1', 'buyer', 'shop', w.buys),
    edge('e2', 'shop', 'orders', w.sends),
    edge('e3', 'orders', 'pay', w.charges),
    edge('e4', 'pay', 'bank', w.checks),
  ];
  const before: File = { format: 1, title: w.title, nodes, edges };
  const after: File = {
    ...before,
    nodes: [...nodes, node('retry', w.retry, 'queue')],
    edges: [
      ...edges.slice(0, 3),
      edge('e4', 'pay', 'retry', w.queues),
      edge('e5', 'retry', 'bank', w.retries),
    ],
  };
  return { before, after };
}

// Where the boxes stand: as first drawn, once the person moves the bank, and with the new queue in
// the room the bank left.
const FIRST: Places = {
  buyer: { x: 0, y: 0 },
  shop: { x: 276, y: 0 },
  orders: { x: 276, y: 145 },
  pay: { x: 276, y: 290 },
  bank: { x: 0, y: 290 },
};
export const PLACES: Places[] = [
  FIRST,
  { ...FIRST, bank: { x: 0, y: 145 } },
  { ...FIRST, bank: { x: 0, y: 145 }, retry: { x: 0, y: 290 } },
];

export const ROUTES = [
  ['buyer', 'shop', 'orders', 'pay', 'bank'],
  ['buyer', 'shop', 'orders', 'pay', 'bank'],
  ['buyer', 'shop', 'orders', 'pay', 'retry', 'bank'],
];

// The file as text, one box or arrow to a line; a line that is new or changed says so.
export function linesOf(doc: File, was?: File): Line[] {
  const row = (o: Item) =>
    `{ ${Object.entries(o)
      .map(([k, v]) => `"${k}": ${JSON.stringify(v)}`)
      .join(', ')} }`;
  const markOf = (o: Item, list: Item[] | undefined): Line['mark'] => {
    if (!list) return undefined;
    const old = list.find((x) => x.id === o.id);
    if (!old) return 'added';
    return JSON.stringify(old) === JSON.stringify(o) ? undefined : 'changed';
  };
  const group = (name: string, list: Item[], old: Item[] | undefined, last: boolean): Line[] => [
    { text: `  "${name}": [` },
    ...list.map((o, i) => ({
      text: `    ${row(o)}${i < list.length - 1 ? ',' : ''}`,
      mark: markOf(o, old),
    })),
    { text: `  ]${last ? '' : ','}` },
  ];
  return [
    { text: '{' },
    { text: '  "format": 1,' },
    { text: `  "title": ${JSON.stringify(doc.title)},` },
    ...group('nodes', doc.nodes, was?.nodes, false),
    ...group('edges', doc.edges, was?.edges, true),
    { text: '}' },
  ];
}
