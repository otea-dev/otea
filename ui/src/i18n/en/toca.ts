import { NO_WORKER, NO_WORKER_CAP } from '../../../../src/core/no-worker.ts';

// The toca area of the English catalog.
export const toca = {
  // Te toca and Atasco
  'toca.title': 'Your turn',
  'toca.atasco': 'Stuck',
  'toca.sec.atasco': 'Stuck',
  'toca.sec.preguntas': 'Questions for you',
  'toca.sec.revisiones': 'Reviews',
  'toca.sec.propios': 'Your own steps',
  'toca.sec.avisos': 'Reports from agents',
  'toca.sec.sinagente': `Boards where ${NO_WORKER.en}`,
  'toca.sec.encamino': 'On the way',
  'toca.sec.otros': 'Waiting on others',
  'toca.sec.apartados': 'Set aside',
  'toca.sec.cerrados': 'Closed',
  'toca.gloss.encamino': 'with agents for now',
  'toca.gloss.otros': 'you asked someone else; not your turn',
  'toca.gloss.apartados': 'with nobody until someone takes them up',
  'toca.empty.otros': 'Nothing waits on anyone else.',
  'toca.empty.apartados': 'Nothing set aside.',
  'toca.act.otros': 'Waiting on {who}',
  'toca.act.otrosBack': 'Back to me',
  'toca.sub.otros': 'since you marked it',
  'toca.act.apartados': 'Nobody has it',
  'toca.gloss.cerrados': 'done and discarded',
  'toca.empty.atasco': 'Nothing stuck.',
  'toca.empty.preguntas': 'No questions.',
  'toca.empty.revisiones': 'Nothing to review.',
  'toca.empty.propios': 'No step of yours.',
  'toca.empty.encamino': 'Nothing on the way.',
  'toca.empty.cerrados': 'Nothing closed yet.',
  'toca.triage': 'Review one by one',

  // The dek
  'toca.numbers': 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen',
  'toca.dek.waiting': {
    one: '{n} thing has been waiting for you {since}.',
    other: '{n} things are waiting for you; the oldest {since}.',
  },
  'toca.dek.none': 'Nothing is waiting for you.',
  'toca.dek.handed': 'The agents handed over {n} today.',
  'toca.dek.handedNone': 'The agents handed nothing over today.',
  'toca.since.now': 'for a moment',
  'toca.since.minutes': 'for {minutes} min',
  'toca.since.hours': 'for {hours} h',
  'toca.since.yesterday': 'since yesterday',
  'toca.since.days': { one: 'for {count} day', other: 'for {count} days' },
  'toca.dekStuck.lead': { one: '{n} thing went quiet: ', other: '{n} things went quiet: ' },
  'toca.dekStuck.agent': '{agent} has been quiet for {time}',
  'toca.dekStuck.none': 'Nothing stuck: the agents keep checking in.',

  // A row's call to act and its small line
  'toca.act.atasco': 'Restart or reassign',
  'toca.act.preguntas': 'Answer',
  'toca.act.revisiones': 'Review',
  'toca.act.propios': 'Your step',
  'toca.act.encamino': 'Then you review it',
  'toca.act.waitsOn': 'Waits for {id}',
  'toca.act.agents': 'Goes on with agents',
  'toca.act.yours': "Then it's your turn",
  'toca.act.closes': 'Closes when done',
  'toca.act.done': 'Done',
  'toca.act.dropped': 'Discarded',
  'toca.sub.holds': 'held by {agent}',
  'toca.sub.asks': '{agent} asks',
  'toca.sub.hands': 'handed over by {agent}',
  'toca.sub.yourTurn': 'your turn',
  'toca.sub.then': 'then {agent} takes it',
  'toca.sub.thenAgent': 'then an agent takes it',
  'toca.sub.thenClose': 'then it closes',
  'toca.sub.does': '{agent} is on it',
  // The age beside it is since when: «quiet for a while» beside «now» contradicted itself
  // (D-60a891, D-8cb24c).
  'toca.sub.waitsFor': 'waiting for {agent}',
  'toca.sub.waitsAgent': 'waiting for an agent',
  'toca.sub.waitsKids': 'waiting for its children',
  'toca.sub.landsAfter': 'lands after {agent}',
  'toca.sub.landsAfterFiles':
    'changes the same files as {agent}, which lands first; then it comes back to you once, for the merge',
  'toca.sub.setAside': '{agent} set it aside for later',
  'toca.sub.bounced': 'it came back after you approved it',
  'toca.sub.bouncedRequest': 'it came back: the request changed after you approved it',
  'toca.sub.bouncedNote': 'it came back: you left a note after approving it',
  'toca.sub.bouncedRequestNote':
    'it came back: the request changed and you left a note after approving it',
  'toca.sub.merging': 'its agent merges main into it after {agent}; you review that merge once',
  'toca.sub.mergeOnly': 'main merged in: only the merge changed; the rest is what you approved',
  'toca.sub.mergeNothing': 'main merged in: the merge changed nothing; it is what you approved',
  'toca.sub.mergeIn':
    'back after another change landed, to merge main; Otea did not check what else changed',
  'toca.sub.didIt': 'done by {agent}',
  'toca.sub.closedBy': 'closed by {agent}',
  'toca.sub.closedByYou': 'closed by you',
  'toca.sub.closedRelayed': 'closed, relayed by {agent}',
  // The right-hand column already says «lease expired»: who and since when, short, so the row does
  // not cut the text.
  'toca.quiet': '{time} ago · {session}',
  // Approved, and Otea could not add it to the project for a reason only the person can settle.
  'toca.landWaits': 'approved · not added yet',
  'toca.heldInMain': 'sent back · {base} already holds it',
  // «Try again» on an approved item Otea could not add to the project
  'land.try': 'Try again',
  'land.trying': 'Trying…',
  'land.tried.landed': 'Done: it is in {base} now.',
  'land.details': 'Technical details',
  'land.tried.nothing': 'It was approved with no code change: nothing was merged, and it is done.',
  'land.tried.not': 'Not in your project yet. {why}',
  'land.tried.failed': 'Otea could not try just now. Try again in a moment.',
  // The assistant's card on a review that waits: the same decision, offered a second way (D-1a5bdc).
  'toca.card.send_back': 'the assistant offers to send it back',
  'toca.card.return': 'the assistant offers to return it to an agent',
  'toca.card.drop': 'the assistant offers to drop it',
  // Its holder's session ended while its lease still ran (D-448242): nobody is on it.
  'toca.left': '{agent} left at {time}',
  'toca.sub.nobody': 'nobody is on it',
  'toca.sub.leftQueued': '{agent} left; waiting for an agent',
  'toca.replied': '{agent} answered',
  'toca.round': 'round {n}',

  // What waits for you that is no item: a question on an Inbox note, one of the assistant's
  'toca.off.bandeja': 'Note',
  'toca.off.assistant': 'assistant',
  'toca.off.asked': 'your assistant’s question in the conversation',
  'toca.off.closed.done': '{id} is already done',
  'toca.off.closed.discarded': '{id} is already dropped',
  'toca.off.closed.unmerged': '{id} is already approved, not merged yet',
  'toca.off.about': 'Your assistant has an open question about this item in the conversation:',
  'toca.off.report': 'Notice',
  'toca.act.report': 'Read',
  'toca.off.worker': NO_WORKER_CAP.en,
  'toca.act.worker': 'Open a session',
  'toca.act.workerAssistant': 'Your assistant is on it',
  'toca.act.workerAsks': 'Your assistant asks you',
  'toca.act.workerFull': 'Waits for a free place',
  'toca.sub.reports': '{agent} reports',
  // Said by an agent Otea does not know as one of the project's (no profile, no role, no work on an
  // item), so you did not start it: apart, marked, and in no number of what waits for you.
  'toca.sec.unverified': 'Notices from agents you did not start',
  'toca.gloss.unverified': 'Otea does not know these agents; they are not counted',
  'toca.gloss.unverifiedMore':
    'Otea does not know these agents; they are not counted. And {n} more not shown: dismiss these and the next ones appear',
  'toca.off.unverified': 'From an agent you did not start',
  'toca.sub.unverified': '{agent}, unverified',

  // The assistant is offline with things waiting for it
  'toca.secOff.title': '{name} is offline',
  'toca.secOff.waiting': '{what} waiting for it.',
  'toca.secOff.go': 'Open Assistant to bring it back',

  // After the project's first finished item: what people usually do next (once, then it is gone)
  'next.label': 'What to do next',
  'next.title': 'Your first item is finished',
  'next.body': 'A good start. Here is what usually comes next:',
  'next.pair': 'Pair your phone',
  'next.pairNote': 'Review and approve from wherever you are.',
  'next.board': 'Make another board',
  'next.boardNote': 'A way of working for another kind of work.',
  'next.agent': 'Invite another agent',
  'next.agentNote': 'More hands at once, each on its own work.',
  'next.dismiss': 'Not now',
  'next.once': 'This will not show again on this device.',

  // The phone, told when an agent has taken a task and none is paired (ui/src/phone-offer.ts)
  'phoneNote.label': 'Your phone',
  'phoneNote.first.title': 'You can step away',
  'phoneNote.first.body': 'From your phone you read, answer and approve what the agents hand you.',
  'phoneNote.review.title': 'This review can be done from your phone',
  'phoneNote.review.body': 'Pair it once and read, answer and approve from wherever you are.',
  'phoneNote.notices.on': 'It can send you notices once you turn them on in it.',
  'phoneNote.notices.off':
    'On your home network it shows everything but sends no notices; those need Tailscale.',
  'phoneNote.pair': 'Pair your phone',
  'phoneNote.later': 'Not now',
  'phoneNote.door': 'Use Otea on your phone',

  // No agent connected
  'toca.noAgents.title': 'No agent connected',
  'toca.noAgents.waiting': {
    one: 'One item is on an agent’s turn, waiting for someone to take it. Connect an agent and it starts there.',
    other:
      '{count} items are on an agent’s turn, waiting for someone to take them. Connect an agent and it starts with the oldest.',
  },
  'toca.noAgents.nothing':
    'Nothing waits for an agent right now. Connect an agent and it takes what reaches its turn.',
  // Where the assistant starts them, nothing asks to connect one: only what waits is counted.
  'toca.noAgents.count': {
    one: 'One item is on an agent’s turn, waiting for someone to take it.',
    other: '{count} items are on an agent’s turn, waiting for someone to take them.',
  },
  'toca.noAgents.none': 'Nothing waits for an agent right now.',
  // With the assistant there (D-596db5): no worker, and the assistant is not nobody.
  'toca.noWorkers.title': NO_WORKER_CAP.en,
  'toca.noWorkers.assistant': 'Your assistant is {assistant}; it takes no items.',
  // Where it starts them.
  'toca.noWorkers.starts.assistant':
    'Your assistant is {assistant}: it takes no items, but starts whoever does when there is work.',
  'toca.noWorkers.starts.full':
    'Your assistant is {assistant}: it takes no items, and the most agents you allow are at work, so they wait for a free place.',
  'toca.noWorkers.starts.asks':
    'Your assistant is {assistant}: it takes no items, and asks you before starting whoever does.',

  // An agent's activity line (in its sheet)
  'toca.agent.trace': 'The last two hours of {agent}',
  'toca.axis.from': '−2 h',
  'toca.axis.mid': '−1 h',
  'toca.axis.now': 'now',
  'toca.connect': 'Connect an agent',
  'toca.colophon':
    'Today they handed over {handed}, you approved {approved} and sent back {sent} with notes.',
  'toca.colophon.yesterday':
    'Yesterday they handed over {handed}, you approved {approved} and sent back {sent} with notes.',
} as const;
