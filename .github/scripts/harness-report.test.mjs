import { describe, expect, it } from 'vitest';
import { CONTRACT_STEPS } from '../../src/core/assistant-link.ts';
import { LOST, report } from './harness-report.mjs';

const RUN = 'https://github.com/o/r/actions/runs/1';
const known = { claude: { version: '2.1.0', at: '2026-12-01' } };

const check = (version, broken = {}) => ({
  version,
  steps: ['start', 'talk', 'tool'].map((step) =>
    broken[step] ? { step, result: 'broken', said: broken[step] } : { step, result: 'ok' },
  ),
});
const all = (over = {}) => ({
  checks: { claude: check('2.2.0'), codex: check('1.0.0'), opencode: check('3.0.0'), ...over },
});
const everywhere = (over) => ({ linux: all(over), windows: all(over) });

// The issues of one repository, as its REST API keeps them.
function repository({ assignable = true } = {}) {
  const issues = [];
  const comments = [];
  const api = (path, method = 'GET', body) => {
    if (method === 'GET')
      return issues.filter(
        (each) => path.includes(`state=${each.state}`) && each.labels.includes('harness'),
      );
    if (path === 'labels') throw new Error('422: already_exists');
    if (path === 'issues') {
      if (body.assignees && !assignable) throw new Error('422');
      const issue = { number: issues.length + 1, state: 'open', ...body };
      issues.push(issue);
      return issue;
    }
    const number = Number(path.split('/')[1]);
    if (path.endsWith('/comments')) return comments.push({ number, body: body.body });
    return Object.assign(
      issues.find((each) => each.number === number),
      body,
    );
  };
  const day = (results) => report({ results, known, run: RUN, owner: 'owner', api });
  return { issues, comments, day, open: () => issues.filter((each) => each.state === 'open') };
}

const lostTools = { claude: check('2.2.0', { tool: 'the command did not run' }) };

describe('the daily check of the agents', () => {
  it('says nothing while they all work', () => {
    const repo = repository();
    repo.day(everywhere());
    expect(repo.issues).toEqual([]);
  });

  it('tells the owner which agent broke, what is lost and where to fix it', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    expect(repo.issues).toHaveLength(1);
    const [issue] = repo.issues;
    expect(issue.assignees).toEqual(['owner']);
    expect(issue.title).toContain('Claude Code 2.2.0');
    for (const said of [LOST.tool, 'linux and windows', '2.1.0', 'src/harness/claude.ts', RUN])
      expect(issue.body).toContain(said);
    expect(issue.body).not.toContain(LOST.talk);
  });

  const back = (...tried) => ({
    tried: tried.map(([version, result]) => ({ version, result })),
  });
  const brokenWith = (over) => ({
    claude: { ...check('2.2.0', { tool: 'the command did not run' }), ...over },
  });

  it('names the version that works and the first that does not, and how to see both', () => {
    const repo = repository();
    const walked = back(['2.1.9', 'broken'], ['2.1.8', 'not installed'], ['2.1.7', 'works']);
    repo.day(everywhere(brokenWith({ back: walked })));
    const { body } = repo.issues[0];
    expect(body).toContain('**Works:** 2.1.7');
    expect(body).toContain('**Broken since:** 2.1.9');
    for (const version of ['2.2.0', '2.1.7'])
      expect(body).toContain(`@anthropic-ai/claude-code@${version}`);
  });

  it('does not blame the update when the versions before fail too', () => {
    const repo = repository();
    repo.day(everywhere(brokenWith({ back: back(['2.1.9', 'broken'], ['2.1.8', 'broken']) })));
    const { body } = repo.issues[0];
    expect(body).toContain('It may not be the update');
    expect(body).not.toContain('**Works:**');
  });

  it('is quiet while nothing changes, and speaks when the version or what fails does', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    repo.day(everywhere(lostTools));
    expect(repo.comments).toEqual([]);
    repo.day(everywhere({ claude: check('2.3.0', { tool: 'no', talk: 'no' }) }));
    expect(repo.issues).toHaveLength(1);
    expect(repo.comments).toHaveLength(1);
    expect(repo.issues[0].title).toContain('2.3.0');
    expect(repo.issues[0].body).toContain(LOST.talk);
  });

  it('opens no other for what the owner closed as not planned, until it changes', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    Object.assign(repo.issues[0], { state: 'closed', state_reason: 'not_planned' });
    repo.day(everywhere(lostTools));
    expect(repo.issues).toHaveLength(1);
    repo.day(everywhere({ claude: check('2.3.0', { tool: 'the command did not run' }) }));
    expect(repo.open()).toHaveLength(1);
    expect(repo.issues).toHaveLength(2);
  });

  it('tells again what the owner closed as not planned once it had worked in between', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    Object.assign(repo.issues[0], { state: 'closed', state_reason: 'not_planned' });
    repo.day(everywhere());
    repo.day(everywhere(lostTools));
    expect(repo.open().map((each) => each.number)).toEqual([2]);
  });

  it('closes when it works again, and opens another the next time', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    repo.day(everywhere());
    expect(repo.open()).toEqual([]);
    repo.day(everywhere(lostTools));
    expect(repo.open().map((each) => each.number)).toEqual([2]);
  });

  it('takes no agent for good that was not tried everywhere, and says it was not', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    repo.day({ linux: all(), windows: undefined });
    expect(repo.open()).toHaveLength(2);
    expect(repo.open()[1].body).toContain('Claude Code, on windows');
    repo.day(everywhere());
    expect(repo.open()).toEqual([]);
  });

  it('takes a system that did not look for no change', () => {
    const repo = repository();
    repo.day(everywhere(lostTools));
    repo.day({ linux: all(lostTools), windows: undefined });
    repo.day(everywhere(lostTools));
    expect(repo.comments.filter((each) => each.number === 1)).toEqual([]);
    repo.day({
      linux: all({ claude: check('2.2.0', { tool: 'no', talk: 'no' }) }),
      windows: undefined,
    });
    expect(repo.issues[0].body).toContain(LOST.talk);
  });

  it('takes what is no result for an agent that was not tried, and still tells of the others', () => {
    const repo = repository();
    repo.day(everywhere({ ...lostTools, codex: { version: '1.0.0' }, opencode: 'ok' }));
    expect(repo.open()).toHaveLength(2);
    expect(repo.issues[1].body).toContain('Codex, on linux');
  });

  it('still tells when the owner cannot be assigned', () => {
    const repo = repository({ assignable: false });
    repo.day(everywhere(lostTools));
    expect(repo.open()).toHaveLength(1);
  });

  it("keeps an agent's words inside the fence", () => {
    const repo = repository();
    const said = 'x\n~~~~\n@everyone <!-- harness:codex -->';
    const claude = check('2.2.0 ~~~~ @all', { tool: said });
    claude.steps.at(-1).lines = [said, '</details> @everyone'];
    repo.day(everywhere({ claude }));
    const { body, title } = repo.issues[0];
    expect(body.match(/^~~~~/gm)).toHaveLength(4);
    expect(
      body
        .split('~~~~')
        .filter((_, at) => at % 2 === 0)
        .join(''),
    ).not.toContain('@everyone');
    expect(title + body).not.toContain('@all');
    // Nor is it taken for the issue of the agent it names.
    repo.day(everywhere({ ...lostTools, codex: check('1.0.0', { talk: said }) }));
    expect(repo.open()).toHaveLength(2);
  });

  it('has words for every step of the contract', () => {
    expect(Object.keys(LOST)).toEqual([...CONTRACT_STEPS]);
  });
});
