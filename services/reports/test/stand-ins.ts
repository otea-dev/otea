// What the worker stands on, in memory: D1 over node:sqlite with the real migration, the two
// limiters, and a GitHub that keeps files and issues and checks the App's signature.

import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Database, Env, Statement } from '../src/env.ts';
import type { IssueState } from '../src/github.ts';

export const REPO = 'someone/inbox';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  // What GitHub hands out.
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

export function database() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  // Statements that fail once when their text holds this.
  const failing: string[] = [];
  const statement = (sql: string, values: (string | number | null)[]): Statement => {
    // A statement takes a turn of the loop, as one that goes to a database does: requests at once
    // interleave between their statements.
    const guard = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      const at = failing.findIndex((part) => sql.includes(part));
      if (at >= 0) {
        failing.splice(at, 1);
        throw new Error('D1_ERROR');
      }
    };
    return {
      bind: (...more) => statement(sql, more),
      first: async <T>() => {
        await guard();
        return (sqlite.prepare(sql).get(...values) as T | undefined) ?? null;
      },
      all: async <T>() => {
        await guard();
        return { results: sqlite.prepare(sql).all(...values) as T[] };
      },
      run: async () => {
        await guard();
        return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } };
      },
    };
  };
  const db: Database = { prepare: (sql) => statement(sql, []) };
  return { db, sqlite, failing };
}

export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  state: 'OPEN' | 'CLOSED';
  stateReason: string | null;
  milestone: string | null;
  comments: string[];
}

// `picture`, `second-picture`, `issue`: refused with nothing done. `issue-lost`: done, and the
// answer never comes.
export type Fault =
  | 'token'
  | 'picture'
  | 'second-picture'
  | 'issue'
  | 'issue-lost'
  | 'states'
  | 'label'
  | 'comment'
  | 'add-label'
  | 'update'
  | 'update-lost';

