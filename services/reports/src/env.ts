// The bindings of wrangler.jsonc, only as much of each as is used: the service needs no
// Cloudflare types to be checked or tested.

export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Database {
  prepare(sql: string): Statement;
}

export interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: Database;
  LIMIT_ADDRESS: Limiter;
  LIMIT_INVITATION: Limiter;
  GITHUB_REPO: string;
  GITHUB_BRANCH: string;
  GITHUB_APP_ID: string;
  GITHUB_INSTALLATION_ID: string;
  GITHUB_PRIVATE_KEY: string;
  // The panel (`/admin`): with any of these four missing there is none.
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAIL?: string;
  ADMIN_HOST?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
