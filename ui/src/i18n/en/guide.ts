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
  'guide.start.body':
    'Copy this text and paste it into your agent: it connects by itself and talks to you here.',
  'guide.start.tip': 'A new conversation works best.',
  'guide.start.points': 'the text to copy',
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
  'guide.agents.points': 'the agents button, at the top',
  'guide.agents.ask': 'How do I connect an agent and what does each one do?',
  'guide.agents.when': 'Appears when your assistant connects.',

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
  'guide.task.bodyPhone': 'You can let it work: whatever is yours, you read and approve from here.',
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
    'Approve it, or send it back with comments: you can comment on a line or an area.',
  'guide.review.tip':
    'Approving does not land it yet: if your board lands code, its last step does.',
  'guide.review.points': 'the Approve and Send back buttons',
  'guide.review.pointsPhone': 'the Approve and Send back buttons, at the foot',
  'guide.review.ask': 'What happens when I approve or send back an item?',
  'guide.review.when': 'Appears when an agent hands you something.',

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
  'guide.group.start': 'Start',
  'guide.group.start.note': 'First things, before you have anything.',
  'guide.group.first': 'First steps',
  'guide.group.first.note': 'The first time each thing happens.',
  'guide.group.later': 'Later',
  'guide.group.later.note': 'When the case comes.',
  'guide.group.news': 'What is new',
  'guide.group.news.note': 'What the latest versions brought.',
} as const;
