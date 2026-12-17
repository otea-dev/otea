// The projects area of the English catalog: adding a project, deleting one, the ones kept for 30
// days, and the page of a project that was deleted.
export const projects = {
  // Adding
  'refusal.registryBusy':
    'Otea’s list of projects is busy with another program. Nothing was deleted: try again in a moment.',
  'prj.add': 'Add a project',
  'prj.add.title': 'Add a project',
  'prj.add.lede':
    'Type the folder of the project, with its whole path. Otea looks at that one folder and nothing else.',
  'prj.add.label': 'Folder',
  'prj.add.placeholder': '/path/to/your/folder',
  'prj.add.checking': 'Looking…',
  'prj.add.invalid.relative': 'Write the whole path, from the drive or from the root.',
  'prj.add.invalid.long': 'That path is too long.',
  'prj.add.network':
    'This folder is on the network. Looking at it can take a while, so Otea does not look until you ask.',
  'prj.add.lookNetwork': 'Look at it',
  'prj.add.slow': 'That folder did not answer in time, so nothing was read of it.',
  'prj.add.missing': 'There is no folder there.',
  'prj.add.not_folder': 'That is a file, not a folder.',
  'prj.add.unwritable': 'Otea cannot write in that folder, so it cannot make a project there.',
  'prj.add.local':
    'This folder has a project of its own, kept in {root}. Open it with otea serve in that folder.',
  'prj.add.has_project': '{name} is a project already: you can open it.',
  'prj.add.inside_project': '{name} already covers this folder (its folder is {root}).',
  'prj.add.new': 'There is no project here yet. Otea will make one called {name}.',
  'prj.add.newInRepo':
    'This folder is inside a Git repository, so the project goes at the repository’s root, {root}.',
  'prj.add.newPlain': 'It is not a Git repository: the project is the folder itself.',
  'prj.add.writes': 'Nothing is written in the folder.',
  'prj.add.open': 'Open {name}',
  'prj.add.create': 'Create the project',
  'prj.add.separate': 'Make a separate one here',
  'prj.add.command': 'Or in a terminal, in that folder:',
  'prj.add.failed': 'It could not be added: {why}',
  'prj.add.cancel': 'Cancel',
  'prj.add.desktopFailed': 'It could not be added: {why}',
  'prj.deskOnly': 'Adding and deleting projects is done from the computer.',
  'prj.empty.add': 'Add a project',
  // Deleting
  'prj.del.section': 'Delete this project',
  'prj.del.sectionSub': 'what it holds, and what stays',
  'prj.del.text':
    'Takes the project off this computer: its items, conversation, files and boards. Your repository is never touched.',
  'prj.del.open': 'Delete {name}…',
  'prj.del.title': 'Delete {name}',
  'prj.del.reading': 'Counting what it holds…',
  'prj.del.holds': 'It holds',
  'prj.del.items': { one: '{count} item', other: '{count} items' },
  'prj.del.openItems': { one: '{count} open', other: '{count} open' },
  'prj.del.messages': {
    one: '{count} message of the conversation',
    other: '{count} messages of the conversation',
  },
  'prj.del.notes': { one: '{count} note', other: '{count} notes' },
  'prj.del.files': {
    one: '{count} attached file, {size}',
    other: '{count} attached files, {size}',
  },
  'prj.del.boards': { one: '{count} board', other: '{count} boards' },
  'prj.del.noAgents': 'No agent at work now',
  'prj.del.agentsNow': 'At work now: {names}',
  'prj.del.phones': {
    one: '{count} paired phone loses it',
    other: '{count} paired phones lose it',
  },
  'prj.del.stays': 'What stays',
  'prj.del.staysRepo': 'Your repository and its files.',
  'prj.del.staysOthers': 'Every other project.',
  'prj.del.staysHooks':
    'Otea’s git hook stays in {folders}. To take it out, run {command} in each one.',
  'prj.del.keep': 'Keep it for at least 30 days',
  'prj.del.keepText':
    'It leaves your lists. You can bring it back, with everything it held, for at least 30 days of use; after that it is deleted by itself.',
  'prj.del.now': 'Delete it now, for good',
  'prj.del.nowText': 'Nothing of it is kept, and it cannot be brought back.',
  'prj.del.type': 'Type {name} to confirm',
  'prj.del.agents': {
    one: '{names} is at work in it now.',
    other: '{names} are at work in it now.',
  },
  'prj.del.agentsText':
    'Their next command will answer that the project was deleted. Nothing is left half written, and they never make it again.',
  'prj.del.nothing': 'Nothing is saved in it.',
  'prj.del.unknown': 'Not known, it could not be read: {what}',
  'prj.del.what.items': 'items',
  'prj.del.what.messages': 'messages',
  'prj.del.what.notes': 'notes',
  'prj.del.what.files': 'attached files',
  'prj.del.what.boards': 'boards',
  'prj.del.what.agents': 'agents at work',
  'prj.del.what.phones': 'paired phones',
  'prj.del.agentsOk': 'I know: delete it while they work',
  'prj.del.doKeep': 'Keep it',
  'prj.del.doNow': 'Delete for good',
  'prj.del.cancel': 'Cancel',
  'prj.del.local':
    'This project keeps its data in the .otea folder of its own folder, which Otea never deletes. Run {command} first, or remove that folder yourself.',
  'prj.del.failed': 'It could not be deleted: {why}',
  // The kept ones
  'prj.kept.section': 'Kept projects',
  'prj.kept.sectionSub': 'what the trash holds',
  'prj.kept.none': 'No project is kept.',
  'prj.kept.left': { one: 'at least {count} day left', other: 'at least {count} days left' },
  'prj.kept.lessThanDay': 'less than a day left',
  'prj.kept.alsoLive':
    'a project with this id is live and an older copy of its data is parked: both are kept',
  'prj.kept.dataGone':
    'its data folder is gone: there is nothing to bring back, it can only be deleted',
  'prj.kept.unreadable':
    'this folder of the trash holds data and no manifest Otea can read: it is kept as it is',
  'prj.kept.deletedForGood': 'deleted for good',
  'prj.kept.finishing': 'its folder goes as soon as the program that holds it lets go',
  'prj.kept.purgeFinishing':
    'Deleted for good: its folder goes as soon as the program that holds it lets go.',
  'prj.kept.held': 'its folder moves into the trash when the program that holds it lets go',
  'prj.kept.paths': 'where',
  'prj.kept.twoFolders': 'two folders hold its data: both stay, remove the one that is not its',
  'prj.kept.sameName': 'Another project has the name {name} too; they differ by id: {id}.',
  'prj.kept.restore': 'Recover',
  'prj.kept.purge': 'Delete now',
  'prj.kept.restored': '{name} is back, with everything it held',
  'prj.kept.gone': '{path}: the folder is gone. It stays linked; relink it when it is back.',
  'prj.kept.taken': '{path}: {other} has this folder now, so it was not linked again.',
  'prj.kept.failed': 'It could not be recovered: {why}',
  'prj.kept.purgeTitle': 'Delete {name} now',
  'prj.kept.linked': 'a folder of it is a link, which Otea never follows: it is kept as it is',
  'prj.kept.purgeBoth':
    'Both folders that hold its data are deleted for good: nothing of it is kept, and it cannot be brought back.',
  'prj.del.older':
    'An older kept copy of its data is parked in {trash}. Keeping it leaves two folders, and Delete now is refused until you remove one.',
  'prj.kept.purgeText':
    'It is deleted for good: nothing of it is kept, and it cannot be brought back.',
  // A page whose project was deleted
  'prj.gone.title': '{name} was deleted',
  'prj.gone.untitled': 'This project was deleted',
  'prj.gone.kept':
    'It is kept for at least 30 days. You can bring it back with everything it held.',
  'prj.gone.keptLeft': {
    one: 'It is kept for at least {count} more day. You can bring it back with everything it held.',
    other:
      'It is kept for at least {count} more days. You can bring it back with everything it held.',
  },
  'prj.gone.keptLessDay':
    'It is kept for less than a day more. You can bring it back with everything it held.',
  'prj.gone.finishing':
    'It is deleted for good. Its folder goes as soon as the program that holds it lets go.',
  'prj.gone.blocked.two':
    'It is kept, but two folders hold its data, so it cannot be brought back by itself. Otea keeps both; Settings says where.',
  'prj.gone.blocked.live':
    'It is kept, but a live project has its id and an older copy of its data is parked, so it cannot be brought back by itself. Otea keeps both; Settings says where.',
  'prj.gone.blocked.unreadable':
    'Its folder in the trash cannot be read, so Otea cannot bring it back by itself. It is kept as it is; Settings says where.',
  'prj.gone.blocked.link':
    'A folder of it is a link, which Otea never follows, so it cannot be brought back by itself. It is kept as it is; Settings says where.',
  'prj.gone.phone': 'If it was kept, it can be brought back from the computer.',
  'prj.gone.unknown': 'If it was kept, it can be brought back in Settings.',
  'prj.gone.final': 'Nothing of it is kept.',
  'prj.gone.restore': 'Recover',
  'prj.gone.other': 'Go to another project',
  'prj.gone.start': 'Go to the start',
  'prj.gone.restoring': 'Bringing it back…',
} as const;
