// The diagrams the prototype of the looks opens with: a small payment (with a second round), a
// diagram of a real size (40 boxes, 60 arrows) and one that shows every shape with long names.
// Each goes through Otea's own reader and comparison, as a hand-in does.

import {
  compareDiagrams,
  type DiagramChange,
  type DiagramDoc,
  readDiagramDoc,
} from '../../src/core/diagram.ts';

type Extra = Record<string, unknown>;

const box = (id: string, label: string, kind?: string, zone?: string, more: Extra = {}) => ({
  id,
  label,
  kind,
  zone,
  ...more,
});
const link = (id: string, from: string, to: string, label?: string, style = 'sync') => ({
  id,
  from,
  to,
  label,
  style,
});

function read(source: object): DiagramDoc {
  const got = readDiagramDoc(JSON.stringify(source), 'x.diagram.json');
  if (!got.ok) throw new Error(got.why);
  return got.doc;
}

const zones = [
  { id: 'cliente', label: 'Cliente' },
  { id: 'tienda', label: 'Tienda' },
  { id: 'datos', label: 'Datos' },
];

const small = {
  format: 1,
  title: 'Cobro de un pedido',
  zones,
  nodes: [
    box('app', 'App de la tienda', 'client', 'cliente'),
    box('api', 'API de pedidos', 'service', 'tienda', {
      description: 'Toma el pedido y pide el cobro.',
      files: ['src/api/pedidos.ts'],
    }),
    box('cobros', 'Cobros', 'service', 'tienda'),
    box('aprobado', '¿Pago aprobado?', 'service', 'tienda', { shape: 'diamond' }),
    box('avisos', 'Avisos por correo', 'worker', 'tienda'),
    box('pedidos', 'Pedidos', 'store', 'datos'),
    box('pasarela', 'Pasarela de pago', 'external'),
  ],
  edges: [
    link('e1', 'app', 'api', 'envía el pedido'),
    link('e2', 'api', 'pedidos', 'guarda'),
    link('e3', 'api', 'cobros', 'pide el cobro'),
    link('e4', 'cobros', 'pasarela', 'cobra', 'secret'),
    link('e8', 'cobros', 'aprobado', 'respuesta'),
    link('e5', 'aprobado', 'avisos', 'sí', 'async'),
  ],
};

const smallNext = {
  ...small,
  nodes: [
    ...small.nodes.map((n) => (n.id === 'pedidos' ? { ...n, label: 'Base de pedidos' } : n)),
    box('cola', 'Cola de avisos', 'queue', 'tienda'),
  ],
  edges: [
    ...small.edges.filter((e) => e.id !== 'e5'),
    link('e6', 'aprobado', 'cola', 'sí', 'async'),
    link('e7', 'cola', 'avisos', 'de a uno', 'async'),
  ],
};

