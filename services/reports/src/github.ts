// The few things asked of GitHub, as a GitHub App installed on one repository.
// Nothing GitHub answers with is logged or passed to a client.

import type { Env } from './env.ts';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class GitHubFailure extends Error {
  readonly step: string;
  readonly status: number;

  constructor(step: string, status: number) {
    super(`GitHub ${step}: ${status}`);
    this.step = step;
    this.status = status;
  }

  // Whether what was asked may have been done all the same: no answer, or the server's own fault.
  get uncertain(): boolean {
    return this.status === 0 || this.status >= 500 || this.status === 408;
  }
}

const API = 'https://api.github.com';
const TIMEOUT_MS = 15_000;
// An installation token lasts an hour; it is replaced before it is near its end.
const TOKEN_MARGIN_MS = 5 * 60_000;

// The type of a key, said as neither Node nor Workers names it the same.
type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

const tokens = new WeakMap<Env, { token: string; until: number }>();
const keys = new WeakMap<Env, Key>();

function der(tag: number, content: number[]): number[] {
  const length: number[] = [];
  for (let rest = content.length; rest > 0; rest >>= 8) length.unshift(rest & 255);
  const head = content.length < 128 ? [content.length] : [128 + length.length, ...length];
  return [tag, ...head, ...content];
}

// GitHub gives the key as PKCS#1 («RSA PRIVATE KEY») and Web Crypto reads PKCS#8 only: the first
// is wrapped into the second. A PKCS#8 key is taken as it is.
function pkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replaceAll('\\n', '\n');
  const bytes = atob(text.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''));
  const key = Array.from(bytes, (char) => char.charCodeAt(0));
  if (!text.includes('RSA PRIVATE KEY')) return new Uint8Array(key);
  const version = [2, 1, 0];
  const rsa = [48, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0];
  return new Uint8Array(der(48, [...version, ...rsa, ...der(4, key)]));
}

const base64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes))
    .replace(/=+$/, '')
    .replaceAll('+', '-')
    .replaceAll('/', '_');

