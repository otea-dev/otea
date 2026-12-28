// The owner's view of the reports: what each says and how it stands, both read from its issue, and
// the save that changes that. The database gives which issues there are and who sent each; an
// issue that is not one of them is never read or written here.

import { answer, Refusal } from '../answer.ts';
import type { Env } from '../env.ts';
import { type GitHub, GitHubFailure, type IssueState } from '../github.ts';
import { sha256 } from '../invitation.ts';
import { KIND, PLACE, PLATFORM } from '../issue.ts';
import { REPLY, stateOf, VERSION } from '../state.ts';
import { PICTURE_PATH, readBody } from './body.ts';
import { applied, type Draft, type Facts, plan, problemOf, STATES, type Step } from './plan.ts';

// The newest so many are listed: each 50 of them is one request to GitHub.
const LISTED = 300;
const TOGETHER = 50;

export interface Deps {
  env: Env;
  github: GitHub;
}

interface Stored {
  number: number;
  title: string;
  created_at: number;
  person: string;
  pictures: number | null;
}

// With its body only where one report is shown: the list would read megabytes of them.
type Issue = IssueState & { body: string };

const SELECT =
  'SELECT r.issue_number AS number, r.title, r.created_at, r.pictures, i.name AS person ' +
  'FROM reports r JOIN invitations i ON i.id = r.invitation_id WHERE r.issue_number';

const keyOf = <K extends string>(of: Record<K, string>, labels: string[], prefix = '') =>
  (Object.keys(of) as K[]).find((key) => labels.includes(`${prefix}${of[key]}`));

// What a change of an issue would make stale.
const stampOf = ({ state, stateReason, milestone, labels, comments }: IssueState) =>
  sha256(
    JSON.stringify([
      state,
      stateReason,
      milestone?.title ?? null,
      labels.nodes.map((label) => label.name).sort(),
      comments.nodes.map((comment) => comment.body),
    ]),
  );

function row(stored: Stored, issue: IssueState) {
  const labels = issue.labels.nodes.map((label) => label.name);
  return {
    number: stored.number,
    title: stored.title,
    person: stored.person,
    createdAt: stored.created_at,
    kind: keyOf(KIND, labels) ?? 'comment',
    platform: keyOf(PLATFORM, labels) ?? null,
    pictures: stored.pictures,
    duplicate: issue.state === 'CLOSED' && issue.stateReason === 'DUPLICATE',
    standing: stateOf(issue),
  };
}

async function detail({ env }: Deps, stored: Stored, issue: Issue) {
  const labels = issue.labels.nodes.map((label) => label.name);
  const written = readBody(issue.body);
  const version = labels.find((name) => name.startsWith('version:'))?.slice('version:'.length);
  return {
    ...row(stored, issue),
    from: keyOf(PLACE, labels, 'desde:') ?? null,
    otea: version ?? written.table.Versión ?? null,
    system: written.table.Sistema ?? null,
    window: written.table.Ventana ?? null,
    page: written.table.Página ?? null,
    text: written.text,
    errors: written.errors,
    pictures: written.pictures,
    url: `https://github.com/${env.GITHUB_REPO}/issues/${stored.number}`,
    // For the preview. Comments not written for the person never leave the Worker.
    facts: {
      state: issue.state,
      stateReason: issue.stateReason,
      milestone: issue.milestone,
      labels: issue.labels,
      comments: { nodes: issue.comments.nodes.filter(({ body }) => REPLY.test(body)) },
    } satisfies Facts,
    seen: await stampOf(issue),
  };
}

async function read(
  { github }: Deps,
  numbers: number[],
  ...also: 'body'[]
): Promise<Map<number, IssueState>> {
  const found = new Map<number, IssueState>();
  for (let at = 0; at < numbers.length; at += TOGETHER) {
    const some = await github.states(numbers.slice(at, at + TOGETHER), ...also);
    for (const [number, issue] of some) found.set(number, issue);
  }
  return found;
}

export async function listReports(deps: Deps): Promise<Response> {
  const { results } = await deps.env.DB.prepare(
    `${SELECT} IS NOT NULL ORDER BY r.created_at DESC LIMIT ${LISTED + 1}`,
  ).all<Stored>();
  const shown = results.slice(0, LISTED);
  const issues = await read(
    deps,
    shown.map((each) => each.number),
  );
  return answer(200, {
    reports: shown.flatMap((stored) => {
      const issue = issues.get(stored.number);
      return issue ? [row(stored, issue)] : [];
    }),
    more: results.length > LISTED,
  });
}

