// Why Otea did not land what the person approved, or not yet: a key with its facts, never a sentence.
// Every surface words it itself, in the language it speaks: the desk and the phone from the interface's
// messages (`landing.reason.<key>`, in English and Spanish), and the CLI, the agents and the assistant
// from the English below (`reasonText`). What git, a hook, a check or an agent printed is a fact, said
// as it came (`said`), never a sentence of Otea's.
//
// The English here is also the interface's English (ui/src/i18n/en/landing.ts reads it), so a reason
// has one wording in English and one in Spanish, and a test (`landing-reason.test.ts`) holds every key
// to both, with the same holes.

export type Fact = string | number | Reason;
export type Facts = Readonly<Record<string, Fact>>;
export type Reason = { readonly key: ReasonKey; readonly facts?: Facts };

// Each key, with the words that say it. `{name}` holes are facts of the reason.
export const REASONS = {
  // Not Otea's to land (now)
  agent_paperwork: 'the agent does the paperwork in this project, not Otea',
  not_at_land_step: '{id} is not waiting to be landed',
  no_branch: '{id} has no {field}',
  no_tip:
    'no commit was recorded when {id} was handed in, so nothing says what was approved: Otea does not land it, the land step is the agent’s, and no gate can hold its push to what the person saw',
  branch_changed_after:
    'the {field} of {id} changed after it was approved: Otea does not land it, and the gate refuses what was never reviewed; hand it in again (otea handoff {id} --way "<its doing step>" --reason "<why>") so the person reviews it',
  held_by: '{holder} holds {id}',
  another_landing: 'another landing of {id} is running (process {pid})',

  // The repository
  many_repos: 'this project has {n} repositories and {id} does not say which one it belongs to',
  no_checkout: 'Otea found no folder of the repository of {id}',
  repo_remote_added:
    'A remote was added to {checkout} after Otea first saw it. Otea pushes nothing there until you say it is the same repository as "{repo}" (a copy of it would look the same). If it is, run once in {checkout}: otea repos add --name {repo}. Then try again',
  repo_no_identity:
    'Otea cannot tell which repository {checkout} is (it has no remote and no commit to tell it by), so it pushed nothing. Name it with: otea repos add --name <repo>. Then try again',
  repo_unknown:
    '{checkout} is not one of the repositories of {project}, so Otea pushed nothing. If it is, run once there: otea repos add --name <repo>. Then try again',
  repo_unreadable:
    'Otea could not tell which repository {checkout} is, so it landed nothing: {said}',
  lock_failed: 'Otea could not take the lock of this repository ({said}), so it landed nothing',
  lock_busy:
    'another landing in this repository has been running since {since} (process {pid}): this one goes after it',
  hold_failed: 'Otea could not hold {id} to land it ({said})',
  error: 'Otea stopped landing {id} on an error ({said}). Nothing it knows of was landed',
  git_silent: 'git did not answer ({said}), so nothing was landed',
  remote_dashed:
    'a remote of this repository is called {name}, a name git would read as an option: Otea pushed nothing',
  remote_untracked:
    '{base} tracks no remote and this repository has {n} ({names}): Otea cannot tell which one {base} goes to, so it pushed nothing. Tell git (git branch --set-upstream-to=<remote>/{base} {base}), then try again',
  ref_empty: 'a branch name of {id} is empty, so it cannot be given to git. Nothing was landed',
  ref_dash:
    'the branch name "{name}" of {id} starts with a dash, so git would read it as an option. Nothing was landed',
  ref_name: 'the branch name "{name}" of {id} is not a name git accepts. Nothing was landed',

  // What is approved, against what stands
  branch_moved:
    '{branch} is not at the commit that was approved ({tip}): it is at {at}. Nothing was landed, and nothing sends it back to review by itself: hand it in again (otea handoff) so the person reviews what the branch holds now',
  branch_gone:
    '{branch} is not at the commit that was approved ({tip}): it is gone. Nothing was landed, and nothing sends it back to review by itself: bring the branch back and hand it in again (otea handoff) so the person reviews it',
  nochange_moved:
    '{id} was approved with no code change, but {branch} holds a commit made after ({at}): nobody reviewed it. Nothing was landed, and nothing sends it back to review by itself: hand it in again (otea handoff) so the person reviews it',
  copy_merge_foreign:
    'the copy of {id} has a merge half done on a commit that is not the tip of {branch}, so Otea did not land it from there',
  copy_merge_stuck:
    'the copy of {id} has a merge of {base} that did not finish and could not be taken back, so Otea did not land it from there',
  copy_dirty: 'the copy of {id} has changes nobody committed, so Otea did not land it from there',
  copy_off_branch: 'the copy of {id} is not on {branch} as git has it ({at}). Nothing was landed',

  // Getting it ready
  fetch_failed: 'Otea could not reach {remote} ({said}), so it did not land {id}',
  base_moved_no_copy:
    '{base} moved after {id} was approved and its copy is gone, so Otea cannot merge it: an agent merges {base} into {branch} and hands it in again',
  merge_failed: 'Otea could not merge {base} into {branch}, and it is no conflict: {said}',
  merge_unchecked_no_copy:
    '{branch} holds a merge Otea has not checked and its copy is gone, so it cannot check it: an agent hands it in again',
  copy_changed:
    'the copy of {id} changed while its checks ran, so what was checked is not what would land. Nothing was landed',
  branch_push_failed:
    'Otea merged {base} into {branch} but could not push the branch to {remote}: {said}',
  branch_push_silent:
    'Otea merged {base} into {branch} but could not push the branch to {remote} (no answer in time): {said}',
  gate_refused: 'the gate that keeps {base} to what you approved refused it: {said}',
  gate_unreadable: 'the gate could not check what lands ({said}), so nothing was landed',

  // The person's own folder, when there is no remote
  local_changes:
    'Your folder has changes to tracked files ({files}), so {base} was not moved. Put them aside or commit them. Then try again',
  local_changes_more:
    'Your folder has changes to tracked files ({files} and {more} more), so {base} was not moved. Put them aside or commit them. Then try again',
  local_changes_unnamed:
    'Your folder has changes to tracked files, so {base} was not moved. Put them aside or commit them. Then try again',
  local_elsewhere:
    'Your folder is on {on}, not on {base}, so {base} was not moved. Switch to {base}. Then try again',
  local_elsewhere_unnamed:
    'Your folder is on another branch, not on {base}, so {base} was not moved. Switch to {base}. Then try again',
  local_collides:
    '{paths} would replace a file you keep out of git in your folder, so {base} was not moved. Move it aside. Then try again',
  local_collides_many:
    '{paths} would replace files you keep out of git in your folder, so {base} was not moved. Move them aside. Then try again',
  local_diverged:
    'Your {base} has commits of its own that what you approved does not hold, so it was not moved: a merge or a rebase there is yours to choose',
  local_moved_meanwhile:
    'Your folder changed while {base} was being moved, or git did not answer in time, so it was left where it is. Then try again',

  // The push, and what the remote says
  push_ok_not_held:
    'git said the push to {remote} worked, but {base} on {remote} does not hold {tip}: Otea did not close {id}. Look at {remote} before anything else',
  push_ok_unread:
    'the push to {remote} worked, but Otea could not read {remote} to see that {base} holds {tip}, so it did not close {id}',
  push_silent_unknown:
    'no answer from {remote} in {seconds} s, and Otea could not read it: {base} may or may not have {tip}',
  push_silent: 'no answer from {remote} in {seconds} s: {base} on {remote} does not hold {tip} yet',
  remote_moved_often:
    '{base} on {remote} moved {n} times while Otea tried to land {id}: nothing was landed',
  remote_protected:
    '{remote} does not take a push to {base} ({said}). It waits for the remote: a pull request, or its own rules',
  no_credentials:
    'Otea could not push to {remote}: it has no credentials in the environment it runs in ({said}). Give them, or push it yourself',
  push_refused: 'the push of {id} to {remote} was refused: {said}',
  not_landed: '{id} was not landed',
  remote_gave_up:
    'Otea tried {tries} times over {hours} h to reach {remote} and gave up: {last}. Look at {remote}, then try again',

  // Closing it
  base_lacks:
    '{base} does not hold {tip}, so Otea did not close {id}: nothing it knows of was landed',
  close_git_silent: 'git did not answer ({said}), so Otea did not close {id}',
  landed_not_closed:
    '{id} landed in {base} ({tip}), but Otea could not close it: {said}. An agent closes it',
  nothing_not_closed:
    '{id} was approved with no code change, but Otea could not close it: {said}. An agent closes it',
  // What the person did while the push ran came too late: the remote already took it.
  main_holds_sent_back:
    '{base} holds {tip} of {id}, although you sent it back: Otea pushed it before your send-back reached it. Nothing else was changed. If you do not want it in {base}, undo it there yourself (git revert {tip}); {id} is with its agent for another round',
  // What they did while it ran stopped it before anything was pushed.
  stopped_by_person:
    'what you did to {id} while Otea was landing it stopped the landing before anything was pushed',

  // The base already held it when Otea looked.
  landed_by_other:
    '{base} already held {tip}, the commit you approved of {id}, pushed by someone else: Otea did not push it, it only closed the item',
  base_holds_other:
    '{base} already holds {at} of {id}, which is not what you approved ({tip}): someone pushed it, and Otea closed nothing. It is yours to look at',
  merge_unchecked_manual:
    '{base} was merged into the branch of {id} and Otea ran no check on the merge: every check of this project needs a screen or a service Otea cannot start',
  signing_required:
    'this repository requires signed commits, and the merge of {base} into {branch} that {id} needs cannot be signed without a prompt: merge it yourself (or have an agent do it), then try again',
  checks_busy:
    'the checks of {id} are being run by another process ({said}), so Otea did not land it yet: it tries again after',

  // Back to the agent's doing step
  bounce_conflict:
    '{base} moved and conflicts with what you handed in ({files}). Merge {base} into your branch and resolve it, changing nothing else; then hand it in again',
  bounce_checks_failed: '{base} moved; merged into your branch ({tip}), the checks fail. {said}',
  bounce_unsent: '{last} (and Otea could not send it back: {said})',

  // An old record, written as a sentence before reasons were keys
  plain: '{text}',
} as const;

