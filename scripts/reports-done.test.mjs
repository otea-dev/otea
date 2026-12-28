// The release step, against a stand-in for git and gh: nothing here reaches GitHub.
import { describe, expect, it } from 'vitest';
import { stateOf } from '../services/reports/src/state.ts';
import { previousTag, REPO, reportNumbers, reportsDone } from './reports-done.mjs';

const bot = (number, more = {}) => ({
  number,
  state: 'OPEN',
  author: { is_bot: true, login: 'app/otea-reports' },
  body: '<!-- otea-report:abc -->\n\ntext',
  labels: [{ name: 'error' }],
  milestone: null,
  ...more,
});

// A repository with these issues and these commit messages; every write to gh is noted.
function world(issues, log) {
  const labels = ['listo:0.36.0'];
  const writes = [];
  const run = (command, args) => {
    if (command === 'git') {
      if (args[0] === 'tag') return 'v0.9.0\nv0.36.0\nv0.37.0\nv0.40.0\n';
      expect(args.at(-1)).toBe('v0.36.0..v0.37.0');
      return log;
    }
    expect(args.slice(-2)).toEqual(['--repo', REPO]);
    const [what, verb, id] = args;
    const issue = issues.find((each) => each.number === Number(id));
    if (what === 'label' && verb === 'list')
      return JSON.stringify(labels.map((name) => ({ name })));
    if (verb === 'view') {
      if (!issue) throw Object.assign(new Error('x'), { stderr: 'no issue found\n' });
      return JSON.stringify(issue);
    }
    writes.push(args.slice(0, -2).join(' '));
    if (what === 'label') labels.push(id);
    else if (verb === 'edit') {
      issue.labels.push({ name: args[args.indexOf('--add-label') + 1] });
      const off = args.indexOf('--remove-label');
      if (off > 0) issue.labels = issue.labels.filter(({ name }) => name !== args[off + 1]);
    } else {
      issue.state = 'CLOSED';
      issue.stateReason = args[args.indexOf('--reason') + 1].toUpperCase();
    }
    return '';
  };
  const done = (...args) => {
    const lines = [];
    const code = reportsDone({ args, run, print: (line) => lines.push(line) });
    return { code, lines };
  };
  return { writes, done };
}

const LOG = [
  'fix: the counter\n\nReport: 12\nReport: #7\r\nCo-Authored-By: x\n',
  'fix: more, not Report: 99 in a sentence\n\nReport: 12\nReport: 30\nReport: 41\nReport: 50\n',
].join('\n');

const issues = () => [
  bot(7, { labels: [{ name: 'error' }, { name: 'en curso' }] }),
  bot(12),
  bot(30, { state: 'CLOSED' }),
  bot(41, { author: { is_bot: false, login: 'someone' } }),
];

describe('closing the reports a release fixes', () => {
  it('reads the report lines of the commits since the release before', () => {
    expect(reportNumbers(LOG)).toEqual([7, 12, 30, 41, 50]);
    expect(previousTag(['v0.9.0', 'v0.36.0', 'v0.37.0', 'other'], '0.37.0')).toBe('v0.36.0');
    expect(previousTag(['v0.37.0'], '0.37.0')).toBeUndefined();
  });

  it('closes only the open ones the service made, so the service says them done in it', () => {
    const all = issues();
    const { writes, done } = world(all, LOG);
    const first = done('0.37.0');

    expect(first.lines).toEqual([
      '#7: listo:0.37.0, «en curso» off, closed as completed',
      '#12: listo:0.37.0, closed as completed',
      '#30: already closed, left alone',
      '#41: not made by the service, left alone',
      '#50: not done: no issue found',
    ]);
    expect(writes).toEqual([
      'label create listo:0.37.0 --color 2da44e --description Llega en esta versión',
      'issue edit 7 --add-label listo:0.37.0 --remove-label en curso',
      'issue close 7 --reason completed',
      'issue edit 12 --add-label listo:0.37.0',
      'issue close 12 --reason completed',
    ]);
    // What the service tells the person of the closed issue.
    const read = { ...all[0], labels: { nodes: all[0].labels }, comments: { nodes: [] } };
    expect(stateOf(read)).toEqual({ state: 'done', version: '0.37.0' });

    writes.length = 0;
    done('v0.37.0');
    expect(writes).toEqual([]);
  });

  it('changes nothing on a dry run, and nothing without the tag', () => {
    const { writes, done } = world(issues(), LOG);
    expect(done('0.37.0', '--dry-run').lines[0]).toContain('would be listo:0.37.0');
    expect(done('0.38.0').code).toBe(1);
    expect(done().code).toBe(2);
    expect(writes).toEqual([]);
  });
});