async function storedOf({ env }: Deps, number: number): Promise<Stored> {
  const stored = await env.DB.prepare(`${SELECT} = ?`).bind(number).first<Stored>();
  if (!stored) throw new Refusal(404, 'not_found');
  return stored;
}

async function issueOf(deps: Deps, number: number): Promise<Issue> {
  const issue = (await read(deps, [number], 'body')).get(number);
  if (!issue) throw new Refusal(404, 'not_found');
  return issue as Issue;
}

// The versions already given to something, newest first.
async function versionsUsed({ github }: Deps): Promise<string[]> {
  const names = await github.labelNames();
  const versions = names.flatMap(
    (name) => VERSION.exec(/^(?:listo|para):(.*)$/.exec(name)?.[1] ?? '')?.[1] ?? [],
  );
  return [...new Set(versions)].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

export async function showReport(deps: Deps, number: number): Promise<Response> {
  const stored = await storedOf(deps, number);
  const report = await detail(deps, stored, await issueOf(deps, number));
  // Without them the version is typed.
  const versions = await versionsUsed(deps).catch(() => []);
  return answer(200, { report, versions });
}

const bad = () => new Refusal(400, 'bad_request');

export function draftOf(value: unknown): Draft {
  const given = (value ?? {}) as Record<string, unknown>;
  const state = STATES.find((each) => each === given.state);
  const { version = '', reply = '' } = given;
  if (!state || typeof version !== 'string' || typeof reply !== 'string') throw bad();
  if (version.length > 20 || reply.length > 4000) throw bad();
  return { state, version, reply };
}

// How the person would see it if this were saved. Asks GitHub nothing.
export function preview(given: unknown): Response {
  const { facts, draft } = (given ?? {}) as { facts?: Facts; draft?: unknown };
  const wanted = draftOf(draft);
  const problem = problemOf(wanted);
  if (problem === 'bad_version' || problem === 'reply_too_long') return answer(200, { problem });
  let standing: ReturnType<typeof stateOf>;
  try {
    const steps = plan(facts as Facts, wanted);
    standing = stateOf({ number: 0, ...applied(facts as Facts, steps) });
  } catch {
    throw bad();
  }
  return answer(200, { standing, ...(problem ? { problem } : {}) });
}

// What of a step is told to the owner.
const told = (step: Step) =>
  step.do === 'add_label' || step.do === 'remove_label'
    ? { do: step.do, name: step.name }
    : { do: step.do };

async function write({ github }: Deps, number: number, step: Step): Promise<void> {
  if (step.do === 'reply') await github.comment(number, step.body);
  else if (step.do === 'add_label') await github.addLabel(number, step.name);
  else if (step.do === 'remove_label') await github.removeLabel(number, step.name);
  else await github.update(number, step.change);
}

export async function saveReport(deps: Deps, number: number, given: unknown): Promise<Response> {
  const draft = draftOf(given);
  const { seen } = given as { seen?: unknown };
  const stored = await storedOf(deps, number);
  const before = await issueOf(deps, number);
  if (seen !== (await stampOf(before))) {
    return answer(409, { error: 'stale', report: await detail(deps, stored, before) });
  }
  const problem = problemOf(draft);
  if (problem) throw new Refusal(400, problem);

  const steps = plan(before, draft);
  const done: ReturnType<typeof told>[] = [];
  const after = async () => detail(deps, stored, await issueOf(deps, number));
  try {
    for (const step of steps) {
      await write(deps, number, step);
      done.push(told(step));
    }
  } catch (error) {
    if (!(error instanceof GitHubFailure)) throw error;
    const report = await after().catch(() => undefined);
    return answer(502, {
      error: 'partial',
      done,
      failed: steps[done.length] && told(steps[done.length] as Step),
      uncertain: error.uncertain,
      // Without it, how it stands now is not known and the page says so.
      ...(report ? { report } : { unread: true }),
    });
  }
  // What is answered is what GitHub says now, not what was meant.
  const report = await after().catch(() => undefined);
  return report ? answer(200, { report }) : answer(502, { error: 'partial', done, unread: true });
}

export async function picture(deps: Deps, path: string): Promise<Response> {
  const extension = PICTURE_PATH.exec(path)?.[1];
  if (!extension) throw new Refusal(404, 'not_found');
  const bytes = await deps.github.picture(path);
  if (!bytes) throw new Refusal(404, 'not_found');
  return new Response(bytes, {
    headers: {
      'content-type': extension === 'jpg' ? 'image/jpeg' : `image/${extension}`,
      'cache-control': 'no-store',
    },
  });
}