// 40 boxes in 6 zones and 60 arrows, the same every run.
function large() {
  const groups: [string, string, string, string[]][] = [
    ['web', 'Web', 'client', ['Tienda web', 'App móvil', 'Panel', 'Mostrador', 'Kiosco']],
    [
      'entrada',
      'Entrada',
      'service',
      ['Puerta de enlace', 'Sesiones', 'Límites', 'Búsqueda', 'Catálogo', 'Precios'],
    ],
    [
      'compra',
      'Compra',
      'service',
      [
        'Carrito',
        'Pedidos',
        'Cupones',
        'Stock',
        'Envíos',
        'Devoluciones',
        'Facturas',
        'Impuestos',
        'Reservas',
      ],
    ],
    [
      'pagos',
      'Pagos',
      'service',
      ['Cobros', 'Reembolsos', 'Antifraude', 'Conciliación', 'Billetera', 'Cuotas', 'Comisiones'],
    ],
    [
      'datos',
      'Datos',
      'store',
      [
        'Base de pedidos',
        'Base de clientes',
        'Base de pagos',
        'Caché',
        'Índice de búsqueda',
        'Archivo',
      ],
    ],
    [
      'avisos',
      'Avisos',
      'worker',
      ['Cola de avisos', 'Correo', 'Mensajes', 'Notificaciones', 'Plantillas', 'Reintentos'],
    ],
  ];
  const nodes = groups.flatMap(([zone, , kind, names]) =>
    names.map((name, i) => box(`${zone}${i + 1}`, name, kind, zone)),
  );
  nodes.push(box('banco', 'Banco', 'external'));
  let seed = 7;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const words = ['pide', 'guarda', 'lee', 'avisa', 'consulta', 'envía'];
  const edges: ReturnType<typeof link>[] = [];
  const joined = new Set<string>();
  const join = (from: string, to: string) => {
    if (from === to || joined.has(`${from}>${to}`) || joined.has(`${to}>${from}`)) return;
    joined.add(`${from}>${to}`);
    const n = edges.length + 1;
    edges.push(link(`a${n}`, from, to, n % 3 === 0 ? words[pick(words.length)] : undefined));
  };
  const id = (i: number) => nodes[i]?.id ?? 'banco';
  nodes.slice(1).forEach((n, i) => {
    join(id(Math.max(0, i - pick(7))), n.id);
  });
  while (edges.length < 60) {
    const a = pick(nodes.length - 1);
    join(id(a), id(Math.min(nodes.length - 1, a + 1 + pick(9))));
  }
  return {
    format: 1,
    title: 'La tienda entera',
    zones: groups.map(([zone, label]) => ({ id: zone, label })),
    nodes,
    edges,
  };
}

// Every shape once, two of the names as long as they come.
const shapes = {
  format: 1,
  title: 'Todas las formas',
  nodes: [
    box('rect', 'Rectángulo', 'service', undefined, { shape: 'rect' }),
    box('rounded', 'Avisos por correo y mensajes de texto', 'worker', undefined, {
      shape: 'rounded',
    }),
    box('pill', 'Inicio del pedido', 'person', undefined, { shape: 'pill' }),
    box('diamond', '¿Hay stock en el depósito central?', 'service', undefined, {
      shape: 'diamond',
    }),
    box('ellipse', 'Conciliación de fin de mes', 'schedule', undefined, { shape: 'ellipse' }),
    box('hexagon', 'Antifraude de pagos internacionales', 'security', undefined, {
      shape: 'hexagon',
    }),
    box('drum', 'Base de clientes y proveedores', 'store', undefined, { shape: 'drum' }),
    box('queue', 'Cola de reintentos', 'queue', undefined, { shape: 'queue' }),
    box('document', 'Factura electrónica firmada', 'files', undefined, { shape: 'document' }),
    box('note', 'Falta decidir quién reintenta', undefined, undefined, { shape: 'note' }),
  ],
  edges: [
    link('s1', 'pill', 'rect'),
    link('s2', 'rect', 'diamond', 'consulta'),
    link('s3', 'diamond', 'rounded', 'sí', 'async'),
    link('s4', 'diamond', 'note', 'no'),
    link('s5', 'rect', 'hexagon', 'revisa', 'secret'),
    link('s6', 'hexagon', 'drum', 'lee'),
    link('s7', 'rounded', 'queue', 'encola', 'async'),
    link('s8', 'queue', 'ellipse'),
    link('s9', 'ellipse', 'document', 'genera'),
    link('s10', 'drum', 'document'),
  ],
};

export type Sample = {
  id: 'cobro' | 'ronda' | 'grande' | 'formas';
  name: string;
  doc: DiagramDoc;
  was?: DiagramDoc;
  changes?: DiagramChange[];
};

const first = read(small);
const second = read(smallNext);

export const SAMPLES: readonly Sample[] = [
  { id: 'cobro', name: 'El cobro', doc: first },
  {
    id: 'ronda',
    name: 'Segunda ronda',
    doc: second,
    was: first,
    changes: compareDiagrams(first, second),
  },
  { id: 'grande', name: '40 cajas', doc: read(large()) },
  { id: 'formas', name: 'Las formas', doc: read(shapes) },
];
