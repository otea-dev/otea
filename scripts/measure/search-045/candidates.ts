// The candidates of the measurements, by name: <model folder>@<how>. "today" is the bench's own
// embed.ts as it was measured; "web" and "node" are lean.ts on the WebAssembly runtime or on
// onnxruntime-node (installed apart, its folder in ORT_NODE). THREADS is 2 unless said, and
// SESSION is added to the session's options (JSON).
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { loadEmbedder, MODELS } from './embed.ts';
import { type Embedder, load } from './lean.ts';

export async function candidate(models: string, name: string): Promise<Embedder> {
  const [folder = '', how = 'web'] = name.split('@');
  if (how === 'today') return loadEmbedder(models, folder);
  const kind = folder.startsWith('minilm')
    ? 'minilm-l12'
    : folder.startsWith('granite')
      ? 'granite-97m'
      : 'e5-small';
  const spec = MODELS[kind] as (typeof MODELS)[string];
  const native = how === 'node';
  return load(join(models, folder), {
    ...spec,
    threads: Number(process.env.THREADS ?? 2),
    session: JSON.parse(process.env.SESSION ?? '{}'),
    ...(native
      ? {
          ort: createRequire(join(process.env.ORT_NODE ?? '', 'package.json'))('onnxruntime-node'),
        }
      : {}),
  });
}
