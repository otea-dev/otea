// The speech models on this computer, in the Otea home (<home>/voice). They are downloaded, checked
// and read by the page's own code (ui/src/voice/store.ts), which keeps its parts in a browser cache:
// here that cache is a folder, one file per part, so the pinned hashes, the resume of a stopped
// download and the check of every part before it is used are the same. Nothing but the models is
// ever written there.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MODELS, type ModelId } from '../../ui/src/voice/catalog.ts';
import { download, held, remove } from '../../ui/src/voice/store.ts';
import type { VoiceModels } from './voice-computer.ts';

// https://huggingface.co/<owner>/<repo>/resolve/<revision>/<file>?otea-part=<n>
const KEY =
  /^https:\/\/huggingface\.co\/([\w.-]+)\/([\w.-]+)\/resolve\/([0-9a-f]+)\/([\w./-]+)\?otea-part=(\d+)$/;
const PART_FILE = /^(.+)\.(\d+)$/;

function pathOf(dir: string, key: string): string {
  const [, owner = '', repo = '', revision = '', file = '', part = ''] = KEY.exec(key) ?? [];
  if (!owner || [owner, repo].some((name) => /^\.+$/.test(name))) {
    throw new Error(`not a part of a model: ${key}`);
  }
  return join(dir, owner, repo, revision, `${encodeURIComponent(file)}.${part}`);
}

function keyOf(relative: string): string | undefined {
  const [owner, repo, revision, name, ...more] = relative.split(/[\\/]/);
  const [, file, part] = PART_FILE.exec(name ?? '') ?? [];
  if (!file || more.length > 0) return undefined;
  const path = decodeURIComponent(file);
  return `https://huggingface.co/${owner}/${repo}/resolve/${revision}/${path}?otea-part=${part}`;
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

export function diskCache(dir: string): CacheStorage {
  const cache = {
    async keys() {
      try {
        const files = await readdir(dir, { recursive: true });
        return files.flatMap((file) => {
          const url = keyOf(file);
          return url ? [{ url }] : [];
        });
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
    async match(key: string) {
      try {
        return new Response(new Uint8Array(await readFile(pathOf(dir, key))));
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    // Whole or not there: a part is written aside and moved into place.
    async put(key: string, response: Response) {
      const path = pathOf(dir, key);
      const aside = `${path}.${process.pid}.tmp`;
      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(aside, new Uint8Array(await response.arrayBuffer()));
        await rename(aside, path);
      } catch (error) {
        await rm(aside, { force: true });
        if ((error as NodeJS.ErrnoException).code !== 'ENOSPC') throw error;
        throw new DOMException('no room for the model', 'QuotaExceededError');
      }
    },
    async delete(key: string) {
      await rm(pathOf(dir, key), { force: true });
      return true;
    },
  };
  return { open: async () => cache } as unknown as CacheStorage;
}

export function diskModels(dir: string, get: typeof fetch = fetch): VoiceModels {
  const store = diskCache(dir);
  return {
    held: (model: ModelId) => held(MODELS[model], store),
    download: (model, { signal, onProgress }) =>
      download(MODELS[model], {
        caches: store,
        fetch: get,
        ...(signal ? { signal } : {}),
        ...(onProgress ? { onProgress } : {}),
      }),
    async remove(model) {
      await remove(MODELS[model], store);
      // Its folders too, with any part left half written.
      await rm(join(dir, ...MODELS[model].repo.split('/')), { recursive: true, force: true });
    },
  };
}
