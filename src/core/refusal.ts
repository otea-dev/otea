import type { Missing } from './board/engine.ts';
import type { Reason } from './board/phone-approval.ts';

// What a refusal says, as data. The error's message stays English, for agents and the CLI; the web
// UI words the refusal in the language on screen from its code and these details, never from the
// message. Names here (parts, steps, boards) are as the board or preset wrote them; ids are ids.
export type RefusalDetails =
  // An item the request names does not exist.
  | { kind: 'item_missing'; item: string }
  // A handoff that lacks what its step asks for, or whose waits do not hold.
  | { kind: 'handoff'; item: string; missing: Missing[] }
  // An approval whose waits no longer hold: a part reopened, a blocker added.
  | { kind: 'approval'; item: string; missing: Missing[] }
  // A send-back or a way back without a reason.
  | { kind: 'send_back_reason'; item: string }
  | { kind: 'way_back_reason'; item: string }
  | { kind: 'frozen_in_review'; item: string; step: string }
  // A merge marked on an item that is not Done, or marked already.
  | { kind: 'not_done'; item: string }
  | { kind: 'merged_already'; item: string }
  // A merge marked with a PR the forge says is not merged, or merges another branch.
  | { kind: 'pr_not_merged'; item: string; state: string }
  | { kind: 'pr_other_branch'; item: string; head: string }
  // A reopen on a board that protects no branch: nothing to reopen it for.
  | { kind: 'no_branch'; item: string }
  // A way the item does not have from where it stands, with the ways it has: on (`ways`) and, while
  // its step is being done, back to an earlier step (`back`).
  | {
      kind: 'no_way';
      item: string;
      way?: string;
      step?: string;
      ways?: string[];
      back?: string[];
    }
  // The item is not where the move starts: not being done, not in a review, or in a lost step.
  | { kind: 'not_here'; item: string; why: 'not_doing' | 'not_review' | 'unknown_step' }
  // Not this performer's turn: `who` is an agent's name, or undefined for the person.
  | { kind: 'not_your_turn'; item: string; step?: string; who?: string; review: boolean }
  // A relay of a human decision on a step the relaying agent (`who`) did itself in this round.
  | { kind: 'own_step'; item: string; step: string; who: string }
  // A review by an agent (`who`) of a step it did itself in this round: another agent reviews it.
  | { kind: 'own_review'; item: string; step: string; who: string }
  // A discard the board does not take.
  | {
      kind: 'drop';
      item: string;
      board: string;
      why: 'not_open' | 'reason_required' | 'motive_required' | 'not_droppable' | 'not_relayable';
      motives: string[];
    }
  // The protected branch (or its repository) cannot change at this step.
  | { kind: 'frozen'; item: string; part: string; steps: string[] }
  // A field only a later step hands off, written while an earlier step is in review: `step` hands
  // it, `review` is the step under review (names as the board wrote them).
  | { kind: 'later_field'; item: string; part: string; step: string; review: string }
  // A card of the assistant's asked about an item that has moved since (or whose step the person
  // left and came back to): nothing was done.
  | { kind: 'card_moved'; item: string }
  // A move made on a hand-in (or on none yet) after something else was handed in.
  | { kind: 'handed_again'; item: string }
  // Marks on a stored picture made over older ones than there are.
  | { kind: 'marks_moved'; item: string }
  // The same, where the item stands at another step than the hand-in read.
  | { kind: 'moved_since'; item: string }
  // An approval of files that are no longer the ones handed in, by a page that did not name them.
  | { kind: 'changed_file'; item: string; files: string[] }
  // An item that has ended takes no update.
  | { kind: 'closed'; item: string }
  // A Pedido closed as done while the board it drafts still waits as a draft: publishing the board
  // in Studio is what closes it.
  | { kind: 'board_unpublished'; item: string; board: string }
  // An undo the server no longer honours.
  | {
      kind: 'undo';
      item: string;
      why: 'not_moved' | 'already_undone' | 'not_yours' | 'not_from' | 'too_old';
    }
  | { kind: 'undo_release'; item: string; why: 'not_release' | 'not_yours' | 'too_old' | 'lost' }
  // Retomar or Reasignar on an item that is not stuck: still held, or never held.
  | { kind: 'not_stuck'; item: string; holder?: string }
  // Retomar on an item no agent set aside for later (or one taken up again since).
  | { kind: 'not_set_aside'; item: string }
  | { kind: 'agent_name'; name: string }
  // A preset workflow's move: no such move, not the performer's, or it needs a reason.
  // `from` and `to`: the states, by key.
  | {
      kind: 'move';
      why: 'no_move' | 'reason_required' | 'not_allowed';
      from?: string;
      to?: string;
    }
  // Evidence a file does not fit, or fits more than one of: the modules, by id.
  | { kind: 'modules'; modules: string[] }
  // Fields a create refused (missing, unknown or a value not allowed), by key.
  | { kind: 'invalid_fields'; fields: string[] }
  // A preset move that needs fields filled first; `labels` by language, when the preset gives them.
  | { kind: 'fields_missing'; fields: { key: string; labels?: Record<string, string> }[] }
  // A preset state that takes the item only once its children or blockers are closed.
  | {
      kind: 'links_open';
      item: string;
      links: 'children' | 'blockers';
      open: string[];
      total: number;
    }
  // Linking: to itself, twice, a second parent, a cycle, a closed parent, a part of the wrong board.
  | { kind: 'self_link'; item: string }
  | { kind: 'already_linked' }
  | { kind: 'parent_exists'; item: string; parent: string }
  | { kind: 'link_cycle' }
  | { kind: 'parent_closed'; parent: string }
  | { kind: 'parent_board'; item: string; parent: string; board?: string }
  | { kind: 'no_link' }
  // A part created alone on a board whose items are always part of another's.
  | { kind: 'parent_required'; item?: string; parent?: string }
  // Studio: the draft or the board changed under the editor, a name, a draft with errors.
  | { kind: 'draft_changed' }
  // A publish from the phone without the stamp of the draft it read (the phone always sends it).
  | { kind: 'stamp_required' }
  // A change to a board in use published from the phone without «Entiendo qué cambia»: why it is
  // better read on the computer, from the one rule the page reads too.
  | { kind: 'needs_understanding'; reasons: Reason[] }
  // The items of a removed step go where the plan suggests when the phone publishes: the steps
  // where the request asks for another place, or the plan has none.
  | { kind: 'phone_moves'; steps: string[] }
  // An undo from the phone of a publish that is not the one live now (it was undone already).
  | { kind: 'publish_undone' }
  // Otea's database stayed busy with another write: nothing was changed, ask again.
  | { kind: 'busy' }
  | { kind: 'draft_invalid' }
  // A draft that does not compile: the part or step whose id Otea cannot use, when one is named.
  | { kind: 'draft_uncompilable'; part?: string }
  | { kind: 'board_changed'; version: number | null }
  | { kind: 'board_name_taken'; name: string }
  | { kind: 'board_name_empty' }
  | { kind: 'draft_errors'; codes: string[] }
  | { kind: 'restore_used' }
  | { kind: 'restore_step_lost'; item: string; step: string; version: number }
  | { kind: 'restore_name_taken'; name: string }
  // No project at a folder or above it: `root` is where init would make one (its repo's root).
  | { kind: 'no_project'; root: string }
  // An init where a project in a folder above (`covering`) already covers `root`.
  | { kind: 'covered'; root: string; covering: string }
  // A setup change from a device other than this computer's signed-in browser.
  // `why`: a board the phone may not publish (app/phone-board.ts), when that is what it asked for.
  | { kind: 'desk_only'; why?: string }
  // The registry of projects stayed busy with another process: nothing was changed.
  | { kind: 'registry_busy' }
  // Archiving and deleting boards (app/board-archive.ts): an item or a board of an archived board
  // (read-only), Pedidos, a board another divides into, a delete that needs the name typed, a
  // board that still has items, one to restore with the board it was archived with.
  | { kind: 'board_archived'; board: string; item?: string }
  | { kind: 'board_builtin'; board: string }
  | { kind: 'board_split_child'; board: string; parent: string }
  | { kind: 'board_delete_confirm'; board: string; items: number }
  | { kind: 'board_has_items'; board: string; items: number }
  | { kind: 'board_not_archived'; board: string }
  // A note from the person, or an agent's answer to one, refused: left by someone other than the
  // person (or answered by someone other than an agent), without text, on an item no agent is
  // doing, or on evidence not attached to the item.
  | {
      kind: 'note';
      item: string;
      // `not_reviewing`: a change proposed with no review of the person's to go with. `went`: a
      // note that already went with the review it was left in. `moved`: a phone's note written on
      // another hand-in than the one on the item now.
      why:
        | 'not_person'
        | 'not_agent'
        | 'empty'
        | 'not_working'
        | 'not_reviewing'
        | 'went'
        | 'anchor'
        | 'moved';
    }
  // An agent's question to the person (otea ask) or its answer refused: asked by the person, an
  // empty one, off a step an agent is doing, while one already waits, or no question to answer; and
  // an agent's handoff while its question waits (`asking`).
  | {
      kind: 'question';
      item: string;
      why:
        | 'not_person'
        | 'not_agent'
        | 'empty'
        | 'too_long'
        | 'not_working'
        | 'asking'
        | 'none_open'
        | 'options'
        | 'option_text'
        | 'no_option'
        | 'not_asker'
        | 'stale';
    }
  // The person's answer to a question of the assistant's refused: taken back by the assistant, given
  // already, an option that needs their own words without them, none said, or too many.
  | { kind: 'answer'; why: 'withdrawn' | 'answered' | 'needs_words' | 'empty' | 'too_long' }
  // A rule of the person's refused (app/rules.ts).
  | {
      kind: 'rule';
      why:
        | 'too_long'
        | 'duplicate'
        | 'full'
        | 'gone'
        | 'general_boards'
        | 'no_board'
        | 'changed'
        // One of the two texts of a clash, a rule or a line of a file.
        | 'text_changed'
        | 'item_made';
    }
  // An option picked with a move refused: by an agent, off a review, with a send-back, on an item
  // with no options, or a letter its options do not have; or an approval that asks for a pick
  // made without one (no_pick).
  | {
      kind: 'choice';
      item: string;
      why:
        | 'not_person'
        | 'not_review'
        | 'not_forward'
        | 'no_options'
        | 'unknown_option'
        | 'no_pick';
    };
