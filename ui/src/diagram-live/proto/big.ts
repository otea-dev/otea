// A generated diagram of 200 boxes in eight zones, the same every time, and a second round of it.

import type { DiagramEdge, DiagramFile, DiagramNode } from '../format.ts';

const AREAS = [
  ['ventas', 'Ventas', ['pedidos', 'carritos', 'cupones', 'precios', 'devoluciones']],
  ['catalogo', 'Catálogo', ['productos', 'categorías', 'fotos', 'reseñas', 'stock']],
  ['pagos', 'Pagos', ['cobros', 'reintegros', 'facturas', 'impuestos', 'conciliación']],
  ['logistica', 'Logística', ['envíos', 'depósitos', 'rutas', 'retiros', 'etiquetas']],
  ['cuentas', 'Cuentas', ['usuarios', 'sesiones', 'permisos', 'direcciones', 'consentimientos']],
  ['marketing', 'Marketing', ['campañas', 'correos', 'segmentos', 'referidos', 'avisos']],
  ['soporte', 'Soporte', ['reclamos', 'chats', 'garantías', 'encuestas', 'ayuda']],
  ['datos', 'Datos', ['eventos', 'informes', 'métricas', 'auditoría', 'exportes']],
] as const;

const SHAPES = [
  ['client', 'Portal de'],
  ['service', 'API de'],
  ['service', 'Servicio de'],
  ['queue', 'Cola de'],
  ['worker', 'Proceso de'],
  ['store', 'Base de'],
] as const;

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

function build(): DiagramFile {
  const rnd = seeded(11);
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const link = (from: string, to: string, label: string, style: DiagramEdge['style']) => {
    const id = `${from}-${to}`;
    if (from !== to && !edges.some((e) => e.id === id))
      edges.push({ id, from, to, label, ...(style ? { style } : {}) });
  };
  AREAS.forEach(([zone, , things], z) => {
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) {
      const [kind, word] =
        i === 0 ? SHAPES[0] : (SHAPES[1 + ((i + z) % 5)] as (typeof SHAPES)[number]);
      const thing = things[i % things.length] as string;
      const id = `${zone}-${i}`;
      // The same word and thing come round again: numbered, so no two boxes share a name.
      const name = `${word} ${thing}`;
      const seen = nodes.filter((n) => n.zone === zone && n.label.startsWith(name)).length;
      nodes.push({
        id,
        label: seen ? `${name} ${seen + 1}` : name,
        kind,
        zone,
        description: `Parte de ${thing} en el área.`,
        files: [`services/${zone}/${id}/`],
      });
      // Tree-like inside the zone: a few levels deep.
      if (i > 0) {
        const parent = ids[Math.floor(((i - 1) / 3) * (0.6 + rnd() * 0.4))] as string;
        link(parent, id, kind === 'queue' ? 'encola' : 'pide', kind === 'queue' ? 'async' : 'sync');
      }
      ids.push(id);
    }
  });
  for (let k = 0; k < 14; k++) {
    const a = Math.floor(rnd() * 8);
    const b = (a + 1 + Math.floor(rnd() * 2)) % 8;
    link(
      `${AREAS[a]?.[0]}-${18 + Math.floor(rnd() * 7)}`,
      `${AREAS[b]?.[0]}-${1 + Math.floor(rnd() * 3)}`,
      'publica',
      'async',
    );
  }
  return {
    format: 1,
    title: 'Todos los servicios',
    zones: AREAS.map(([id, label]) => ({ id, label })),
    nodes,
    edges,
  };
}

export const big1 = build();

const gone = new Set(['ventas-22', 'pagos-23', 'soporte-24', 'datos-21', 'catalogo-20']);
const renamed = new Set(['ventas-3', 'pagos-4', 'logistica-7', 'cuentas-9', 'marketing-12']);
const added: DiagramNode[] = ['ventas', 'pagos', 'logistica', 'cuentas', 'datos'].map((zone) => ({
  id: `${zone}-n`,
  label: `Proceso nuevo de ${zone}`,
  kind: 'worker',
  zone,
}));

export const big2: DiagramFile = {
  ...big1,
  nodes: [
    ...big1.nodes
      .filter((n) => !gone.has(n.id))
      .map((n) => (renamed.has(n.id) ? { ...n, label: `${n.label} (v2)` } : n)),
    ...added,
  ],
  edges: [
    ...big1.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)),
    ...added.map((n) => ({
      id: `${n.zone}-2-${n.id}`,
      from: `${n.zone}-2`,
      to: n.id,
      label: 'entrega',
      style: 'async' as const,
    })),
  ],
};
