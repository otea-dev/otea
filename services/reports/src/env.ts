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
  // All in one transaction.
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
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
  // The panel (`/admin`): without its host and its key there is none.
  ADMIN_HOST?: string;
  // A secret of 32 bytes or more, over which the passkey challenges are signed.
  CHALLENGE_KEY?: string;
  LIMIT_SIGN_IN: Limiter;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
