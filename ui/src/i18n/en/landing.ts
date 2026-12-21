import { REASONS, type ReasonKey } from '../../../../src/core/landing-reason.ts';

// The landing area of the English catalog: why what you approved is not in the project yet, one message
// for each reason (src/core/landing-reason.ts), said for a person: first what happened and what it means
// for them, then what they can do, in plain words. «Your online repository» is the remote; no hashes,
// seconds or chained colons, and git's own words stay in the «Technical details» (what an agent reads
// keeps every fact: the core's English, REASONS). A sentence ends with its full stop: the one above
// (“Approved, but it is not in your project yet.”) comes before it. The keys that speak to the agent it
// is sent back to, and an old record, are the core's own words.
const forPeople: {
  [K in Exclude<
    ReasonKey,
    'bounce_conflict' | 'bounce_checks_failed' | 'bounce_unsent' | 'plain'
  >]: string;
} = {
  agent_paperwork:
    'In this project the agent does the copies, tests and adding of changes, not Otea.',
  not_at_land_step: '{id} is not waiting to be added to the project.',
  no_branch: '{id} has no {field}, so there is nothing to add.',
  no_tip:
    'Otea has no record of which commit you approved of {id}, so it added nothing. An agent lands it, and nothing can check that it is what you saw.',
  branch_changed_after:
    'The {field} of {id} changed after you approved it, so Otea added nothing. An agent has to hand it in again for you to review.',
  held_by: '{holder} is working on {id} now.',
  another_landing: 'Another landing of {id} is running; this one waits for it.',

  many_repos:
    'This project has {n} repositories and {id} does not say which one it belongs to. Say it in the item and try again.',
  no_checkout: 'Otea could not find the folder of the repository of {id}.',
  repo_remote_added:
    'You connected an online repository after Otea first saw this project, so Otea sends nothing there until you say it is the same project ({repo}). Confirm it in Settings and try again.',
  repo_no_identity:
    'Otea cannot tell which repository this folder is (it has no online repository and no commit), so it sent nothing. Name it in your terminal with otea repos add --name <repo> and try again.',
  repo_unknown:
    'This folder is not one of the repositories of {project}, so Otea sent nothing. If it is, add it in your terminal with otea repos add --name <repo> and try again.',
  repo_unreadable: 'Otea could not tell which repository this is, so it added nothing.',
  lock_failed: 'Otea could not reserve the repository to add this, so it added nothing.',
  lock_busy: 'Another landing in this repository is running; this one goes right after it.',
  hold_failed: 'Otea could not take {id} to add it.',
  error: 'Otea stopped on an unexpected error and added nothing it knows of.',
  git_silent: 'Git did not answer, so nothing was added.',
  remote_dashed:
    'The name of an online repository of this project starts with a dash, which git would read as an option, so Otea sent nothing.',
  remote_untracked:
    '{base} is not tied to one online repository and this project has {n} ({names}), so Otea cannot tell where to send it and sent nothing. Tell git which one {base} goes to and try again.',
  ref_empty: 'A branch name of {id} is empty, so nothing was added.',
  ref_dash:
    'The branch name "{name}" of {id} starts with a dash, which git would read as an option. Nothing was added.',
  ref_name: 'The branch name "{name}" of {id} is not one git accepts. Nothing was added.',

  branch_moved:
    'The branch {branch} changed after you approved it, so Otea added nothing. An agent has to hand it in again for you to review.',
  branch_gone:
    'The branch {branch} is gone, so Otea added nothing. An agent has to bring it back and hand it in again for you to review.',
  nochange_moved:
    'You approved {id} with no code change, but the branch got a commit after that which nobody reviewed. Nothing was added; an agent has to hand it in again for you to review.',
  copy_merge_foreign:
    'The copy of {id} has a merge half done that is not Otea’s, so it did not add it from there.',
  copy_merge_stuck:
    'The copy of {id} has a merge of {base} that did not finish and could not be undone, so Otea did not add it from there.',
  copy_dirty: 'The copy of {id} has changes nobody saved, so Otea did not add it from there.',
  copy_off_branch: 'The copy of {id} is not on its branch any more, so Otea added nothing.',

  fetch_failed:
    'Your online repository did not answer, so Otea could not add {id}. Check your connection and try again.',
  base_moved_no_copy:
    '{base} moved after you approved {id} and its copy is gone, so Otea cannot merge it: an agent merges {base} into the branch and hands it in again.',
  merge_failed:
    'Otea could not merge {base} into {branch}, and it is not a conflict. See the technical details.',
  merge_unchecked_no_copy:
    'The branch holds a merge Otea has not tested and its copy is gone, so it cannot test it: an agent hands it in again.',
  copy_changed:
    'The copy of {id} changed while its tests ran, so what was tested is not what would be added. Nothing was added.',
  branch_push_failed:
    'Otea merged {base} into the branch but could not send the branch to your online repository.',
  branch_push_silent:
    'Otea merged {base} into the branch but your online repository did not answer in time.',
  gate_refused: 'The rule that keeps {base} to what you approved refused it.',
  gate_unreadable: 'Otea could not check what would be added, so it added nothing.',

  local_changes:
    'Your folder has changes to files git follows ({files}), so {base} was not moved. Put them aside or save them and try again.',
  local_changes_more:
    'Your folder has changes to files git follows ({files} and {more} more), so {base} was not moved. Put them aside or save them and try again.',
  local_changes_unnamed:
    'Your folder has changes to files git follows, so {base} was not moved. Put them aside or save them and try again.',
  local_elsewhere:
    'Your folder is on {on}, not on {base}, so {base} was not moved. Switch to {base} and try again.',
  local_elsewhere_unnamed:
    'Your folder is on another branch, not on {base}, so {base} was not moved. Switch to {base} and try again.',
  local_collides:
    '{paths} would replace a file you keep out of git in your folder, so {base} was not moved. Move it aside and try again.',
  local_collides_many:
    '{paths} would replace files you keep out of git in your folder, so {base} was not moved. Move them aside and try again.',
  local_diverged:
    'Your {base} has commits of its own that what you approved does not hold, so it was not moved: a merge or a rebase there is yours to choose.',
  local_moved_meanwhile:
    'Your folder changed while {base} was being moved, or git did not answer in time, so it was left as it was. Try again.',

  push_ok_not_held:
    'Git said the send worked, but your online repository does not have the change yet, so Otea did not close {id}. Look at your online repository first.',
  push_ok_unread:
    'The send worked, but Otea could not read your online repository to confirm it, so it did not close {id}.',
  push_silent_unknown:
    'Your online repository did not answer and Otea could not read it: it may or may not have received the change.',
  push_silent: 'Your online repository did not answer: it has not received the change yet.',
  remote_moved_often:
    'Your online repository changed {n} times while Otea tried to add {id}, so nothing was added.',
  remote_protected:
    'Your online repository does not take a direct push to {base}: it waits for a pull request or its own rules.',
  no_credentials:
    'Otea has no credentials for your online repository where it runs. Give them, or send it yourself.',
  push_refused: 'Your online repository refused the push of {id}.',
  not_landed: '{id} was not added.',
  // (what the last wait was is said after it, in the words of that wait: `reasonWords`)
  remote_gave_up: 'Otea tried {tries} times over {hours} h and gave up.',

  base_lacks: '{base} does not have the change yet, so Otea did not close {id}.',
  close_git_silent: 'Git did not answer, so Otea did not close {id}.',
  landed_not_closed: '{id} was added to {base}, but Otea could not close it. An agent closes it.',
  nothing_not_closed:
    'You approved {id} with no code change, but Otea could not close it. An agent closes it.',
  main_holds_sent_back:
    '{base} already holds a change of {id}, although you sent it back: Otea sent it before your send-back reached it. Nothing else changed. If you do not want it in {base}, undo it there yourself (the commit is in the History); {id} goes back to its agent for another round.',
  stopped_by_person:
    'What you did to {id} while Otea was adding it stopped it before anything was sent.',
  landed_by_other:
    '{base} already had what you approved of {id}, sent by someone else: Otea sent nothing, it only closed the item.',
  base_holds_other:
    '{base} already holds a change of {id} that is not what you approved: someone sent it, and Otea closed nothing. It is yours to look at.',
  merge_unchecked_manual:
    '{base} was merged into the branch of {id} and Otea ran no test on the merge: every test of this project needs a screen or a service Otea cannot start.',
  signing_required:
    'Your repository requires signed commits, and the merge of {base} into the branch of {id} cannot be signed without opening a prompt. Merge it yourself (or have an agent do it) and try again.',
  checks_busy:
    'Another process is running the tests of {id}, so Otea did not add it yet: it tries again after.',
};

type Words = { [K in ReasonKey as `landing.reason.${K}`]: string };

export const landing = Object.fromEntries(
  (Object.keys(REASONS) as ReasonKey[]).map((key) => [
    `landing.reason.${key}`,
    key in forPeople ? forPeople[key as keyof typeof forPeople] : REASONS[key],
  ]),
) as Words;