export function fakeGitHub() {
  const files = new Map<string, Buffer>();
  const issues: FakeIssue[] = [];
  const faults: Fault[] = [];
  const calls: string[] = [];
  // Every label there is, with its colour.
  const colours = new Map<string, string>();
  const tokenRequests: unknown[] = [];
  // Whether the schema has dropped `enableDuplicate`, as GitHub says it will.
  const schema = { argumentGone: false };
  const fault = (name: Fault) => {
    const at = faults.indexOf(name);
    if (at >= 0) faults.splice(at, 1);
    return at >= 0;
  };
  const reply = (status: number, body: unknown = {}) =>
    new Response(JSON.stringify(body), { status });

  // With a message here, every request fails with it, as a network that is down; with `from`, the
  // network goes down at the first request whose path ends so.
  const broken = { message: '', from: '' };
  // The GraphQL queries asked.
  const queries: string[] = [];

  async function send(url: string, init: RequestInit): Promise<Response> {
    const { pathname, searchParams } = new URL(url);
    if (broken.from && pathname.endsWith(broken.from)) broken.message = 'connection reset';
    if (broken.message) throw new Error(broken.message);
    const method = init.method ?? 'GET';
    calls.push(`${method} ${pathname}`);
    const auth = new Headers(init.headers).get('authorization')?.slice(7) ?? '';

    if (pathname === '/app/installations/7/access_tokens') {
      const [head, claims, signature] = auth.split('.');
      const signed = verify(
        'sha256',
        Buffer.from(`${head}.${claims}`),
        publicKey,
        Buffer.from(signature ?? '', 'base64url'),
      );
      if (fault('token') || !signed) return reply(500);
      tokenRequests.push(JSON.parse(init.body as string));
      return reply(201, {
        token: 'installation-token',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }
    if (auth !== 'installation-token') return reply(401);

    const file = pathname.split(`/repos/${REPO}/contents/`)[1];
    if (file) {
      if (method === 'GET') {
        const raw = new Headers(init.headers).get('accept') === 'application/vnd.github.raw+json';
        const held = files.get(file);
        if (raw && held) return new Response(new Uint8Array(held));
        return reply(held ? 200 : 404);
      }
      if (fault('picture')) return reply(502);
      if (/-2\.\w+$/.test(file) && fault('second-picture')) return reply(502);
      if (files.has(file)) return reply(422);
      const { content } = JSON.parse(init.body as string) as { content: string };
      files.set(file, Buffer.from(content, 'base64'));
      return reply(201);
    }
    if (pathname === `/repos/${REPO}/issues` && method === 'POST') {
      if (fault('issue')) return reply(403, { message: 'a detail of GitHub' });
      const given = JSON.parse(init.body as string) as Pick<FakeIssue, 'title' | 'body' | 'labels'>;
      issues.push({
        ...given,
        number: issues.length + 1,
        state: 'OPEN',
        stateReason: null,
        milestone: null,
        comments: [],
      });
      if (fault('issue-lost')) throw new TypeError('connection reset');
      for (const name of given.labels) if (!colours.has(name)) colours.set(name, 'ededed');
      const labels = given.labels.map((name) => ({ name, color: colours.get(name) }));
      return reply(201, { number: issues.length, labels });
    }
    if (pathname === `/repos/${REPO}/issues`) {
      const page = Number(searchParams.get('page'));
      return reply(200, page === 1 ? [...issues].reverse() : []);
    }
    if (pathname === `/repos/${REPO}/labels`) {
      const names = new Set([...colours.keys(), ...issues.flatMap((issue) => issue.labels)]);
      return reply(
        200,
        [...names].map((name) => ({ name })),
      );
    }
    const one = new RegExp(`^/repos/${REPO}/issues/(\\d+)(/comments|/labels(?:/(.+))?)?$`).exec(
      pathname,
    );
    if (one) {
      const [, number, under = '', named] = one;
      const issue = issues.find((each) => each.number === Number(number));
      if (!issue) return reply(404);
      const given = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
      if (under === '/comments') {
        if (fault('comment')) return reply(502);
        issue.comments.push(given.body as string);
        return reply(201);
      }
      if (under === '/labels') {
        if (fault('add-label')) return reply(502);
        issue.labels.push(...(given.labels as string[]).filter((n) => !issue.labels.includes(n)));
        return reply(200, []);
      }
      if (named !== undefined) {
        const name = decodeURIComponent(named);
        if (!issue.labels.includes(name)) return reply(404);
        issue.labels = issue.labels.filter((each) => each !== name);
        return reply(200, []);
      }
      if (fault('update')) return reply(502);
      // As GitHub does: why it is closed changes only when the state does.
      const state = (given.state as string | undefined)?.toUpperCase() as FakeIssue['state'];
      if (state && state !== issue.state) {
        issue.state = state;
        issue.stateReason = (given.state_reason as string | undefined)?.toUpperCase() ?? null;
      }
      if (given.milestone === null) issue.milestone = null;
      if (fault('update-lost')) throw new TypeError('connection reset');
      return reply(200);
    }
    const label = pathname.split(`/repos/${REPO}/labels/`)[1];
    if (label && method === 'PATCH') {
      if (fault('label')) return reply(502);
      const { color } = JSON.parse(init.body as string) as { color: string };
      colours.set(decodeURIComponent(label), color);
      return reply(200);
    }
    if (pathname === '/graphql') {
      if (fault('states')) return reply(502);
      const { query } = JSON.parse(init.body as string) as { query: string };
      queries.push(query);
      // As GitHub does, only what was asked: the issue's body is named after why it is closed.
      const bodies = / body milestone /.test(query);
      if (schema.argumentGone && query.includes('enableDuplicate')) {
        return reply(200, { errors: [{ extensions: { code: 'argumentNotAccepted' } }] });
      }
      // Without the argument, a duplicate is told as if it had been completed.
      const duplicates = schema.argumentGone || query.includes('enableDuplicate: true');
      const repository: Record<string, (IssueState & { body: string }) | null> = {};
      for (const [, number] of query.matchAll(/issue\(number: (\d+)\)/g)) {
        const issue = issues.find((each) => each.number === Number(number));
        repository[`i${number}`] = issue
          ? {
              number: issue.number,
              body: bodies ? issue.body : '',
              state: issue.state,
              stateReason:
                issue.stateReason === 'DUPLICATE' && !duplicates ? 'COMPLETED' : issue.stateReason,
              milestone: issue.milestone ? { title: issue.milestone } : null,
              labels: { nodes: issue.labels.map((name) => ({ name })) },
              comments: { nodes: issue.comments.map((body) => ({ body })) },
            }
          : null;
      }
      return reply(200, { data: { repository } });
    }
    return reply(404);
  }

  return { send, colours, files, issues, faults, calls, tokenRequests, schema, broken, queries };
}

// Cloudflare Access: the keys it publishes and the tokens it signs.
export const ACCESS = {
  team: 'a-team',
  audience: 'the-application-tag',
  email: 'owner@example.test',
};

export function fakeAccess(now: () => number = Date.now) {
  const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keys = new Map([['key-1', pair()]]);
  const asked: string[] = [];
  const certs = async (url: string): Promise<Response> => {
    asked.push(url);
    const published = [...keys].map(([kid, { publicKey }]) => ({
      ...publicKey.export({ format: 'jwk' }),
      kid,
    }));
    return new Response(JSON.stringify({ keys: published }));
  };
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  // What is given replaces the claim or the field of the head; `undefined` takes it out.
  const token = (
    claims: Record<string, unknown> = {},
    head: { kid?: string; alg?: string; by?: string } = {},
  ) => {
    const { kid = 'key-1', alg = 'RS256' } = head;
    const by = head.by ?? kid;
    const seconds = Math.floor(now() / 1000);
    const signed = `${part({ alg, kid })}.${part({
      iss: `https://${ACCESS.team}.cloudflareaccess.com`,
      aud: [ACCESS.audience],
      email: ACCESS.email,
      nbf: seconds,
      exp: seconds + 3600,
      ...claims,
    })}`;
    const key = (keys.get(by) ?? pair()).privateKey;
    return `${signed}.${sign('sha256', Buffer.from(signed), key).toString('base64url')}`;
  };
  return { certs, token, asked, add: (kid: string) => void keys.set(kid, pair()) };
}

export function environment() {
  const { db, sqlite, failing } = database();
  // How many requests each key of a limiter is let through.
  const quota = { address: Number.POSITIVE_INFINITY, invitation: Number.POSITIVE_INFINITY };
  const limiter = (which: keyof typeof quota) => {
    const seen = new Map<string, number>();
    return {
      limit: async ({ key }: { key: string }) => {
        seen.set(key, (seen.get(key) ?? 0) + 1);
        return { success: (seen.get(key) ?? 0) <= quota[which] };
      },
    };
  };
  const env: Env = {
    DB: db,
    LIMIT_ADDRESS: limiter('address'),
    LIMIT_INVITATION: limiter('invitation'),
    GITHUB_REPO: REPO,
    GITHUB_BRANCH: 'main',
    GITHUB_APP_ID: '1',
    GITHUB_INSTALLATION_ID: '7',
    GITHUB_PRIVATE_KEY: privateKey,
  };
  return { env, sqlite, failing, quota };
}
