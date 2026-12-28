import { NO_WORKER, NO_WORKER_CAP } from '../../../../src/core/no-worker.ts';

// The common area of the English catalog.
export const common = {
  // Shared
  'common.loading': 'Loading…',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.close': 'Close',
  'common.failed': 'Failed',
  'common.noFields': 'No fields.',
  'common.items': 'Items',
  'common.more': '{count} more',
  'common.files': { one: '{count} file', other: '{count} files' },
  'common.dragToResize': 'Drag to resize · double-click resets',
  'crash.title': 'Something failed and Otea cannot show this page.',
  'crash.body': 'Reload the page. What you typed and Otea had saved on this device is still there.',
  'crash.reload': 'Reload',
  'common.reasonFor': 'Reason for moving to {state}',
  'common.moveTo': 'Move to {state}',
  'common.closeAs': 'close as',

  // Errors the UI words itself (a server's refusals: refusal.* below)
  'error.unreachable': "Can't reach Otea. Is `otea serve` running?",
  'error.signIn': 'This browser is not signed in. Run `otea open` to act from it.',
  'error.readSignIn': 'This browser is not signed in. Run `otea open` to open the desk from it.',
  'error.requestFailed': 'Request failed with {status}',
  'error.refusedInEnglish': 'Otea did not accept it: {why}',
  'refusal.answer.withdrawn':
    'The assistant took that question back: it no longer waits for an answer.',
  'refusal.answer.answered': 'You already answered that question.',
  'refusal.answer.needsWords': 'That option needs your own words: write them in the box.',
  'refusal.answer.empty': 'Write your answer first.',
  'refusal.answer.tooLong': 'Your answer is too long. Make it shorter, or attach it as a file.',
  'error.getFailed': 'GET {path} failed with {status}',

  // Top bar
  'app.brand': 'otea, all items',
  'app.modules': 'Modules',
  'app.studio': 'Studio',
  'app.newItem': 'New item',
  'app.noModule': 'No module named {name}.',
  'connection.connecting': 'Connecting…',
  'connection.live': 'Live',
  'connection.reconnecting': 'Reconnecting…',

  // Whose turn
  'turn.you': 'you',
  'turn.yours': 'your turn',
  'turn.agent': '{agent}’s turn',
  'turn.anAgent': 'an agent’s turn',
  'turn.agentGeneric': 'agent’s turn',
  'turn.closed': 'closed',
  'node.you': 'Your turn',
  'node.working': 'Agent working',
  'node.queued': 'Agent queued',
  'node.incomplete': 'Agent: incomplete',
  'node.done': 'Done',
  'node.discarded': 'Discarded',
  'state.inReview': '{step} · in your review',
  'actor.human': 'human',
  'actor.agent': 'agent',

  // Time
  'time.minutes': '{count}m',
  'time.hours': '{count}h',
  'time.days': '{count}d',
  'age.now': 'now',
  'age.yesterday': 'yesterday',
  'ago.now': 'just now',
  'ago.time': '{time} ago',
  'lease.left': '{time} left',
  'lease.expired': 'lease expired',
  'lease.heldBy': 'held by {holder}',
  'lease.heldUntil': 'held by {holder} until {time}',
  'lease.heldExpired': 'held by {holder}, its lease expired at {time}',
  'listen.none': 'nobody is listening',
  'listen.setAside': 'set aside by {agent}',
  'listen.lead': 'Nobody is listening.',
  // A connected agent that is not in otea wait (it just handed off): said calmly.
  'listen.connectedQueue': {
    one: 'queued: {agent} is connected',
    other: 'queued: {count} agents are connected',
  },
  'listen.connected': {
    one: '{agent} is connected; it will see it when it waits again.',
    other: '{count} agents are connected; they will see it when they wait again.',
  },
  // The words for an agent: the server's (src/core/agent-status.ts), and no other.
  'agent.status.working': 'working',
  'agent.status.listening': 'listening',
  'agent.status.connected': 'connected',
  'agent.status.silent': 'quiet',
  'agent.status.away': 'away',
  'listen.noAgents': 'no agent is connected',
  'listen.noAgentsLead': 'No agent is connected.',
  'listen.noAgentsNotice':
    'No agent is connected: this waits here until one connects and takes the next step.',
  // With no assistant to launch one, the person opens the agent: it says where (the board).
  'listen.noAgentsOpen': 'open an agent on the {board} board',
  'listen.noAgentsLeadOpen': 'No agent is connected: open one on the {board} board.',
  'listen.noAgentsOpenNotice':
    'No agent is connected. Open an agent on the {board} board: this waits here until it takes the next step.',
  // The same, while the assistant is there (D-596db5): it takes no item, so it is never «an agent
  // connected», and the sentence never says nobody is.
  'listen.assistant.listening': 'listening',
  'listen.assistant.connected': 'connected',
  'listen.noWorkers': NO_WORKER.en,
  'listen.noWorkersLead': `${NO_WORKER_CAP.en}; your assistant is {assistant}.`,
  'listen.noWorkersNotice': `${NO_WORKER_CAP.en}; your assistant is {assistant}. This waits here until a worker connects and takes the next step.`,
  'listen.busy': { one: 'queued: {agent} is working', other: 'queued: {count} agents are working' },
  'listen.busyLead': {
    one: '{agent} is working on another item; it will see this when it waits again.',
    other: '{count} agents are working on other items; they will see this when they wait again.',
  },
  'listen.activeLead': {
    one: '{agent} is at work and will see it when it waits again.',
    other: '{count} agents are at work and will see it when they wait again.',
  },
  'listen.notice':
    '{lead} No agent is listening right now: this stays here until one comes back. {next}',
  'listen.unheardNext.assistant': 'Your assistant starts another if needed.',
  'listen.unheardNext.asks': 'Your assistant asks you before starting another.',
  'listen.unheardNext.you': 'Ask your agent to keep listening.',
  // Who opens the workers, with the assistant there.
  'listen.starts.assistant': 'Your assistant starts them when there is work.',
  'listen.starts.asks': 'Your assistant asks you before starting them.',
  // The most agents at once is reached: nobody starts another yet.
  'listen.starts.full': 'The most agents you allow are at work: this waits for a free place.',
  'listen.unheardNext.full': 'The most agents you allow are at work: this waits for a free place.',
  'listen.starts.off': 'Your assistant starts none: open one yourself.',
  'listen.starts.idle':
    'Your assistant is not listening now, so it starts none: open one yourself.',
  'listen.working': {
    one: '{agent} is working; it will see it when it waits again.',
    other: '{count} agents are working; they will see it when they wait again.',
  },
  // The agent the answer is for is not here (others are).
  'listen.left':
    '{agent} is not listening now. Your answer stays on the item: whoever takes it reads it.',
  // Nobody is known to have it: no agent is named.
  'listen.anyone': 'Your answer stays on the item: whoever takes it reads it.',
  // Whom the answer is for holds the item and gave no sign for a while: it has not left.
  'listen.holds': '{agent} has this item; it will see it when it is back.',
  // The same, where Otea may free the item if it does not come back: no promise that it sees it.
  'listen.mayFree':
    '{agent} has this item. If it does not come back, Otea frees it and whoever takes it reads your answer.',
  'severity.bars': 'Severity {level} of 4',
  'severity.named': 'Severity {value}, {level} of 4',

  // Moves
  'move.aria': 'Actions',
  'move.none': 'No moves from this state.',
  'move.more': { one: '{count} more', other: '{count} more' },
  'move.moreTitle': 'More moves',
  'move.waits': {
    one: 'waits for {count} open child',
    other: 'waits for {count} open children',
  },
  'move.waitsBlockers': {
    one: 'waits for {count} open blocker',
    other: 'waits for {count} open blockers',
  },
  'move.andBlockers': {
    one: 'and {count} open blocker',
    other: 'and {count} open blockers',
  },
  'move.closesAs': 'closes the item as {as}',
  'move.closes': 'closes the item',
  'move.leaves': 'it leaves Your turn',
  'move.comes': 'it comes to Your turn',
  'move.asksReason': 'asks a reason first',

  // When, as a row says it (derive/when.ts): how long the agent has had it, or how long it has been
  // where it is. The lease is for the tooltip and the details, said as the lease it is, never as a
  // guess at when the work will be done (rc16 D-9b31c6, D-7cb02e)
  'when.since': 'for {time}',
  'when.left': 'lease: {time} left',
  'when.hoursMinutes': '{hours} h {minutes} min',
  'when.hours': '{hours} h',
  'when.minutes': '{minutes} min',
  'when.expired': 'lease expired',
  // What the agent said of a long step (otea heartbeat --doing): its own words, as they came.
  'notice.line': '{doing}, since {time} · said it would take {span}',
  'notice.short': '{doing} · since {time}',
  // A holder known only through its session that gave no sign for a few minutes: how long, no more.
  'quiet.line': 'no sign for {span} · {session}',
  'quiet.short': 'no sign for {span}',
  // All Otea knows of the session of a quiet agent: it does not say that agent works (several share one).
  'session.open': 'session open',
  'session.closed': 'session closed',
  'session.unknown': 'not known if still connected',
  'when.gone': 'left at {time}',
  'when.lapsed': 'lease ran out · back in the queue',
  'when.now': 'now',
  'when.yesterday': 'yesterday',
  'when.days': { one: '{count} day', other: '{count} days' },
  // The lanes' names over a list
  'lanes.agents': 'AI',
  'lanes.you': 'you',
  'lanes.assistant': 'as',
  // Marks and toasts (kit)
  'mark.you': 'you',
  'toast.undo': 'Undo',
  'toast.close': 'Close notice',
  'toast.more': 'see more',
  'toast.less': 'see less',
  // Said once to a screen reader with a toast that offers a move: the key that reaches it.
  'toast.reach': 'Press Alt+Shift+Z to go to “{move}”.',
  // A refusal from the server, worded from its code and details (ui/src/refusals.ts); the
  // server's English message is for agents and the CLI.
  'refusal.itemMissing': 'There is no item {item}.',
  'refusal.handoff': 'Not handed off {item}: {why}.',
  'refusal.approval': 'Not approved {item}: {why}.',
  'refusal.why.missing': { one: 'missing {list}', other: 'missing {list}' },
  'refusal.why.fresh': 'new this round',
  'refusal.why.unchecked': 'every box ticked',
  'refusal.why.unproved': 'a proof for {list}',
  'refusal.why.group': {
    one: 'at least {min} of {list}{fresh}; {count} attached',
    other: 'at least {min} of {list}{fresh}; {count} attached',
  },
  // What a group says of the files its counting discards: every part new each round, or some.
  'evidence.fresh.all': ', each new this round',
  'evidence.fresh.some': ', new this round: {names}',
  'refusal.why.note': 'a note',
  'refusal.why.part': 'its part {list} is not finished',
  'refusal.why.partsUnmerged': {
    one: 'its part {list} has not landed yet',
    other: 'its parts {list} have not landed yet',
  },
  'refusal.why.allParts': {
    one: 'its {count} part is not finished: {list}',
    other: 'its {count} parts are not finished: {list}',
  },
  'refusal.why.someParts': {
    one: '{count} of its {total} parts is not finished: {list}',
    other: '{count} of its {total} parts are not finished: {list}',
  },
  'refusal.why.blockers': {
    one: '{list} blocks it and is not finished',
    other: '{list} block it and are not finished',
  },
  'refusal.why.blockersUnmerged': {
    one: '{list} blocks it and has not landed yet',
    other: '{list} block it and have not landed yet',
  },
  'link.unmerged': 'Done, not landed yet',
  'refusal.drop': 'Not discarded {item}: {why}.',
  'refusal.drop.notOpen': 'it has already ended',
  'refusal.drop.reason': 'say why',
  'refusal.drop.motive': 'pick a motive ({motives})',
  'refusal.drop.notDroppable': 'only the person discards items here',
  'refusal.drop.notRelayable': 'on {board} the person discards items from the item’s page',
  'refusal.sendBackReason': 'Not sent back {item}: say what to change.',
  'refusal.wayBackReason': '{item} was not taken back: say why.',
  'refusal.noWay': '{item} cannot go that way from here.',
  'refusal.noWayNamed': '{item} has no way “{way}” from {step}.',
  'refusal.handedAgain':
    'Not moved {item}: something new was handed in since you read it. Look at it again.',
  'refusal.movedSince':
    'Not moved {item}: it went to another step since you read it. Look at it again.',
  'refusal.changedFile':
    'Not approved {item}: {files} is not the file handed in. Reload the page: beside Approve it is named, and there you can approve all the same or send it back.',
  'refusal.cardMoved':
    '{item} already moved since this was asked: nothing was done. Ask the assistant again or do it from the item.',
  'refusal.notDoing': 'Nobody is working on {item}: it waits for a review or has ended.',
  'refusal.notReview': '{item} is not waiting for a review.',
  'refusal.unknownStep': '{item} stands in a step the board no longer has.',
  'refusal.notYourTurn': 'Not your turn: {who} does {step} on {item}.',
  'refusal.ownStep':
    '{who} may not relay the decision on {item}: it did {step} in this round. You make it.',
  'refusal.ownReview':
    '{who} may not review {step} on {item}: it did it in this round. Another agent reviews it.',
  'refusal.notYourReview': 'Not your turn: {who} reviews {step} on {item}.',
  'refusal.thePerson': 'the person',
  'refusal.thisStep': 'this step',
  'refusal.frozen':
    'Not updated {item}: its {part} is frozen here; it changes only while {steps} is being done.',
  'refusal.laterField':
    'Not updated {item}: {part} is filled in {step}, a later step, so it stays as it is while {review} is in review; fill it once the item gets there.',
  'refusal.closed': '{item} has ended: it takes no more changes.',
  'refusal.noPick': 'Not approved {item}: it is a decision, pick one of its options on its page.',
  'refusal.draftNotPublished':
    '{item} closes when you publish the board {board}: try it and publish it in Studio.',
  'refusal.undo': 'Not undone {item}: {why}.',
  'refusal.undo.notMoved': 'it has not moved',
  'refusal.undo.alreadyUndone': 'its last move is already undone',
  'refusal.undo.notYours': 'its last move is not yours',
  'refusal.undo.notFrom': 'its last move was another one',
  'refusal.undo.tooOld': 'the move is too old to take back',
  'refusal.undo.notRelease': 'its last change was not a restart or a reassign',
  'refusal.undo.notYourRelease': 'you did not restart it',
  'refusal.undo.releaseTooOld': 'it is too late to take it back',
  'refusal.undo.leaseLost': 'its lease cannot be given back',
  'refusal.notStuck': '{item} is not stuck: {holder} holds it.',
  'refusal.notStuckFree': '{item} is not stuck: no lease of it ran out.',
  'refusal.notSetAside': '{item} is no longer set aside.',
  'refusal.agentName':
    '“{name}” cannot name an agent: use up to 40 lowercase letters, digits and single dashes, starting with a letter (not “you” or “human”).',
  'refusal.move.none': 'There is no such move from here.',
  'refusal.move.reason': 'This move needs a reason.',
  'refusal.move.notAllowed': 'You may not make this move.',
  'refusal.fieldsMissing': { one: 'Fill in {list} first.', other: 'Fill in {list} first.' },
  'refusal.childrenOpen': {
    one: '{item} cannot move on: {count} of its {total} children is open: {list}.',
    other: '{item} cannot move on: {count} of its {total} children are open: {list}.',
  },
  'refusal.blockersOpen': {
    one: '{item} cannot move on: {list} blocks it and is open.',
    other: '{item} cannot move on: {list} block it and are open.',
  },
  'refusal.selfLink': 'Not linked: {item} cannot be linked to itself.',
  'refusal.alreadyLinked': 'They are already linked that way.',
  'refusal.parentExists': 'Not linked: {item} is already part of {parent}; remove that link first.',
  'refusal.linkCycle': 'Not linked: it would close a loop.',
  'refusal.parentClosed': 'Not linked: {parent} has ended and takes no open part.',
  'refusal.parentBoard': 'Not linked: the parts of {parent} go on {board}.',
  'refusal.parentElsewhere': 'Not linked: {item} and {parent} are on different boards.',
  'refusal.noLink': 'That link no longer exists.',
  'refusal.parentRequired': 'Not created: each {item} is always part of one {parent}.',
  'refusal.parentRequiredAny': 'Not created: it has to be part of another item.',
  'refusal.draftChanged':
    'The draft changed since you opened it (an agent handed in its board, or another window saved it): reload to see it.',
  'refusal.boardChanged':
    'The board changed since this draft started: it is at version {version} now.',
  'refusal.boardUnpublished':
    'The board changed since this draft started: it is not published now.',
  'refusal.draftInvalid': 'The draft could not be read as a board: reload the editor.',
  'refusal.draftBadId':
    '“{part}” has an id Otea cannot use. Ask the agent to give it one with only lowercase letters, digits and _ (like docs_si, not docs-si) and hand the draft in again.',
  'refusal.draftUncompilable':
    'This board cannot be published as it is: ask the agent to check it and hand the draft in again.',
  'refusal.boardNameTaken': 'There is already a board called {name}.',
  'refusal.boardNameEmpty': 'A board needs a name.',
  'refusal.draftErrors': 'The draft has errors: fix them before you publish.',
  'refusal.restoreUsed': 'Not undone: items were created on the board since it was published.',
  'refusal.restoreStepLost':
    'Not undone: {item} stands in {step}, which version {version} does not have.',
  'refusal.restoreNameTaken': 'Not undone: another board is called {name} now; rename it first.',
  'refusal.boardArchived.item':
    '{item} is on {board}, an archived board: it is read-only. Restore the board to work on it.',
  'refusal.boardArchived': '{board} is archived: restore it to change it.',
  'refusal.boardBuiltin':
    '{board} is the project’s board for requests: it is not archived or deleted.',
  'refusal.boardSplitChild':
    '{parent} divides into {board}: archive, restore or delete {parent} and {board} goes with it.',
  'refusal.boardHasItems': {
    one: '{board} has 1 item: archive it first, then delete it.',
    other: '{board} has {count} items: archive it first, then delete it.',
  },
  'refusal.boardDeleteConfirm': {
    one: 'Deleting {board} deletes 1 item: type the board’s name to confirm.',
    other: 'Deleting {board} deletes {count} items: type the board’s name to confirm.',
  },
  'refusal.boardNotArchived': '{board} is not archived.',
  'refusal.questionChanged': 'This question has changed. See the new one and answer it.',
  'refusal.deskOnly':
    'Only the browser on this computer, signed in with `otea open`, changes the project setup.',
  'refusal.note.notPerson': 'No note left on {item}: only you leave notes.',
  'refusal.note.notAgent': 'Not answered: the agent answers the notes on {item}.',
  'refusal.note.empty': 'No note left on {item}: it has no text.',
  'refusal.note.notWorking': 'No note left on {item}: no agent is doing a step on it now.',
  'refusal.note.notReviewing':
    'No change proposed on {item}: it is not in your review any more (an agent may already be working on it). Propose it when it is handed in.',
  'refusal.note.went': 'Note unchanged on {item}: it already went with the review you left it in.',
  'refusal.note.moved': 'No note left on {item}: it was written on an earlier hand-in.',
  'refusal.note.anchor': 'No note left on {item}: that piece is not of this round any more.',
  'refusal.unexpected': 'Something went wrong on the server. Try again.',
  'refusal.badRequest': 'Otea did not understand the request. Reload the page and try again.',
  'refusal.otherOrigin': 'Otea takes changes only from its own page.',
  'refusal.tooLarge': 'A file is over the evidence size limit.',

  // Marks on an attached picture (components/mark)
  'markup.open': 'Mark {name}',
  'markup.openMarked': {
    one: 'Mark {name} (1 mark)',
    other: 'Mark {name} ({count} marks)',
  },
  'markup.count': { one: '1 mark', other: '{count} marks' },
  'markup.title': 'Mark {name}',
  'markup.done': 'Done',
  'markup.undo': 'Undo',
  'markup.undone': 'Undone.',
  'markup.tool': 'Mark',
  'markup.add': 'Add a zone',
  'markup.hint': 'Click a point or drag a zone.',
  'markup.hintTouch': 'Tap or drag to mark. Two fingers move and zoom.',
  'markup.hintOff': 'Drag to move the picture.',
  'markup.zoom': 'Zoom',
  'markup.zoomIn': 'Zoom in',
  'markup.zoomOut': 'Zoom out',
  'markup.fit': 'Fit',
  'markup.note': 'Mark {n}',
  'markup.placeholder': 'What about this place?',
  'markup.save': 'Save',
  'markup.remove': 'Delete mark',
  'markup.delete': 'Delete mark {n}',
  'markup.removed': 'Mark {n} deleted.',
  'markup.list': 'Marks',
  'markup.none': 'No marks yet.',
  'markup.cover': 'Cover a part',
  'markup.coverHint': 'Drag over what should not be seen. Tap a box to remove it.',
  'markup.covers': 'Covered parts',
  'markup.covered': 'Covered part {n}',
  'markup.uncover': 'Remove covered part {n}',
  'markup.uncovered': 'Covered part {n} removed.',
  'markup.pictures': 'Attached pictures',
  'markup.prev': 'Previous picture',
  'markup.next': 'Next picture',
  'markup.of': '{n} of {total}',
  'markup.keys':
    'Arrows move the mark, Alt and arrows resize it, Delete removes it, Enter edits its note. Escape closes the note and keeps its words.',
  'markup.cannotDraw': 'This picture could not be opened: {name}',
  'markup.notes.label': 'Notes marked on {name}',
  'markup.from.message': 'Marked in your message',
  'markup.from.note': 'Marked in your note {ref}',
  'markup.from.item': 'Marked on {ref}',
  'markup.part': 'Part',
  'markup.partOf': 'Showing part of a longer picture.',
  'markup.goMark': 'Show mark {n} in the picture',
  'markup.saved': 'Marks saved on {name}',
  'markup.saveFailed': 'Marks not saved: {why}',
  'markup.seen.given': '{agent} received your marks.',
  'markup.seen.next': '{agent} receives your marks at its next command.',
  'markup.seen.done':
    '{agent} already handed this in: it receives your marks if it runs another command, and so does whoever takes the item next.',
  'markup.seen.waits': 'Whoever takes this item reads your marks.',
  'markup.seen.unread': 'No agent read your marks.',
  'markup.elsewhere':
    'These marks changed on another device. Both versions are here: check them, then Done.',
  'markup.moved':
    'The marks on {name} changed on another device. Yours are kept: open that picture to see both.',
  'markup.closedNotice':
    'The item closed before your marks on {name} were saved. Your notes are kept on that picture.',
  'markup.notSaved': 'Not saved',
  'markup.retry': 'Send again',
  'markup.seeNotes': 'See the notes',
  'markup.resend': 'Marks on {name} not saved: send them again',
  'markup.closed.title': 'Marks not saved',
  'markup.closed.why': 'The item closed, so your marks on {name} were not saved.',
  'markup.closed.words': 'Your notes',
  'markup.closed.copy': 'Copy the notes',
  'markup.closed.copied': 'Copied',
  'markup.closed.copyFailed': 'Could not copy. Select the notes above and copy them.',
  'markup.closed.discard': 'Discard',
  'markup.unsaved': 'Marks not saved on {name}',
} as const;
