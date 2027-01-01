// The on-screen guide's area of the English catalog (G1): the box that comes when something enters
// play for the first time, and the guide's own page. Otea speaking: no first person, and nothing
// promised that the product does not do (no notices on a phone over the home network, «the agents»
// only where there are some). The words of each moment are read by the box and by the page alike:
// one source. A moment is title, body, tip, what it points at (said to a screen reader), and the
// question «Ask more» writes in the conversation's box.
export const guide = {
  'guide.ok': 'Got it',
  'guide.next': 'Next',
  'guide.ask': 'Ask more',
  'guide.off': 'Turn the guides off',
  'guide.offTitle': 'Guides off',
  'guide.offSaid': 'They stay in Preferences › Guide, to read whenever you like.',
  'guide.offGo': 'See the guide',
  'guide.back': 'Back to the guide',
  'guide.points': 'Points at',
  'guide.news': 'new in this version',

  'guide.start.title': 'Start with your assistant',
  'guide.start.body': 'Connect your agent on your computer: from then on it talks to you here.',
  'guide.start.tip': 'It uses your own account and plan.',
  'guide.start.points': 'how to connect your assistant',
  'guide.start.when': 'Appears in a project with no assistant yet.',

  'guide.talk.title': 'Tell it how you work',
  'guide.talk.body':
    'Speak to it as you would to your agent’s session. From what you say it designs the boards, the route between you and the agents, for your case.',
  'guide.talk.tip': 'Argue with them and change them any time.',
  'guide.talk.points': 'the conversation with your assistant and its box to write in',
  'guide.talk.ask': 'How do we build the boards for my case?',
  'guide.talk.when': 'Appears when your assistant connects.',

  'guide.agents.title': 'Who works here',
  'guide.agents.body':
    'Once you connect agents, you will see who is in and what each one does. They do the work; your assistant organises it.',
  'guide.agents.tip': 'Connect the first one once your board is published.',
  // Said to who already has a board (none to connect for, so it is the next thing) and to who
  // already has agents here (nothing to connect: it is a button to open).
  'guide.agents.tipBoard': 'Your board is published: you can connect the first one now.',
  'guide.agents.bodyHere':
    'Here you see who is in and what each one does. They do the work; your assistant organises it.',
  'guide.agents.tipHere': 'Open it to see what each one is doing.',
  'guide.agents.points': 'the agents button, at the top',
  'guide.agents.ask': 'How do I connect an agent and what does each one do?',
  'guide.agents.when':
    'Appears after the conversation, if you press Next, or when you publish your first board.',

  'guide.board.title': 'Your first board',
  'guide.board.body':
    'It is the route of every request: who does each step and when it is your turn.',
  'guide.board.tip': 'It is published: it can take requests now.',
  'guide.board.points': 'the steps of the board',
  'guide.board.ask': 'How do I change the steps of my board?',
  'guide.board.when': 'Appears when you publish your first board.',

  'guide.task.title': 'Your first task is under way',
  'guide.task.body':
    'You can go: Otea also opens on your phone, to read and approve what is yours.',
  'guide.task.bodyPaired':
    'You can let it work: what is yours to do you read and approve here, and from your phone.',
  'guide.task.bodyHere': 'You can let it work: whatever is yours, you read and approve from here.',
  'guide.task.tip': 'Leave it a note: it does not stop it.',
  'guide.task.points': 'the Leave a note button',
  'guide.task.ask': 'What do I do while the agent works, and how do I leave it a note?',
  'guide.task.when': 'Appears when an agent takes a task of yours.',

  'guide.toca.title': 'What is yours to do',
  'guide.toca.body':
    'A blue dot is something waiting for your decision. Once you decide, it moves on.',
  'guide.toca.tip': 'Open them one at a time: the count drops by itself.',
  'guide.toca.points': 'the first thing waiting for you',
  'guide.toca.ask': 'What is waiting for me and how do I decide it?',
  'guide.toca.when': 'Appears when something waits for your decision.',

  'guide.review.title': 'Your first review',
  'guide.review.body':
    'Approve it, or send it back with notes: you can leave one on a line or an area.',
  'guide.review.tip':
    'Approving moves it to the next step, or closes it when there is none. Landing code is a step of its own, when your board has one.',
  'guide.review.points': 'the Approve and Send back buttons',
  'guide.review.pointsPhone': 'the Approve and Send back buttons, at the foot',
  'guide.review.ask': 'What happens when I approve or send back an item?',
  'guide.review.when': 'Appears when an agent hands you something.',

  'guide.paperwork.title': 'What changes if you say yes',
  'guide.paperwork.body':
    'Each change has routine steps the agent does today. Say yes and, from the next task it takes, Otea does them: it makes the agent’s copy, runs the tests you accept and adds what you approve to the project (and to your online repository, if you have one).',
  'guide.paperwork.tip':
    'Otea adds nothing without your approval. You can change this later in Settings.',
  'guide.paperwork.points': 'Otea’s offer and its two answers',
  'guide.paperwork.ask': 'What changes if Otea does the routine steps?',
  'guide.paperwork.when':
    'Appears when Otea offers to take care of the routine around each change.',

  'guide.round2.title': 'What you sent back is here',
  'guide.round2.body':
    'Compare this round with the one before: side by side, overlaid or by difference.',
  'guide.round2.tip': 'What is new comes marked.',
  'guide.round2.points': 'the line of the rounds and Compare',
  // On a computer the line of the rounds is over the delivery.
  'guide.round2.bodyDesk':
    'Over the delivery you see which round you are on, and can compare side by side what changed since the one before.',
  'guide.round2.pointsDesk': 'the line of the rounds and Compare',
  'guide.round2.ask': 'How do I compare this round with the previous one?',
  'guide.round2.when': 'Appears when what you sent back returns.',

  'guide.renewed.title': 'A new session',
  'guide.renewed.body':
    'With this switched on, after an hour without use your assistant starts afresh with your rules and the latest messages. The older talk stays in Otea, and it looks it up when it needs to.',
  'guide.renewed.tip': 'You switch it on or off on your computer, in Settings under Assistant.',
  'guide.renewed.points': 'the line and what it keeps',
  'guide.renewed.ask': 'What do you keep when you start a new session?',
  'guide.renewed.when':
    'Appears the first time your assistant starts a new session after a while without use.',

  'guide.accounts.title': 'Your accounts',
  'guide.accounts.body':
    'Each account has its own sign-in and quota, and all of them share your settings, skills and MCP servers. Choose here which one this project’s assistant uses.',
  'guide.accounts.tip': 'Changing it starts a new session that knows the conversation.',
  'guide.accounts.points': 'your accounts',
  'guide.accounts.ask': 'What do my accounts share, and what stays apart?',
  'guide.accounts.when': 'Appears in Settings once you add a second account.',

  'guide.rules.title': 'Say it once',
  'guide.rules.body':
    'A rule about how you like to work is kept, and Otea gives it to each agent when its task calls for it.',
  'guide.rules.tip': 'They are all in the Rules tab, next to Topics.',
  'guide.rules.points': 'your rule',
  'guide.rules.ask': 'What rules do you keep for me, and how do I change them?',
  'guide.rules.when': 'Appears when the first rule is saved or proposed.',

  'guide.rounds.title': 'Rounds in one line',
  'guide.rounds.body':
    'It says which round you see. You can compare it with the one before, or open an earlier one from the list beside it.',
  'guide.rounds.tip': 'The line does not grow with more rounds.',
  'guide.rounds.points': 'the line of the rounds',
  'guide.rounds.ask': 'How do I compare this round with the previous one?',
  'guide.rounds.when': 'Appears when you open an item with more than one round.',

  'guide.quiet.title': 'An item with no news',
  'guide.quiet.body': 'No news does not say whether the agent still works.',
  // Said of an agent Otea knows left (its session ended), as the row says it.
  'guide.quiet.bodyGone': 'The agent left: its session has ended, so nobody is on this item.',
  'guide.quiet.tip': 'If you need it moving, resume it or give it to another agent.',
  'guide.quiet.points': 'the no-news line and the Resume and Reassign buttons',
  'guide.quiet.ask': 'What do I do with an item that has no news?',
  'guide.quiet.when': 'Appears when an item gives no sign and nobody is on it.',

  'guide.waiting.title': 'Waiting on someone else?',
  'guide.waiting.body':
    'This has waited for you {days} days or more. If it depends on someone else, mark it.',
  'guide.waiting.tip': 'It stands apart, with who and since when, and no longer counts as yours.',
  'guide.waiting.points': 'the Mark as waiting on someone else button',
  'guide.waiting.ask': 'How do I mark that something waits on someone else?',
  'guide.waiting.when': 'Appears when something of yours has waited {days} days or more.',

  'guide.nofit.title': 'This asks for another board',
  'guide.nofit.body':
    'A request that does not fit your board can have one of its own, with its own route.',
  'guide.nofit.tip': 'Your assistant drafted one: read it in Studio, then publish it.',
  'guide.nofit.points': 'the board your assistant drafted',
  'guide.nofit.ask': 'Why another board, and what changes when I publish it?',
  'guide.nofit.when': 'Appears when your assistant drafts another board next to yours.',

  'guide.tray.title': 'Closing is not quitting',
  'guide.tray.body': 'When you close the window, Otea keeps running in the system tray.',
  'guide.tray.tip': 'To really quit, open its icon in the tray and choose Quit Otea.',
  'guide.tray.points': 'a drawing of Otea’s icon in the tray and its menu',
  'guide.tray.ask': 'How do I quit Otea completely?',
  'guide.tray.when':
    'Appears the first time you close the app’s window (the desktop app on Windows and macOS only).',
  'guide.tray.picture': 'A drawing of Otea’s icon in the system tray, with its menu',
  'guide.tray.open': 'Open Otea',
  'guide.tray.switch': 'Switch project…',
  'guide.tray.quit': 'Quit Otea',

  'guide.space.title': '{name} takes more than 1 GB',
  'guide.space.body':
    'In Settings you can free the captures, videos and large files of items closed long ago: they wait 7 days in the trash before they are deleted. Text, notes and decisions stay.',
  'guide.space.tip': 'Nothing is freed unless you choose a time.',
  'guide.space.points': 'the project menu, where Settings is',
  'guide.space.ask': 'What does freeing disk space remove, and what stays?',
  'guide.space.when': 'Appears once for each project, when its data passes 1 GB.',
  'guide.space.go': 'Open Settings',

  // The editor's first visit: four boxes that follow one another with «Next».
  'guide.editor-route.title': 'The route of every item',
  'guide.editor-route.body':
    'Every item goes through these steps, from left to right. Agents work on the top line; on the bottom one it is your turn.',
  'guide.editor-route.tip': 'Nothing reaches the agents until you publish.',
  'guide.editor-route.points': 'the line of steps',
  'guide.editor-route.ask': 'How do I change the route of my board?',
  'guide.editor-route.when': 'Appears the first time you open a board’s editor.',

  'guide.editor-card.title': 'What each step asks',
  'guide.editor-card.body':
    'Here you choose who does the step and who reviews it, and what the agent has to hand in before it can go on.',
  'guide.editor-card.tip': 'A handoff missing a required part is refused.',
  'guide.editor-card.points': 'who does and reviews the step, and its handoff',
  'guide.editor-card.ask': 'How do I decide what the agent hands in at a step?',
  'guide.editor-card.when': 'Appears in the editor, with a step’s card open.',

  'guide.editor-reads.title': 'What the agent reads',
  'guide.editor-reads.body': 'This tab shows the exact text Otea gives an agent at this step.',
  'guide.editor-reads.tip': 'Change the step and it updates right here.',
  'guide.editor-reads.points': 'the preview’s tabs',
  'guide.editor-reads.ask': 'What does the agent read when it takes a step of my board?',
  'guide.editor-reads.when': 'Appears in the editor, beside the preview.',

  'guide.editor.title': 'Try it before you publish',
  'guide.editor.body':
    'Try lets you walk the board on a copy, playing the agent and yourself. Nothing is saved.',
  'guide.editor.tip': 'Publish gives the new version to the agents.',
  'guide.editor.points': 'the Try and Publish buttons',
  'guide.editor.ask': 'How do I try my board before publishing it?',
  'guide.editor.when': 'Appears when a board has changes that are not published.',

  'guide.lanes.title': 'Lanes, each on its side',
  'guide.lanes.body':
    'The conversation can keep your messages on the right and the assistant’s on the left, each in its own lane. This button changes it.',
  'guide.lanes.tip': 'Your view stays as it was until you press it.',
  'guide.lanes.points': 'the lanes button',
  'guide.lanes.ask': 'What changes with the lanes apart?',
  'guide.lanes.when': 'Appears in the conversation, until you press the lanes button.',

  'guide.direct.title': 'Your assistant can connect directly',
  'guide.direct.body':
    'Otea can now open your agent itself and pass it what you write: it answers at once, with no terminal and no text to paste, and you see its words as it writes them. It uses your account and your plan.',
  'guide.direct.tip': 'By hand still works: nothing changes unless you choose it.',
  'guide.direct.points': 'your assistant, in the sidebar',
  'guide.direct.ask': 'What changes if my assistant connects directly?',
  'guide.direct.when':
    'Shows if you connected your assistant by hand and this computer has an agent Otea can open.',
  'guide.direct.go': 'Choose how it connects',

  'guide.turns.title': 'Turns for heavy tasks',
  'guide.turns.body':
    'Several projects at work at once compete for the same computer. With turns on, agents ask for one before a heavy task and Otea orders them by what is free.',
  'guide.turns.tip': 'They come turned off: you turn them on in Settings, whenever you want.',
  'guide.turns.points': 'the project menu, where Settings is',
  'guide.turns.pointsShown': 'the switch for turns',
  'guide.turns.ask': 'What changes if I turn on turns for heavy tasks?',
  'guide.turns.when': 'Appears when agents are at work in two or more projects and turns are off.',
  'guide.turns.go': 'Open Settings',

  'guide.meter.title': 'How to read the resources',
  'guide.meter.body':
    'Blue is what agents use; grey is everything else. Tap it for the last 10 minutes and who is waiting for a turn, and why.',
  'guide.meter.bodyShort':
    'Here is how much of the CPU, RAM and GPU is in use. Tap it to tell the agents’ share from everything else and see who is waiting for a turn, and why.',
  'guide.meter.tip': 'There you also choose how much turns leave free for you.',
  'guide.meter.points': 'the resources meter, in the menu',
  'guide.meter.ask': 'How do I read the computer resources, and why is a task waiting?',
  'guide.meter.when': 'Appears the first time you see the meter, with turns on.',

  'guide.report.title': 'Tell us what fails',
  'guide.report.body':
    'With “Send feedback” you tell us what fails or what you would like, with a capture you can mark.',
  'guide.report.bodyPhone':
    'In Panel, with “Send feedback”, you tell us what fails or what you would like, with a picture you can mark.',
  'guide.report.tip': 'You see everything that leaves before you send it.',
  'guide.report.points': 'the Send feedback button',
  'guide.report.pointsPhone': 'the Panel button, where Send feedback is',
  'guide.report.when': 'Appears when you have an invitation to send feedback.',

  'guide.everywhere.title': 'Your turn, across your projects',
  'guide.everywhere.body':
    'Things are on your turn in more than one project now. With “All”, at the top of Your turn, you see them together, in the same sections as in each one, and a question is answered in its row.',
  'guide.everywhere.tip': 'What you open from another project has a way back to the list.',
  'guide.everywhere.points': 'the switch between this project and all, at the top of Your turn',
  'guide.everywhere.ask': 'What is my turn across all my projects?',
  'guide.everywhere.when': 'Appears when things are on your turn in two projects.',
  'guide.progress.title': 'Where an agent left it',
  'guide.progress.body':
    'An agent can write here what it tried and what is left. Whoever takes the item next reads it.',
  'guide.progress.tip': 'These are the agent’s words: Otea does not check them.',
  'guide.progress.points': 'the progress note',
  'guide.progress.ask': 'What is the progress note an agent leaves on an item?',
  'guide.progress.when': 'Appears the first time you open an item with a progress note.',

  'guide.language.title': 'Otea’s language',
  'guide.language.body':
    'Otea speaks your browser’s language until you choose one. Only the interface changes: boards, requests and what agents write stay in their own.',
  'guide.language.bodyAuto':
    'Your browser asked for this language ({tag}). Boards, requests and what agents write stay in their own.',
  'guide.language.tip': 'Change it in Preferences, under “language”.',
  'guide.language.tipPhone': 'Change it in Panel, under Preferences.',
  'guide.language.points': 'the Preferences button',
  'guide.language.pointsPhone': 'the Panel button, where Preferences is',
  'guide.language.when': 'Appears when Otea takes its language from your browser.',
  // The button that changes it there, always in the language it leads to.
  'guide.language.toEn': 'Switch to English',
  'guide.language.toEs': 'Cambiar a español',

  // The one question to who used Otea before it had guides.
  'guide.question.title': 'Otea now has guides',
  'guide.question.body':
    'Boxes like this one: when something comes into play, they say what it is and what you can do.',
  'guide.question.on': 'Leave them on',
  'guide.question.off': 'Turn them off',
  'guide.question.where': 'They are always in Preferences › Guide.',
  'guide.question.wherePhone': 'They are always in Panel › Preferences › Guide.',
  'guide.question.closing': 'Closing this leaves them on.',
  'guide.question.see': 'See the guide',
  'guide.question.close': 'Close',
  'guide.question.points': 'the Preferences button',
  'guide.question.pointsPhone': 'the Panel button, where Preferences is',

  // The guide's page, and its way in from Preferences.
  'guide.page.title': 'Guide',
  'guide.page.dek':
    'What Otea tells you on screen, gathered in the order you meet it. Read it here, or ask to be shown where it is.',
  'guide.page.switch': 'On-screen guides',
  'guide.page.hintOn': 'Each guide shows once, when it helps. Here they all are.',
  'guide.page.hintOff':
    'None shows by itself. All of them stay here, and “Show me where” works the same.',
  'guide.page.rearm': 'Show them again',
  'guide.page.rearmed': 'They will show again',
  'guide.page.show': 'Show me where',
  'guide.page.seenOn': 'Seen {date}',
  'guide.page.entry': 'Guide',
  'guide.page.read': 'Read the whole guide…',
  'guide.page.keyOpen': 'Open the guide',
  'guide.page.phoneNote': 'Guides that are for the desktop only are not listed here.',
  'guide.page.lane': 'The moments of the guide, in the order you meet them',
  'guide.page.shown': 'Here it is',
  'guide.page.known': 'You had already done this',
  'guide.page.newIn': 'New in {version}',
  'guide.page.notHere': 'That is not on screen right now. It shows when it applies.',
  'guide.group.start': 'Start',
  'guide.group.start.note': 'First things, before you have anything.',
  'guide.group.first': 'First steps',
  'guide.group.first.note': 'The first time each thing happens.',
  'guide.group.later': 'Later',
  'guide.group.later.note': 'When the case comes.',
  'guide.group.news': 'What is new',
  'guide.group.news.note': 'What the latest versions brought.',
} as const;
