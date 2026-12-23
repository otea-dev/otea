// The page's dictation code that this computer's transcriber runs too (ui/src/voice: store.ts,
// engine.ts) names a few browser types. The root type check has no DOM library, so they are said
// here, as little of them as that code uses; the UI's own check has the real ones.
type Transferable = ArrayBufferLike;

interface ErrorEvent {
  readonly message: string;
}

interface Cache {
  keys(): Promise<readonly { readonly url: string }[]>;
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
}

interface CacheStorage {
  open(name: string): Promise<Cache>;
}

declare const caches: CacheStorage;

interface RequestInit {
  cache?: 'no-store';
}