async function appJwt(env: Env, now: number): Promise<string> {
  let key = keys.get(env);
  if (!key) {
    key = await crypto.subtle.importKey(
      'pkcs8',
      pkcs8(env.GITHUB_PRIVATE_KEY),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    keys.set(env, key);
  }
  const seconds = Math.floor(now / 1000);
  // A minute in the past for a clock that runs ahead; GitHub takes at most ten minutes.
  const claims = { iat: seconds - 60, exp: seconds + 540, iss: env.GITHUB_APP_ID };
  const signed = `${base64url('{"alg":"RS256","typ":"JWT"}')}.${base64url(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${base64url(new Uint8Array(signature))}`;
}

export interface IssueState {
  number: number;
  state: 'OPEN' | 'CLOSED';
  stateReason: string | null;
  milestone: { title: string } | null;
  labels: { nodes: { name: string }[] };
  // The last ones, oldest first.
  comments: { nodes: { body: string }[] };
}

type LabelMade = { name: string; color: string };
const NEW_LABEL = 'ededed';

export class GitHub {
  private readonly env: Env;
  private readonly send: Fetch;
  private readonly now: () => number;

  constructor(env: Env, send: Fetch, now: () => number) {
    this.env = env;
    this.send = send;
    this.now = now;
  }

  private async raw(
    step: string,
    path: string,
    auth: string,
    method: string,
    body?: string,
    accept = 'application/vnd.github+json',
  ) {
    try {
      return await this.send(`${API}${path}`, {
        method,
        headers: {
          accept,
          authorization: `Bearer ${auth}`,
          'content-type': 'application/json',
          'user-agent': 'otea-reports',
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      throw new GitHubFailure(step, 0);
    }
  }

  private async token(): Promise<string> {
    const held = tokens.get(this.env);
    if (held && held.until - TOKEN_MARGIN_MS > this.now()) return held.token;
    const response = await this.raw(
      'token',
      `/app/installations/${this.env.GITHUB_INSTALLATION_ID}/access_tokens`,
      await appJwt(this.env, this.now()),
      'POST',
      JSON.stringify({
        repositories: [this.env.GITHUB_REPO.split('/')[1]],
        permissions: { issues: 'write', contents: 'write' },
      }),
    );
    if (response.status !== 201) throw new GitHubFailure('token', response.status);
    const given = await json<{ token: string; expires_at: string }>('token', response);
    tokens.set(this.env, { token: given.token, until: Date.parse(given.expires_at) });
    return given.token;
  }

  // Gets the token before something that must be known to have been asked for or not.
  async authorize(): Promise<void> {
    await this.token();
  }

  private async call(step: string, path: string, method = 'GET', body?: string) {
    const response = await this.raw(step, path, await this.token(), method, body);
    // A token GitHub no longer takes is not offered again.
    if (response.status === 401) tokens.delete(this.env);
    return response;
  }

  // Commits one picture. The path is the report's own, so a file already there is this picture.
  async putPicture(path: string, base64: string): Promise<void> {
    const at = `/repos/${this.env.GITHUB_REPO}/contents/${path}`;
    // Nothing a client wrote goes into a commit's message, where «closes #1» would act.
    const body = JSON.stringify({
      message: 'Add a picture of a report',
      branch: this.env.GITHUB_BRANCH,
      content: base64,
    });
    const response = await this.call('picture', at, 'PUT', body);
    await response.body?.cancel();
    if (response.status === 201 || response.status === 200) return;
    if (response.status === 422) {
      const there = await this.call(
        'picture',
        `${at}?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`,
      );
      await there.body?.cancel();
      if (there.status === 200) return;
    }
    throw new GitHubFailure('picture', response.status);
  }

  // The issue that starts with this mark, among those made since `since`.
  async findIssue(mark: string, since: number): Promise<number | undefined> {
    // Ten minutes of room for a difference of clocks.
    const from = new Date(since - 10 * 60_000).toISOString();
    for (let page = 1; page <= 3; page++) {
      const response = await this.call(
        'lookup',
        `/repos/${this.env.GITHUB_REPO}/issues?state=all&sort=created&direction=desc` +
          `&since=${from}&per_page=100&page=${page}`,
      );
      if (response.status !== 200) throw new GitHubFailure('lookup', response.status);
      const issues = await json<{ number: number; body: string | null }[]>('lookup', response);
      const found = issues.find((issue) => issue.body?.startsWith(mark));
      if (found) return found.number;
      if (issues.length < 100) return undefined;
    }
    // More than were read: saying «not there» could make a second issue.
    throw new GitHubFailure('lookup', 0);
  }

  async createIssue(title: string, body: string, labels: string[]) {
    const response = await this.call(
      'issue',
      `/repos/${this.env.GITHUB_REPO}/issues`,
      'POST',
      JSON.stringify({ title, body, labels }),
    );
    if (response.status !== 201) throw new GitHubFailure('issue', response.status);
    return json<{ number: number; labels?: LabelMade[] }>('issue', response);
  }

  // GitHub makes the labels an issue brings that were not there, all in one grey. Those get their
  // colour here; one the owner recoloured is left as it is. The report is already made: whatever
  // fails here fails alone.
  async paint(labels: LabelMade[], colourOf: (name: string) => string | undefined) {
    const grey = labels.filter(({ color }) => color === NEW_LABEL);
    await Promise.allSettled(
      grey.map(async ({ name }) => {
        const color = colourOf(name);
        if (!color) return;
        const at = `/repos/${this.env.GITHUB_REPO}/labels/${encodeURIComponent(name)}`;
        const response = await this.call('label', at, 'PATCH', JSON.stringify({ color }));
        await response.body?.cancel();
      }),
    );
  }

  private async expect(step: string, ok: number[], path: string, method: string, body?: unknown) {
    const sent = body === undefined ? undefined : JSON.stringify(body);
    const response = await this.call(step, `/repos/${this.env.GITHUB_REPO}${path}`, method, sent);
    await response.body?.cancel();
    if (!ok.includes(response.status)) throw new GitHubFailure(step, response.status);
  }

  async comment(number: number, body: string): Promise<void> {
    await this.expect('comment', [201], `/issues/${number}/comments`, 'POST', { body });
  }

  // One label at a time, added or taken off: the others are never written.
  async addLabel(number: number, name: string): Promise<void> {
    await this.expect('add_label', [200], `/issues/${number}/labels`, 'POST', { labels: [name] });
  }

  async removeLabel(number: number, name: string): Promise<void> {
    const path = `/issues/${number}/labels/${encodeURIComponent(name)}`;
    // Not there: somebody took it off already.
    await this.expect('remove_label', [200, 204, 404], path, 'DELETE');
  }

  async update(number: number, change: object): Promise<void> {
    await this.expect('update', [200], `/issues/${number}`, 'PATCH', change);
  }

  // The names of the repository's labels, up to 300.
  async labelNames(): Promise<string[]> {
    const names: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const response = await this.call(
        'labels',
        `/repos/${this.env.GITHUB_REPO}/labels?per_page=100&page=${page}`,
      );
      if (response.status !== 200) throw new GitHubFailure('labels', response.status);
      const labels = await json<{ name: string }[]>('labels', response);
      names.push(...labels.map((label) => label.name));
      if (labels.length < 100) break;
    }
    return names;
  }

  // The bytes of a committed picture; undefined when there is none. The repository is private, so
  // they are read with the App's token.
  async picture(path: string): Promise<ArrayBuffer | undefined> {
    const at =
      `/repos/${this.env.GITHUB_REPO}/contents/${path}` +
      `?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`;
    const response = await this.raw(
      'read_picture',
      at,
      await this.token(),
      'GET',
      undefined,
      'application/vnd.github.raw+json',
    );
    if (response.status === 200) return response.arrayBuffer();
    await response.body?.cancel();
    if (response.status === 404) return undefined;
    throw new GitHubFailure('read_picture', response.status);
  }

  // The state of each issue, in one request. One that is no longer there is left out.
  async states(numbers: number[], ...also: 'body'[]): Promise<Map<number, IssueState>> {
    // The argument is what tells a duplicate from a completed one. GitHub's schema says it will be
    // dropped, duplicates then being told without it: a query with it would then be refused whole.
    let given = await this.readStates(numbers, 'stateReason(enableDuplicate: true)', also);
    if (given.errors?.some((error) => error.extensions?.code === 'argumentNotAccepted')) {
      given = await this.readStates(numbers, 'stateReason', also);
    }
    const repository = given.data?.repository;
    if (!repository || given.errors?.some((error) => error.type !== 'NOT_FOUND')) {
      throw new GitHubFailure('states', 502);
    }
    const found = Object.values(repository).filter((issue) => issue !== null);
    return new Map(found.map((issue) => [issue.number, issue]));
  }

  private async readStates(numbers: number[], reason: string, also: string[]) {
    const [owner, name] = this.env.GITHUB_REPO.split('/');
    const fields = numbers
      .map(
        (number) =>
          `i${number}: issue(number: ${Math.trunc(number)}) ` +
          `{ number state ${[reason, ...also].join(' ')} ` +
          'milestone { title } labels(first: 30) { nodes { name } } ' +
          'comments(last: 20) { nodes { body } } }',
      )
      .join(' ');
    const response = await this.call(
      'states',
      '/graphql',
      'POST',
      JSON.stringify({
        query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
        variables: { owner, name },
      }),
    );
    if (response.status !== 200) throw new GitHubFailure('states', response.status);
    return json<{
      data?: { repository?: Record<string, IssueState | null> | null };
      errors?: { type?: string; extensions?: { code?: string } }[];
    }>('states', response);
  }
}

async function json<T>(step: string, response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new GitHubFailure(step, 0);
  }
}