export type ReasonKey = keyof typeof REASONS;

export const reason = (key: ReasonKey, facts?: Facts): Reason =>
  facts === undefined ? { key } : { key, facts };

// The holes of a template.
export const holesOf = (template: string): string[] =>
  [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '');

// Fills a template with facts; a fact that is itself a reason is worded by `say`.
export function fill(
  template: string,
  facts: Facts | undefined,
  say: (nested: Reason) => string,
): string {
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => {
    const fact = facts?.[name];
    if (fact === undefined) return hole;
    return typeof fact === 'object' ? say(fact) : String(fact);
  });
}

// The English words of a reason: what the CLI, an agent and the assistant read. The person's desk says
// it in their language from the interface's messages.
export function reasonText(of: Reason): string {
  const text = fill(REASONS[of.key], of.facts, reasonText);
  return text.replace(/[.\s]+$/, '');
}

// A reason as stored and as sent: JSON of the key and its facts, parsed back with no trust (a row of
// an older build, or any text, reads as a plain sentence).
export const toStored = (of: Reason): string => JSON.stringify(of);

export function fromStored(text: string | null | undefined): Reason | undefined {
  if (text === null || text === undefined || text === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && 'key' in parsed) {
      const { key, facts } = parsed as { key: unknown; facts?: unknown };
      if (typeof key === 'string' && key in REASONS)
        return reason(key as ReasonKey, isFacts(facts) ? facts : undefined);
    }
  } catch {
    // Not JSON: an older record.
  }
  return reason('plain', { text });
}

function isFacts(value: unknown): value is Facts {
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).every(
    (fact) =>
      typeof fact === 'string' ||
      typeof fact === 'number' ||
      (typeof fact === 'object' && fact !== null && 'key' in fact),
  );
}

// A sample of facts for each key: every hole of its template, so a test can word every reason.
export function sampleOf(key: ReasonKey): Reason {
  const facts: Record<string, Fact> = {};
  for (const hole of holesOf(REASONS[key]))
    facts[hole] =
      hole === 'last'
        ? reason('fetch_failed', { remote: 'origin', said: 'no answer', id: 'CAM-1' })
        : ['n', 'pid', 'more', 'seconds', 'tries', 'hours'].includes(hole)
          ? 3
          : `<${hole}>`;
  return reason(key, facts);
}
