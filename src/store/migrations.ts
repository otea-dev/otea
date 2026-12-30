import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './database.ts';

export const MIGRATIONS = [
  `
  CREATE TABLE collections (
    name TEXT PRIMARY KEY,
    prefix TEXT NOT NULL UNIQUE,
    workflow TEXT NOT NULL,
    next_seq INTEGER NOT NULL
  );

  CREATE TABLE items (
    id TEXT PRIMARY KEY,
    collection TEXT NOT NULL REFERENCES collections (name),
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by_kind TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    UNIQUE (collection, seq)
  );

  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items (id),
    type TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    at TEXT NOT NULL,
    data TEXT NOT NULL
  );

  CREATE INDEX events_item_id ON events (item_id);

  CREATE TRIGGER events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

  CREATE TRIGGER events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
  `,
  `
  ALTER TABLE collections ADD COLUMN preset TEXT NOT NULL DEFAULT 'tasks';
  ALTER TABLE collections ADD COLUMN preset_version INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE collections DROP COLUMN workflow;

  ALTER TABLE items ADD COLUMN fields TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE items ADD COLUMN preset_version INTEGER NOT NULL DEFAULT 1;
  UPDATE items SET fields = json_object('description', body) WHERE body <> '';
  ALTER TABLE items DROP COLUMN body;
  `,
  `
  ALTER TABLE items ADD COLUMN lease_holder TEXT;
  ALTER TABLE items ADD COLUMN lease_expires_at TEXT;
  `,
  `
  CREATE TABLE evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL REFERENCES items (id),
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    caption TEXT,
    created_at TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    channel TEXT NOT NULL
  );

  CREATE INDEX evidence_item_id ON evidence (item_id);

  CREATE TRIGGER evidence_no_update BEFORE UPDATE ON evidence
  BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;

  CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence
  BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;
  `,
  // 'item' is the type of every item of a preset that declares no types (DEFAULT_TYPE in core).
  `
  ALTER TABLE items ADD COLUMN type TEXT NOT NULL DEFAULT 'item';
  `,
  // The id of the layout module evidence was attached to; NULL for evidence attached before modules.
  `
  ALTER TABLE evidence ADD COLUMN module TEXT;
  `,
  // Typed links between items: the current ones, one per kind and pair (a symmetric kind stores its
  // ids in order). Their history is the relation_added and relation_removed events.
  `
  CREATE TABLE relations (
    kind TEXT NOT NULL,
    from_id TEXT NOT NULL REFERENCES items (id),
    to_id TEXT NOT NULL REFERENCES items (id),
    created_at TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    channel TEXT NOT NULL,
    PRIMARY KEY (kind, from_id, to_id)
  );

  CREATE INDEX relations_to_id ON relations (to_id);

  CREATE UNIQUE INDEX relations_one_parent ON relations (from_id) WHERE kind = 'parent';
  `,
  // The project's own identity, one row, so a registry of projects can be rebuilt from their
  // databases. The row is written when the project is opened (it needs a random id).
  `
  CREATE TABLE project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );
  `,
  // The agents seen at work: the harness they last came through (an MCP client's clientInfo, or
  // `cli`) and when. Agents that wrote before presence was kept start from their last event.
  `
  CREATE TABLE agents (
    name TEXT PRIMARY KEY,
    harness TEXT,
    harness_version TEXT,
    last_seen TEXT NOT NULL
  );

  INSERT INTO agents (name, last_seen)
  SELECT actor_name, max(at) FROM events WHERE actor_kind = 'agent' GROUP BY actor_name;
  `,
  // The icons given to a collection (over its preset's) and to the project; NULL when none was.
  `
  ALTER TABLE collections ADD COLUMN icon TEXT;
  ALTER TABLE project ADD COLUMN icon TEXT;
  `,
  // Devices paired over the LAN (otea serve --lan). Only the SHA-256 of each device token is kept,
  // so the database never holds a token that opens the UI.
  `
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    paired_at TEXT NOT NULL,
    last_seen_at TEXT
  );
  `,
  // Boards with versions (Studio): a hidden id under each board, its published versions as whole
  // JSON definitions (append-only), the live one and at most one draft. A board's items live in
  // `collection` once it is first published; a rename renames the collection and cascades here.
  `
  CREATE TABLE boards (
    id TEXT PRIMARY KEY,
    collection TEXT UNIQUE REFERENCES collections (name) ON UPDATE CASCADE,
    live_version INTEGER,
    builtin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    -- Set when a board that is not live is discarded but keeps versions it cannot lose.
    retired_at TEXT
  );

  CREATE TABLE board_versions (
    board_id TEXT NOT NULL REFERENCES boards (id),
    version INTEGER NOT NULL,
    definition TEXT NOT NULL,
    published_at TEXT NOT NULL,
    published_by TEXT NOT NULL,
    PRIMARY KEY (board_id, version)
  );

  CREATE TRIGGER board_versions_no_update BEFORE UPDATE ON board_versions
  BEGIN SELECT RAISE(ABORT, 'board versions are append-only'); END;

  CREATE TRIGGER board_versions_no_delete BEFORE DELETE ON board_versions
  BEGIN SELECT RAISE(ABORT, 'board versions are append-only'); END;

  CREATE TABLE board_drafts (
    board_id TEXT PRIMARY KEY REFERENCES boards (id) ON DELETE CASCADE,
    definition TEXT NOT NULL,
    base_version INTEGER,
    updated_at TEXT NOT NULL,
    request_item TEXT REFERENCES items (id),
    agent_note TEXT
  );
  `,
  // The project's repos: the name its items give each one (a repo task's `repo` field) and what
  // identifies it wherever it is cloned (its origin URL, or its root commit; core/repo.ts). The
  // repos already at a project's folders are read in once, the first time they are needed, since
  // that takes git (`repos_read`).
  `
  CREATE TABLE repos (
    name TEXT PRIMARY KEY,
    identity TEXT NOT NULL UNIQUE
  );

  ALTER TABLE project ADD COLUMN repos_read INTEGER NOT NULL DEFAULT 0;
  `,
  // The item `otea next` last offered each agent, in the state it was offered in and when: for a
  // while no other agent is offered it, so two agents asking at once never get the same item.
  `
  CREATE TABLE offers (
    agent TEXT PRIMARY KEY,
    item TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    at TEXT NOT NULL
  );
  `,
  // The profile each agent declares (otea profile): its harness, model and effort as JSON, and
  // whether it was declared in the agent's current session. Every event an agent writes keeps the
  // profile it had then; every change is kept in agent_profiles, append-only.
  `
  ALTER TABLE agents ADD COLUMN profile TEXT;
  ALTER TABLE agents ADD COLUMN profile_confirmed INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE events ADD COLUMN profile TEXT;

  CREATE TABLE agent_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent TEXT NOT NULL,
    profile TEXT NOT NULL,
    at TEXT NOT NULL,
    channel TEXT NOT NULL
  );

  CREATE INDEX agent_profiles_agent ON agent_profiles (agent);

  CREATE TRIGGER agent_profiles_no_update BEFORE UPDATE ON agent_profiles
  BEGIN SELECT RAISE(ABORT, 'profile changes are append-only'); END;

  CREATE TRIGGER agent_profiles_no_delete BEFORE DELETE ON agent_profiles
  BEGIN SELECT RAISE(ABORT, 'profile changes are append-only'); END;
  `,
  // A step names no agent any more: any agent does it, and any agent but the one that did it
  // reviews it. The person's review a board kept apart when its named reviewer had done the work
  // itself (`<step>__yours`) is the step's review now (`<step>__review`).
  `
  UPDATE items SET state = substr(state, 1, length(state) - length('__yours')) || '__review'
  WHERE substr(state, -length('__yours')) = '__yours';
  `,
  // How a phone reaches the desk (see app/phone.ts): one row once a transport is chosen; none means
  // the local network. Tailscale keeps the name a phone opens, `<machine>.<tailnet>.ts.net`.
  `
  CREATE TABLE phone (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    transport TEXT NOT NULL,
    tailscale_host TEXT
  );
  `,
  // When an agent connected: its first sighting, a new session, or a sighting after it was away.
  `
  ALTER TABLE agents ADD COLUMN connected_at TEXT;
  `,
  // The key a client sends with a create (Idempotency-Key): a phone that captured offline sends it
  // again until it hears back, and the same key answers with the item it made instead of a second.
  `
  CREATE TABLE client_keys (
    key TEXT PRIMARY KEY,
    item TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    at TEXT NOT NULL
  );
  `,
  // Who is told when something becomes yours (app/notify-targets.ts): a paired device's Web Push
  // subscription, dropped with the device, or the desktop app (id 'desktop', no subscription). Each
  // keeps the kinds it wants, its quiet hours and the language its notices are written in.
  `
  CREATE TABLE notify_targets (
    id TEXT PRIMARY KEY,
    device TEXT UNIQUE REFERENCES devices (id) ON DELETE CASCADE,
    endpoint TEXT UNIQUE,
    p256dh TEXT,
    auth TEXT,
    lang TEXT NOT NULL,
    prefs TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // Whether the local network is open to phones (Settings › Phone, otea phone lan --open): every
  // otea serve starts with it open until it is closed again.
  `
  ALTER TABLE phone ADD COLUMN lan_open INTEGER NOT NULL DEFAULT 0;
  `,
  // A board the person archived (app/board-archive.ts): gone from every list, its items kept to
  // read. Its rows stay append-only while it stands; once archived, deleting the board may take its
  // items' events and evidence and its versions with it, and nothing else may delete them.
  `
  ALTER TABLE boards ADD COLUMN archived_at TEXT;

  DROP TRIGGER events_no_delete;
  CREATE TRIGGER events_no_delete BEFORE DELETE ON events
  WHEN NOT EXISTS (
    SELECT 1 FROM items i JOIN boards b ON b.collection = i.collection
    WHERE i.id = OLD.item_id AND b.archived_at IS NOT NULL
  )
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

  DROP TRIGGER evidence_no_delete;
  CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence
  WHEN NOT EXISTS (
    SELECT 1 FROM items i JOIN boards b ON b.collection = i.collection
    WHERE i.id = OLD.item_id AND b.archived_at IS NOT NULL
  )
  BEGIN SELECT RAISE(ABORT, 'evidence is append-only'); END;

  DROP TRIGGER board_versions_no_delete;
  CREATE TRIGGER board_versions_no_delete BEFORE DELETE ON board_versions
  WHEN NOT EXISTS (SELECT 1 FROM boards WHERE id = OLD.board_id AND archived_at IS NOT NULL)
  BEGIN SELECT RAISE(ABORT, 'board versions are append-only'); END;
  `,
  // When an agent was last heard listening (app/presence.ts): an open MCP server or a running
  // otea wait beats it. Only a listening agent, or one holding a lease, counts as connected.
  `
  ALTER TABLE agents ADD COLUMN listening_at TEXT;
  `,
  // The MCP server (its process id) an agent's name was last heard listening from: a second open
  // session may not work under the same name (app/presence.ts claimName).
  `
  ALTER TABLE agents ADD COLUMN listening_session INTEGER;
  `,
  // Side topics (removed again by the last migration): questions the person asked an agent off the work, kept as a short
  // conversation each, so none is left hanging. Off until the person turns them on for the project.
  // A topic's turns are the person's question and notes and the agent's answers, a summary with the
  // full answer; topic_links ties a topic to the items it led to or that a person confirmed.
  `
  CREATE TABLE topics_switch (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL
  );

  CREATE TABLE topics (
    id TEXT PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    agent TEXT,
    session TEXT,
    resume TEXT,
    task TEXT REFERENCES items (id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by_kind TEXT NOT NULL,
    created_by_name TEXT NOT NULL
  );

  CREATE TABLE topic_turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id TEXT NOT NULL REFERENCES topics (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    full TEXT,
    source TEXT,
    actor_kind TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    at TEXT NOT NULL,
    seen_at TEXT
  );

  CREATE INDEX topic_turns_topic ON topic_turns (topic_id);

  CREATE TABLE topic_links (
    topic_id TEXT NOT NULL REFERENCES topics (id),
    item_id TEXT NOT NULL REFERENCES items (id),
    via TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (topic_id, item_id)
  );

  CREATE INDEX topic_links_item ON topic_links (item_id);
  `,
  // The person's priority on a board's items (app/priority.ts): `pin` puts an item on top (pins in
  // the order they were set), `rank` is the order the person fixed from the matrix. otea next
  // reads them after what the agent holds and what was sent back to it.
  `
  CREATE TABLE item_priority (
    item_id TEXT PRIMARY KEY REFERENCES items (id) ON DELETE CASCADE,
    pin INTEGER,
    rank INTEGER,
    set_at TEXT NOT NULL
  );
  `,
  // The harness process that started the MCP server an agent was last heard from: a new server the
  // same harness started (it restarted its server) takes the agent's name back (claimName).
  `
  ALTER TABLE agents ADD COLUMN listening_harness INTEGER;
  `,
  // The files the person opened in the reader (app/opened.ts), on the desk or the phone: what
  // Aprobar counts as left unopened, the same on every device and after a reload.
  `
  CREATE TABLE evidence_opened (
    evidence_id INTEGER PRIMARY KEY REFERENCES evidence (id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    opened_at TEXT NOT NULL
  );

  CREATE INDEX evidence_opened_item ON evidence_opened (item_id);
  `,
  // When an agent was last heard waiting in otea wait (app/presence.ts): only a waiting agent hears
  // the desk. An open MCP server listens, but its agent idle in its chat does not wake for a move.
  `
  ALTER TABLE agents ADD COLUMN waiting_at TEXT;
  `,
  // When an agent was last heard through Otea's MCP server, and when it asked for that connection
  // (otea connect): asked and never heard, its harness never loaded the server (declined, or never
  // added), and the desk says so.
  `
  ALTER TABLE agents ADD COLUMN mcp_at TEXT;
  ALTER TABLE agents ADD COLUMN mcp_asked_at TEXT;
  `,
  // The folder an agent was last seen working from: a new session there, of the same harness, is
  // told the name it worked under (otea whoami), so it keeps one name across sessions.
  `
  ALTER TABLE agents ADD COLUMN folder TEXT;
  `,
  // The names otea whoami (and a refused MCP session) handed out lately, and to which MCP server if
  // one asked: a name handed to one session is not handed to another one asking at the same time,
  // so two sessions started together never work under one name.
  `
  CREATE TABLE name_offers (
    name TEXT PRIMARY KEY,
    offered_at TEXT NOT NULL,
    session INTEGER
  );
  `,
  // The process of the command-line wait an agent was last heard through, while it runs: a wait
  // killed with its session (no cleanup ran) leaves it, and its agent counts as gone at once.
  `
  ALTER TABLE agents ADD COLUMN listening_waiter INTEGER;
  `,
  // When each harness last loaded Otea's MCP server (its client's initialize), keyed by the
  // harness: the desk says MCP is missing or unused for every agent of that harness, whatever name
  // it took, and otea connect --check goes green on the load alone.
  `
  CREATE TABLE mcp_loads (
    harness TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    at TEXT NOT NULL
  );
  `,
  // The process of the MCP server that loaded last for each harness: MCP is at hand (the desk says
  // «MCP sin usar», not «sin conectar») only while it runs, never on a load an ended session left.
  `
  ALTER TABLE mcp_loads ADD COLUMN session INTEGER;
  `,
  // When each Otea process of this computer that others watch (an MCP server, a command-line wait)
  // last said it still runs, by its process id: an id alone is no proof, since the system gives an
  // ended process's id to another one (P3C-R3-12). A process that ends on its own leaves no row.
  `
  CREATE TABLE process_beats (
    pid INTEGER PRIMARY KEY,
    at TEXT NOT NULL
  );
  `,
  // When each agent last ran a command, apart from the beats of its listeners (a wait it left
  // running beats on): a subagent that released what it held and ran nothing since has finished
  // (P1-R3-8).
  `
  ALTER TABLE agents ADD COLUMN acted_at TEXT;
  `,
  // When each MCP server started, when it last served a tool call, and how many long calls (a
  // wait) it holds open: a newer server of the same harness takes an agent's name from an older
  // one that has been quiet since the newer one started (P8-R3-1, app/presence.ts claimName).
  `
  ALTER TABLE process_beats ADD COLUMN started_at TEXT;
  ALTER TABLE process_beats ADD COLUMN called_at TEXT;
  ALTER TABLE process_beats ADD COLUMN calling INTEGER NOT NULL DEFAULT 0;
  `,
  // How a paired device last reached Otea (tailscale over HTTPS, or lan), as on the machine's
  // devices table (store/machine.ts): the devices' use cases read both the same way.
  `
  ALTER TABLE devices ADD COLUMN via TEXT;
  `,
  // The language the project's own words are made in (its template boards, its Pedidos board, the
  // boards agents draft for it), per project; dropped by the migration after it.
  `
  ALTER TABLE project ADD COLUMN lang TEXT NOT NULL DEFAULT 'es';
  `,
  // That language is not the project's: what Otea makes with no desk to ask takes the language the
  // person uses (app/language.ts, kept in the machine store), so the column goes.
  `
  ALTER TABLE project DROP COLUMN lang;
  `,
  // The project's language, again, and now it is the project's: what Otea makes for it with no desk
  // to ask (otea start, prompt, board add, board draft, a Pedido's title) must not flip with the
  // language the desk last used. Null until settled when the project is opened: at its creation,
  // or, for a project from before, from its Pedidos board (app/project-language.ts).
  `
  ALTER TABLE project ADD COLUMN lang TEXT;
  `,
  // The secretary (0.8): the role an agent declared (at most one agent of the project has
  // 'secretary', kept by app/secretary.ts), the signals that wake its wait (a message from the
  // person, a Bandeja capture, an escalated question: returned once, then taken), and when each
  // stretch of unheard board work began, so the grace holds across waits (app/secretary.ts).
  `
  ALTER TABLE agents ADD COLUMN role TEXT;

  CREATE TABLE secretary_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    ref TEXT,
    text TEXT,
    at TEXT NOT NULL,
    taken_at TEXT
  );

  CREATE TABLE unheard_stretches (
    key TEXT PRIMARY KEY,
    since INTEGER NOT NULL,
    told_at TEXT
  );
  `,
  // The secretary's signals and stretches are returned by a wait and acked once it acted: until
  // then the next wait returns them again, so one lost with a killed wait is not lost. A stretch
  // also notes when a look last found it unheard, so one nobody watched for long begins again.
  `
  ALTER TABLE secretary_signals ADD COLUMN deliveries INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE secretary_signals ADD COLUMN acked_at TEXT;
  ALTER TABLE unheard_stretches ADD COLUMN tells INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE unheard_stretches ADD COLUMN acked_at TEXT;
  ALTER TABLE unheard_stretches ADD COLUMN seen_at INTEGER;
  `,
  // The conversation (0.8): the messages between the person and the secretary, ordered by id; the
  // files that came with them (stored once under evidence/, by hash); and the items each turn
  // produced (message_id is the turn's first message, its root). A person's message has read_at
  // null until the secretary read it. client_key (kept per client_scope, the device or the desk's
  // session, with a digest of what was sent) lets a phone send again what it never heard back about
  // without a second message; the same key with other content is refused.
  `
  CREATE TABLE conversation_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author TEXT NOT NULL,
    author_name TEXT NOT NULL,
    text TEXT NOT NULL,
    at TEXT NOT NULL,
    reply_to INTEGER REFERENCES conversation_messages (id),
    root INTEGER,
    kind TEXT,
    kind_by TEXT,
    read_at TEXT,
    topic TEXT,
    client_scope TEXT,
    client_key TEXT,
    client_digest TEXT,
    UNIQUE (client_scope, client_key)
  );
  CREATE INDEX conversation_unread ON conversation_messages (author, read_at);
  CREATE INDEX conversation_topic ON conversation_messages (topic);
  CREATE INDEX conversation_root ON conversation_messages (root);

  CREATE TABLE conversation_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL REFERENCES conversation_messages (id),
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL
  );
  CREATE INDEX conversation_attachments_message ON conversation_attachments (message_id);

  CREATE TABLE conversation_links (
    message_id INTEGER NOT NULL REFERENCES conversation_messages (id),
    item_id TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (message_id, item_id)
  );
  CREATE INDEX conversation_links_item ON conversation_links (item_id);
  `,
  // The Bandeja (0.8): rough notes the person captured (text and files, no board form) that wait
  // for a refiner to turn them into items. An entry is held by one refiner at a time (claimed_by
  // until claim_until, a lease), may carry questions the refiner asked the person with options
  // (bandeja_questions, answered from the desk), and ends filed under the item it became (item_id).
  // Files are stored once by hash under evidence/, as the conversation's are. client_key works as
  // the conversation's: a phone sending again what it never heard back makes one entry.
  `
  CREATE TABLE bandeja_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_name TEXT NOT NULL,
    text TEXT NOT NULL,
    at TEXT NOT NULL,
    claimed_by TEXT,
    claimed_at TEXT,
    claim_until TEXT,
    item_id TEXT,
    filed_by TEXT,
    filed_at TEXT,
    client_scope TEXT,
    client_key TEXT,
    client_digest TEXT,
    UNIQUE (client_scope, client_key)
  );
  CREATE INDEX bandeja_open ON bandeja_entries (filed_at, claimed_by);
  CREATE INDEX bandeja_item ON bandeja_entries (item_id);

  CREATE TABLE bandeja_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL REFERENCES bandeja_entries (id),
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL
  );
  CREATE INDEX bandeja_attachments_entry ON bandeja_attachments (entry_id);

  CREATE TABLE bandeja_questions (
    entry_id INTEGER NOT NULL REFERENCES bandeja_entries (id),
    n INTEGER NOT NULL,
    text TEXT NOT NULL,
    options TEXT,
    recommended INTEGER,
    asked_by TEXT NOT NULL,
    at TEXT NOT NULL,
    answer_text TEXT,
    answer_mode TEXT,
    answer_option INTEGER,
    answered_at TEXT,
    PRIMARY KEY (entry_id, n)
  );
  `,
  // The conversation as a thread (0.8 fix round): a secretary message may carry a question with
  // options to tap (options, a JSON list, and recommended); the person's answer to a question is a
  // message of theirs (choice: how they answered; about and asked when it records an answer given
  // to an agent's question on an item or a Bandeja entry, which wakes nobody); heard_at is when the
  // secretary's wait returned the message (before it read it); kind_news is a kind the person
  // changed that the secretary has not read yet.
  `
  ALTER TABLE conversation_messages ADD COLUMN options TEXT;
  ALTER TABLE conversation_messages ADD COLUMN recommended INTEGER;
  ALTER TABLE conversation_messages ADD COLUMN choice TEXT;
  ALTER TABLE conversation_messages ADD COLUMN choice_option INTEGER;
  ALTER TABLE conversation_messages ADD COLUMN about TEXT;
  ALTER TABLE conversation_messages ADD COLUMN asked TEXT;
  ALTER TABLE conversation_messages ADD COLUMN heard_at TEXT;
  ALTER TABLE conversation_messages ADD COLUMN kind_news INTEGER NOT NULL DEFAULT 0;
  `,
  // A Bandeja entry the secretary or its refiner closed with a reason (a duplicate, nothing to
  // do): it waits for nobody, shows as closed, and the person may reopen it.
  `
  ALTER TABLE bandeja_entries ADD COLUMN closed_at TEXT;
  ALTER TABLE bandeja_entries ADD COLUMN closed_by TEXT;
  ALTER TABLE bandeja_entries ADD COLUMN close_reason TEXT;
  `,
  // What answers a message: isAnswered and the open questions look for a person's message by the
  // one it replies to, which scanned the whole conversation.
  `
  CREATE INDEX conversation_reply_to ON conversation_messages (reply_to);
  `,
  // A question of the secretary's that carries an action the person's tap performs (field study 4:
  // a change of mind on an item in review): a JSON object, performed as the person on the first
  // option, never by the secretary.
  `
  ALTER TABLE conversation_messages ADD COLUMN action TEXT;
  `,
  // Security and trust (field study 4, U8): a secretary message whose session Otea could not tie to
  // the one noted for the secretary (unverified, which the desk marks), the options of a question
  // that need the person's own words (option_text, a JSON list of option numbers), and a question
  // that stopped being asked, by the secretary withdrawing it or because what it asked was settled
  // elsewhere (closed_at, closed_why).
  `
  ALTER TABLE conversation_messages ADD COLUMN unverified INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE conversation_messages ADD COLUMN option_text TEXT;
  ALTER TABLE conversation_messages ADD COLUMN closed_at TEXT;
  ALTER TABLE conversation_messages ADD COLUMN closed_why TEXT;
  `,
  // The start time (epoch ms, to the second) of the harness process noted for an agent, kept with
  // its id: a process id the system hands out again is another process, and the binding of a name
  // to its session (adversarial review of S) compares both.
  `
  ALTER TABLE agents ADD COLUMN listening_harness_started INTEGER;
  `,
  // Read is not answered (field study 4, U6): how many times a message the secretary read and did
  // not answer was brought back to its waits. A restarted secretary starts the count again.
  `
  ALTER TABLE conversation_messages ADD COLUMN owed_returns INTEGER NOT NULL DEFAULT 0;
  `,
  // The options of a refiner's question on a Bandeja note that need the person's own words (field
  // study 5: «te escribo…» was sent as it read): a JSON list of option numbers, as the secretary's.
  `
  ALTER TABLE bandeja_questions ADD COLUMN option_text TEXT;
  `,
  // What a write of the person answered, kept under the Idempotency-Key it came with (field study 4,
  // T1b): a tap, an answer, an undo or a reopen sent again gives that result, never a refusal that
  // reads as a failure, and the same key with other content is refused. A key is one client's (the
  // device or the desk's browser) and one route's.
  `
  CREATE TABLE replays (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    route TEXT NOT NULL,
    digest TEXT NOT NULL,
    status INTEGER NOT NULL,
    body TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (scope, key, route)
  );
  `,
  // A turn's link says whether the item was made from the turn (create --from-message, or an item
  // created after the turn the secretary links) or only mentioned by it (D-274c07): «Lo que salió»
  // reads a request done only when what was made from it is. The links that exist read as the same
  // rule does: made when the item was created after the turn began.
  `
  ALTER TABLE conversation_links ADD COLUMN made INTEGER NOT NULL DEFAULT 0;
  UPDATE conversation_links SET made = 1
   WHERE EXISTS (
     SELECT 1 FROM items i
       WHERE i.id = conversation_links.item_id
         AND i.created_at >= (SELECT m.at FROM conversation_messages m WHERE m.id = conversation_links.message_id));
  `,
  // The project's assistant was called "the secretary" while 0.8 was built: what was stored under
  // that word is rewritten, never read through a mapping. The signals' table, the role an agent
  // declared, who wrote a message and who set a turn's kind, and the role a relayed note records
  // in its event (the one place a row of the append-only log is rewritten: its trigger is put back).
  `
  ALTER TABLE secretary_signals RENAME TO assistant_signals;
  UPDATE agents SET role = 'assistant' WHERE role = 'secretary';
  UPDATE conversation_messages SET author = 'assistant' WHERE author = 'secretary';
  UPDATE conversation_messages SET kind_by = 'assistant' WHERE kind_by = 'secretary';

  DROP TRIGGER events_no_update;
  UPDATE events SET data = json_set(data, '$.role', 'assistant')
   WHERE json_valid(data) AND json_extract(data, '$.role') = 'secretary';
  CREATE TRIGGER events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
  `,
  // What the person was looking at when they wrote a message (JSON, validated on the way in); old
  // rows have none.
  `
  ALTER TABLE conversation_messages ADD COLUMN context TEXT;
  `,
  // Whether the assistant may start agent sessions of its own (workers, the refiner): the person's
  // setting for the project, yes, ask or no (app/assistant-agents.ts). No row reads as yes.
  `
  CREATE TABLE assistant_agents (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL CHECK (mode IN ('yes', 'ask', 'no'))
  );
  `,
  // The sessions that held the assistant role, one row each, in order: the harness process that
  // took it and when. Every row after the first is a session that took the role over, which Talk
  // says in one line (app/presence.ts noteAssistantSession).
  `
  CREATE TABLE assistant_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    harness INTEGER NOT NULL,
    at TEXT NOT NULL
  );
  `,
  // The board an agent's wait is for (otea wait --collection): an agent waiting for one board is no
  // listener, and no worker, of another (truth audit rc12, D-bbe4f3). NULL: any board.
  `
  ALTER TABLE agents ADD COLUMN waiting_collection TEXT;
  `,
  // What a note ordered the agents to do that only the person may (approve, land, dismiss...), said
  // by the refiner that filed or closed it and not followed (D-b46846): Talk shows one line, from
  // these two columns. NULL: the note carried no such order.
  `
  ALTER TABLE bandeja_entries ADD COLUMN orders TEXT;
  ALTER TABLE bandeja_entries ADD COLUMN orders_at TEXT;
  `,
  // Whether Otea could vouch for who escalated, decided when the escalation was said and never
  // again: a name that declares a profile later does not promote its earlier words into a count.
  // Escalations already kept get the verdict the read-time rule gives them now, once: the name is
  // known when it holds a profile or a role, or wrote on an item.
  `
  ALTER TABLE assistant_signals ADD COLUMN unverified INTEGER NOT NULL DEFAULT 0;
  UPDATE assistant_signals SET unverified = 1
   WHERE kind = 'escalation'
     AND NOT EXISTS (
       SELECT 1 FROM agents a
        WHERE a.name = substr(assistant_signals.text, 1, instr(assistant_signals.text, ' says: «') - 1)
          AND (a.role IS NOT NULL OR a.profile IS NOT NULL))
     AND NOT EXISTS (
       SELECT 1 FROM events e
        WHERE e.actor_kind = 'agent'
          AND e.actor_name = substr(assistant_signals.text, 1, instr(assistant_signals.text, ' says: «') - 1));
  `,
  // When each agent last ran a command that the session guard proved to come from the session noted
  // for its name (acted_at counts any command under the name, an impostor's too). Only these keep
  // the assistant «at work» past its wait's window (app/assistant.ts assistantStatus).
  `
  ALTER TABLE agents ADD COLUMN bound_at TEXT;
  `,
  // Versions 65 and 66 belong to the approval carry-over that was taken out of 0.8 and deferred to 0.9
  // (docs/specs/2026-12-06-approval-carries-over-merge.md). Databases that ran a release candidate
  // already hold them, and a database refuses a build that knows fewer migrations than it ran, so they
  // stay and nothing reads them: no code writes or reads `check_command`, `check_timeout_ms` or
  // `check_changes`.
  `
  ALTER TABLE project ADD COLUMN check_command TEXT;
  ALTER TABLE project ADD COLUMN check_timeout_ms INTEGER;
  `,
  `
  CREATE TABLE check_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    command TEXT,
    timeout_ms INTEGER
  );
  `,
  // Side topics are gone (consultations in the conversation took their place): their tables and
  // the conversation_messages.topic column. Every message stays, the ones that mirrored a topic's
  // turns too: each is words somebody said, so they live on as plain consultation threads (with
  // their files and links, and replies still in their turn), and a kind a topic set is the
  // assistant's from now on. A message a topic recorded was never owed to the assistant (the queries
  // left out what had a topic); once the column is gone `about` says so, as it does of a record of
  // a tap: it names the topic, and no query that looks for what is owed reads it as one.
  `
  UPDATE conversation_messages SET about = topic WHERE topic IS NOT NULL AND about IS NULL;
  DROP INDEX conversation_topic;
  ALTER TABLE conversation_messages DROP COLUMN topic;
  UPDATE conversation_messages SET kind_by = 'assistant' WHERE kind_by = 'topic';
  DROP TABLE topic_links;
  DROP TABLE topic_turns;
  DROP TABLE topics;
  DROP TABLE topics_switch;
  `,
  // Whether the person saved or merged into a board draft (the Studio's save, a merge of an agent's
  // file): an agent may replace its own draft of a board nobody has published (otea board draft
  // --new --replace) only while this is 0. A draft that exists now is taken as touched: nothing
  // says who last wrote it, and a person's work is never replaced by guess.
  `
  ALTER TABLE board_drafts ADD COLUMN person_edited INTEGER NOT NULL DEFAULT 0;
  UPDATE board_drafts SET person_edited = 1;
  `,
  // Why the assistant's wait did not wake for an item waiting for an agent: one row per item, kept
  // only while it holds (the listener or condition that heard it), so the next missed wake can be
  // diagnosed without growing.
  `
  CREATE TABLE wake_holds (
    item TEXT PRIMARY KEY,
    why TEXT NOT NULL,
    at TEXT NOT NULL
  );
  -- The board an agent's last next or wait was for (NULL: any board, a generalist's): what the
  -- commands that end with «wait again» say, so a board's worker is told to wait for its board.
  ALTER TABLE agents ADD COLUMN scope TEXT;
  -- When the wake was last held back by the same reason (the record is only worth showing while a
  -- scan still finds it).
  ALTER TABLE wake_holds ADD COLUMN seen_at TEXT;
  -- What the assistant read of what waits (its pending, an item it showed): a signal it never read
  -- is not settled by a mention. ref: an item, an escalation (esc:<id>) or * for the whole pending.
  CREATE TABLE assistant_reads (
    ref TEXT PRIMARY KEY,
    at TEXT NOT NULL
  );
  -- What a waiting agent waits for: agent work (the default) or the person's turn. Only the first
  -- would claim an item the person put in the agents' hands.
  ALTER TABLE agents ADD COLUMN waiting_turn TEXT;
  -- The worker an approval woke, for which item and when: its wait returned with the item and no
  -- longer counts as waiting, but it is on its way to claim it for a moment.
  CREATE TABLE pickups (
    item TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    state TEXT NOT NULL,
    at TEXT NOT NULL
  );
  -- The unanswered message a say already told the assistant about: once is enough.
  ALTER TABLE conversation_messages ADD COLUMN unanswered_told_at TEXT;
  `,
  // What the holder of an item said about a long step (otea heartbeat --doing): the words, when it
  // said them and until when it said the step would go on. It ends with the lease (clearLease), the
  // step (updateItemState) and the next claim; a plain heartbeat clears it. A column and no event: it
  // is one live fact of the item, replaced by the next notice, and the log keeps no list of beats.
  `
  ALTER TABLE items ADD COLUMN notice_doing TEXT;
  ALTER TABLE items ADD COLUMN notice_at TEXT;
  ALTER TABLE items ADD COLUMN notice_until TEXT;
  `,
  // Conversation topics (B10): how the turns of the one conversation are grouped. Tables are additive
  // and named apart from the side topics an older Otea had (topics, topic_turns, topic_links,
  // topics_switch, dropped by migration 67): with no row in them the desk reads the conversation as
  // before. A turn is its root message; it stands in one topic, several or none. A topic that joined
  // another keeps its row (joined_into), so an old id still says where its turns went. The person's
  // acts are kept (talk_topic_acts) with what an undo puts back. A message may cite another.
  // The turns that exist already: those about exactly one item that another turn is also about are
  // grouped under the item's title (how = 'upgrade'); the rest stand in none.
  `
  CREATE TABLE talk_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_by TEXT NOT NULL,
    name_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    joined_into INTEGER REFERENCES talk_topics (id),
    joined_at TEXT,
    seed_item TEXT
  );
  CREATE TABLE talk_topic_turns (
    root INTEGER NOT NULL REFERENCES conversation_messages (id),
    topic INTEGER NOT NULL REFERENCES talk_topics (id),
    how TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (root, topic)
  );
  CREATE INDEX talk_topic_turns_topic ON talk_topic_turns (topic);
  CREATE TABLE talk_topic_acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    data TEXT NOT NULL,
    undone_at TEXT
  );
  -- No foreign key on cites: the person may take back the message that was cited (Deshacer), and what
  -- cited it keeps its words and says the one it cited is gone.
  ALTER TABLE conversation_messages ADD COLUMN cites INTEGER;

  CREATE TEMP TABLE talk_solo AS
    SELECT message_id AS root, MIN(item_id) AS item, MIN(at) AS at FROM conversation_links
    GROUP BY message_id HAVING COUNT(DISTINCT item_id) = 1;
  INSERT INTO talk_topics (name, name_by, name_at, created_at, created_by, seed_item)
    SELECT substr(COALESCE((SELECT i.title FROM items i WHERE i.id = s.item), s.item), 1, 60),
           'otea', MIN(s.at), MIN(s.at), 'otea', s.item
      FROM talk_solo s
     WHERE (SELECT COUNT(DISTINCT l.message_id) FROM conversation_links l WHERE l.item_id = s.item) >= 2
     GROUP BY s.item ORDER BY MIN(s.root);
  INSERT INTO talk_topic_turns (root, topic, how, at)
    SELECT s.root, t.id, 'upgrade', s.at FROM talk_solo s JOIN talk_topics t ON t.seed_item = s.item;
  DROP TABLE talk_solo;
  `,
  // The older turns (B10, M3): the conversation that existed before topics, sorted once by the
  // project's assistant, by itself, when it has nothing else to do. A turn that stands in no topic
  // when this runs is recorded here, and only those: a project that never had a conversation before
  // topics records none, so nothing of this ever shows there. It is a migration of its own (a database
  // already at 71, made by main before any release, has its older turns too: editing 71 would never
  // run for it). Each row says how often the turn was offered in a batch, how often an answer left it
  // out, when it was last offered and when it was done (answered, or settled by the person).
  `
  CREATE TABLE talk_older (
    root INTEGER PRIMARY KEY REFERENCES conversation_messages (id),
    offers INTEGER NOT NULL DEFAULT 0,
    left_out INTEGER NOT NULL DEFAULT 0,
    offered_at TEXT,
    done_at TEXT
  );
  INSERT INTO talk_older (root)
    SELECT m.id FROM conversation_messages m
     WHERE m.id = m.root AND NOT EXISTS (SELECT 1 FROM talk_topic_turns u WHERE u.root = m.id)
     ORDER BY m.id;
  `,
  // The older turns, second round (B10, M3). A batch remembers the session that took it (a wait
  // restarted before the answer, or two waits at once, never spend its offers), and the one step that
  // tidies the topics after the last batch is recorded once, with the same limits (talk_tidy). The names
  // the upgrade gave from an item's title are cut at a word with an ellipsis, never inside a word: this
  // runs for a database of 0.11 that goes through 71 and for one already at 71 or 72.
  `
  ALTER TABLE talk_older ADD COLUMN taken_by INTEGER;
  CREATE TABLE talk_tidy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    offers INTEGER NOT NULL DEFAULT 0,
    offered_at TEXT,
    taken_by INTEGER,
    done_at TEXT
  );
  CREATE TEMP TABLE name_cut AS
    WITH RECURSIVE cut(id, title, p) AS (
      SELECT t.id, i.title, 59 FROM talk_topics t JOIN items i ON i.id = t.seed_item
       WHERE t.name_by = 'otea' AND length(i.title) > 60
      UNION ALL
      SELECT id, title, p - 1 FROM cut WHERE p > 0 AND substr(title, p + 1, 1) <> ' '
    )
    SELECT id, title, MIN(p) AS p FROM cut GROUP BY id;
  UPDATE talk_topics SET name = (
    SELECT CASE WHEN p > 0 THEN rtrim(substr(title, 1, p)) ELSE substr(title, 1, 59) END || '…'
      FROM name_cut WHERE name_cut.id = talk_topics.id)
   WHERE id IN (SELECT id FROM name_cut);
  DROP TABLE name_cut;
  `,
  // Where a topic comes from, recorded and never guessed (B10, M3): the tidy step reaches only topics
  // of the older conversation, the ones the upgrade made (those with a seed item) and the ones a
  // sort-older answer makes; never one made by a say or by the person. A topic a sort-older answer
  // made in a database already at 73 is not known here and stays out of the step.
  `
  ALTER TABLE talk_topics ADD COLUMN older INTEGER NOT NULL DEFAULT 0;
  UPDATE talk_topics SET older = 1 WHERE seed_item IS NOT NULL;
  `,
  // What Otea has seen of a question's answer waiting to be read (app/answer-unread.ts): the time it
  // was watched, counted only across looks that followed one another (a gap, a sleeping computer, a
  // clock jump, adds none), whether the asker's wait delivered it, and whether the holder was told
  // that a question of the assistant's is open. A row of an answer given before this one is made at
  // the first look and is `old`: Otea did not note every act then, so it waits much longer.
  `
  CREATE TABLE answer_watch (
    item_id TEXT NOT NULL,
    question INTEGER NOT NULL,
    asker TEXT NOT NULL,
    answered_at TEXT,
    observed_ms INTEGER NOT NULL DEFAULT 0,
    looked_at TEXT NOT NULL,
    sign_at TEXT,
    delivered_at TEXT,
    old INTEGER NOT NULL DEFAULT 0,
    told_at TEXT,
    PRIMARY KEY (item_id, question)
  );
  `,
  // How an agent started: 1 when its first `next --claim` declared the profile in the same call
  // (--model, --effort, --harness: the start of the 0.16 worker text), 0 when it declared it with
  // `otea profile` (the old text's). A fact Otea notes at the start and `next` reads later: only an
  // agent that started the new way is told to hand in with the one command that waits.
  `
  ALTER TABLE agents ADD COLUMN started_one INTEGER NOT NULL DEFAULT 0;
  `,
  // ---- Otea does the paperwork (0.16, slices 3 to 5): these entries are one block, and another
  // branch that takes the same numbers only moves this block down; nothing else here counts them.
  // Who does the project's paperwork (app/paperwork.ts): `agent` (every project that had work at the
  // upgrade: it changes only when the person accepts) or `otea` (a project made after). With no row
  // it is `agent`. `dismissed_at`: the person said «not now» to the proposal. The name `otea` is
  // Otea's, no agent's: an agent that had it keeps its work under another name.
  `
  CREATE TABLE paperwork (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL CHECK (mode IN ('agent', 'otea')),
    dismissed_at TEXT,
    set_by TEXT,
    set_at TEXT,
    told_at TEXT
  );
  INSERT INTO paperwork (id, mode)
  SELECT 1, 'agent'
  WHERE EXISTS (SELECT 1 FROM items) OR EXISTS (SELECT 1 FROM events) OR EXISTS (SELECT 1 FROM collections);

  -- An agent that was called otea takes the first name nobody has (otea-agent, or a numbered one),
  -- in every table that keys by the name alone. The append-only table of profiles is never rewritten:
  -- the agent's profiles are written again under its new name, and the old rows stay as they were.
  CREATE TEMP TABLE otea_rename AS
    SELECT c AS name FROM (
      SELECT 'otea-agent' AS c, 1 AS n UNION ALL SELECT 'otea-agent-2', 2
      UNION ALL SELECT 'otea-agent-3', 3 UNION ALL SELECT 'otea-agent-4', 4
      UNION ALL SELECT 'otea-agent-' || lower(hex(randomblob(4))), 99)
    WHERE c NOT IN (SELECT name FROM agents)
      AND c NOT IN (SELECT agent FROM agent_profiles)
      AND c NOT IN (SELECT agent FROM offers)
      AND c NOT IN (SELECT agent FROM pickups)
      AND c NOT IN (SELECT lease_holder FROM items WHERE lease_holder IS NOT NULL)
    ORDER BY n LIMIT 1;
  INSERT INTO agent_profiles (agent, profile, at, channel)
    SELECT (SELECT name FROM otea_rename), profile, at, channel
    FROM agent_profiles WHERE agent = 'otea' ORDER BY id;
  UPDATE agents SET name = (SELECT name FROM otea_rename) WHERE name = 'otea';
  UPDATE offers SET agent = (SELECT name FROM otea_rename) WHERE agent = 'otea';
  UPDATE pickups SET agent = (SELECT name FROM otea_rename) WHERE agent = 'otea';
  UPDATE answer_watch SET asker = (SELECT name FROM otea_rename) WHERE asker = 'otea';
  UPDATE items SET lease_holder = (SELECT name FROM otea_rename) WHERE lease_holder = 'otea';
  DROP TABLE otea_rename;
  `,
  // The project's checks (app/checks.ts): what Otea runs at a handoff, kept here, in the Otea home, and
  // never in the repository an agent can change. A version is the exact words the person accepted (or
  // wrote), with the hash that binds them; the latest of a repo is the one in force (`*` is every repo
  // with none of its own). A proposal is data in a box, with what its command printed when it ran once
  // in a copy, until the person accepts it byte for byte or declines it. A run's record keeps what a
  // failing check printed and a passing check's tip, so a killed or repeated handoff redoes nothing
  // that passed (the cache is a run that passed).
  `
  CREATE TABLE checks_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo TEXT NOT NULL,
    version INTEGER NOT NULL,
    config TEXT NOT NULL,
    hash TEXT NOT NULL,
    accepted_by TEXT NOT NULL,
    accepted_at TEXT NOT NULL,
    from_proposal INTEGER,
    UNIQUE (repo, version)
  );
  CREATE TABLE checks_proposal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repo TEXT NOT NULL,
    config TEXT NOT NULL,
    hash TEXT NOT NULL,
    why TEXT,
    proposed_by TEXT NOT NULL,
    proposed_at TEXT NOT NULL,
    output TEXT,
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'accepted', 'declined')),
    answered_at TEXT
  );
  CREATE TABLE checks_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    tip TEXT NOT NULL,
    config_hash TEXT NOT NULL,
    ok INTEGER NOT NULL,
    at TEXT NOT NULL,
    results TEXT NOT NULL,
    edits TEXT
  );
  CREATE INDEX checks_run_tip ON checks_run (item_id, tip);
  `,
  // Landing by Otea (app/landing.ts): one row for an item at its land step, for the tip the person
  // approved, which every surface reads through landingOf: who lands it and how far it is. A row of
  // a landing whose process is gone is read as one that did not finish and is run again.
  `
  CREATE TABLE landing (
    item_id TEXT PRIMARY KEY,
    tip TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'waiting-remote', 'waiting-person', 'failed', 'done')),
    why TEXT,
    pid INTEGER,
    pid_start INTEGER,
    beat TEXT,
    started_at TEXT,
    finished_at TEXT
  );
  `,
  // Why a landing stopped is a key with its facts (src/core/landing-reason.ts), never a sentence: every
  // surface says it in its own language. A row written before is kept as the plain words it held. A
  // remote that makes a landing wait is asked again after longer each time and, after enough, the
  // landing waits for the person: how many times in a row, and since when.
  `
  ALTER TABLE landing RENAME COLUMN why TO reason;
  UPDATE landing
    SET reason = json_object('key', 'plain', 'facts', json_object('text', reason))
    WHERE reason IS NOT NULL AND json_valid(reason) = 0;
  ALTER TABLE landing ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE landing ADD COLUMN waiting_since TEXT;
  -- The commit a landing was about to push to the base: what a try that was cut after the push finds, to
  -- tell its own push from somebody else's.
  ALTER TABLE landing ADD COLUMN pushing TEXT;
  `,
  // What the person judged of each file of a hand-in, on the desk or the phone (app/review-marks.ts):
  // seen, and a verdict (ok, or fix: it has to change), keyed by the file's bytes so a file that came
  // back unchanged keeps what was said of it. `evidence_key` is the sha256, or '#<id>' of a file with
  // no hash. The round is the one it was said in; a later round reads the latest one at or before it.
  `
  CREATE TABLE review_marks (
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    evidence_key TEXT NOT NULL,
    round INTEGER NOT NULL,
    seen_at TEXT,
    verdict TEXT CHECK (verdict IN ('ok', 'fix')),
    verdict_at TEXT,
    surface TEXT,
    PRIMARY KEY (item_id, evidence_key, round)
  );
  `,
  // What a file says of itself, made after it is attached (app/facts.ts): by the file's bytes and the kind
  // they are read as (the same bytes named .gif and .png are two readings), so the same file attached twice
  // is read once. `facts` is the JSON of what is known (size, duration, pages, which previews were made),
  // `state` says whether the heavy part (a preview, the frames, the pages) is still to do, being done by
  // `worker`, done or could not be (`why`); `tries` is how many times it was taken, and a file that took
  // a worker down is left failed after a few. `attributes` is the .gitattributes of the commit a diff
  // belongs to, kept so the facts and the page decide `generated` from one source. The files stored before
  // get their rows when the desk's server starts (it knows the kind a name makes).
  `
  CREATE TABLE evidence_facts (
    sha256 TEXT NOT NULL,
    kind TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending', 'working', 'ready', 'failed')),
    facts TEXT NOT NULL DEFAULT '{}',
    why TEXT,
    attributes TEXT,
    updated_at TEXT,
    started_at TEXT,
    worker TEXT,
    tries INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sha256, kind)
  );
  `,
  // Disk space (app/disk.ts): the time the person chose after which closed items free their heavy
  // files (no row, or none, is never); the clock days are counted by (`seen`, `uptime`: the last
  // look), and how long each closed item has been closed as it was lived; the record of each file
  // freed, by its bytes (`done_at` once it is in the project's trash, `lived` its days there,
  // `purged_at` once really deleted); what else left the disk (previews and copies); and the files
  // the person brought back. The evidence entries are never changed.
  `
  CREATE TABLE disk_policy (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    free_after_days INTEGER CHECK (free_after_days IN (30, 90, 180)),
    chosen_at TEXT NOT NULL
  );

  CREATE TABLE disk_clock (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    seen INTEGER NOT NULL,
    uptime REAL NOT NULL
  );

  CREATE TABLE disk_ages (
    item_id TEXT PRIMARY KEY,
    closed_at TEXT NOT NULL,
    lived INTEGER NOT NULL
  );

  CREATE TABLE freed_files (
    sha256 TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL,
    freed_at TEXT NOT NULL,
    done_at TEXT,
    lived INTEGER NOT NULL DEFAULT 0,
    purged_at TEXT
  );

  CREATE TABLE cleared_previews (
    sha256 TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL,
    at TEXT NOT NULL
  );

  CREATE TABLE kept_files (
    sha256 TEXT PRIMARY KEY,
    at TEXT NOT NULL
  );
  `,
  // Where the person put the boxes of an item's diagram (app/diagram-layout.ts): by the file's name,
  // so every round of it keeps them, and the box's id in it.
  `
  CREATE TABLE diagram_layout (
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    node_id TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    at TEXT NOT NULL,
    surface TEXT,
    PRIMARY KEY (item_id, file, node_id)
  );
  `,
  // How the person dressed the boxes and arrows of a diagram, and the diagram as a whole
  // (app/diagram-looks.ts), beside their places; and what a message of the assistant's asks when
  // Otea drew its answers (the style of diagrams, app/diagram-style.ts). Both only add: an Otea
  // that was already running when this ran keeps working, and never sees them.
  `
  CREATE TABLE diagram_look (
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    part TEXT NOT NULL,
    target TEXT NOT NULL,
    look TEXT NOT NULL,
    at TEXT NOT NULL,
    surface TEXT,
    PRIMARY KEY (item_id, file, part, target)
  );
  ALTER TABLE conversation_messages ADD COLUMN asks TEXT;
  `,
  // How the person shaped arrows of a diagram by hand (app/diagram-layout.ts), beside the places of
  // its boxes: by the file's name and the arrow's id, with what it was made for (the two boxes and
  // where they stood, the arrow's words and how many arrows went from the one to the other). A table
  // of its own: a row of diagram_layout is a box (its key and its two coordinates), and an older Otea
  // would read a row of an arrow there as one, or forget it. Only adds.
  `
  CREATE TABLE diagram_path (
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    edge_id TEXT NOT NULL,
    from_node TEXT NOT NULL,
    to_node TEXT NOT NULL,
    words TEXT NOT NULL,
    among INTEGER NOT NULL,
    from_x REAL NOT NULL,
    from_y REAL NOT NULL,
    to_x REAL NOT NULL,
    to_y REAL NOT NULL,
    hand TEXT NOT NULL,
    at TEXT NOT NULL,
    surface TEXT,
    PRIMARY KEY (item_id, file, edge_id)
  );
  `,
  // How the project's assistant is connected (docs/specs/2026-12-23-assistant-connection.md). A row
  // exists once the person chose. `state`, `failure`, `server` and `program` describe the program
  // Otea holds in `direct`, so every reader of the database says the same of the assistant.
  // `max` is the person's limit of agents working at once, `answered_with` the reply that
  // answered a message together with others handed over in one turn, and `stopped` a turn the
  // person stopped: on what was written of the answer, or, with nothing written, on their message.
  // `asks` holds the requests for permission of that program that wait for the person (JSON).
  `
  CREATE TABLE assistant_link (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    mode TEXT NOT NULL CHECK (mode IN ('direct', 'manual')),
    harness TEXT,
    command TEXT,
    model TEXT,
    effort TEXT,
    permission TEXT,
    session TEXT,
    rules TEXT,
    version TEXT,
    offers TEXT,
    state TEXT,
    failure TEXT,
    server INTEGER,
    program INTEGER,
    program_started TEXT,
    active_at TEXT,
    asks TEXT
  );
  ALTER TABLE assistant_agents ADD COLUMN max INTEGER CHECK (max BETWEEN 1 AND 9);
  ALTER TABLE conversation_messages ADD COLUMN answered_with INTEGER;
  ALTER TABLE conversation_messages ADD COLUMN stopped INTEGER NOT NULL DEFAULT 0;
  `,
  // The marks the person put on a picture they attached (core/marks.ts), as JSON. Those that came
  // with the file are drawn on it and written once with its row (NULL for none). Those put on a file
  // already stored never touch its row: each change is a new row here (NULL: taken off), the newest
  // is what stands, and which agent was given which is kept, to tell each once
  // (app/evidence-marks.ts). They go with their file's row (a deleted archived board).
  `
  ALTER TABLE conversation_attachments ADD COLUMN marks TEXT;
  ALTER TABLE bandeja_attachments ADD COLUMN marks TEXT;
  ALTER TABLE evidence ADD COLUMN marks TEXT;
  CREATE TABLE evidence_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    evidence_id INTEGER NOT NULL REFERENCES evidence (id) ON DELETE CASCADE,
    marks TEXT,
    created_at TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    channel TEXT NOT NULL
  );
  CREATE INDEX evidence_marks_file ON evidence_marks (evidence_id, id);
  CREATE TRIGGER evidence_marks_no_update BEFORE UPDATE ON evidence_marks
  BEGIN SELECT RAISE(ABORT, 'marks are append-only'); END;
  CREATE TABLE evidence_marks_told (
    marks_id INTEGER NOT NULL REFERENCES evidence_marks (id) ON DELETE CASCADE,
    agent TEXT NOT NULL,
    told_at TEXT NOT NULL,
    PRIMARY KEY (marks_id, agent)
  );
  `,
  // What each turn of the assistant Otea holds cost (store/assistant-turns.ts): numbers only, NULL
  // where its program did not say, the newest kept. Only adds.
  `
  CREATE TABLE assistant_turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    context INTEGER,
    output INTEGER,
    calls INTEGER,
    compacted INTEGER CHECK (compacted IN (0, 1))
  );
  `,
  // The tokens a new session of the assistant Otea holds was seen to begin with
  // (harness/compact-at.ts); NULL before the first. Only adds.
  `
  ALTER TABLE assistant_link ADD COLUMN start INTEGER;
  `,
  // The person's rules (app/rules.ts): the project's list and the acts on it (for undo), what each
  // task was given, the sources the person refused, what the assistant said about a rule (a card or
  // the line that adds one), and the log of their comments (which a batch offered and how each
  // ended). Only comments newer than the upgrade are ever offered (`since`). The general list is in
  // machine.db.
  `
  CREATE TABLE rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    where_kind TEXT NOT NULL CHECK (where_kind IN ('always', 'boards', 'topics')),
    where_values TEXT NOT NULL,
    added_at TEXT NOT NULL,
    added_kind TEXT NOT NULL,
    added_name TEXT NOT NULL,
    changed_at TEXT,
    changed_kind TEXT,
    changed_name TEXT,
    reworded INTEGER NOT NULL DEFAULT 0,
    sources TEXT NOT NULL DEFAULT '[]',
    removed_at TEXT,
    removed_why TEXT
  );
  CREATE TABLE rule_acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    act TEXT NOT NULL,
    at TEXT NOT NULL,
    by_kind TEXT NOT NULL,
    by_name TEXT NOT NULL,
    before TEXT,
    other TEXT
  );
  CREATE TABLE rule_refusals (
    source TEXT PRIMARY KEY,
    at TEXT NOT NULL
  );
  CREATE TABLE rule_cards (
    message_id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    where_kind TEXT NOT NULL,
    where_values TEXT NOT NULL,
    sources TEXT NOT NULL,
    options TEXT NOT NULL,
    outcome TEXT,
    list TEXT,
    rule_id INTEGER,
    act_id INTEGER
  );
  CREATE TABLE item_rules (
    item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    agent TEXT NOT NULL,
    step TEXT NOT NULL,
    round INTEGER NOT NULL,
    at TEXT NOT NULL,
    given TEXT NOT NULL,
    left_out INTEGER NOT NULL,
    PRIMARY KEY (item_id, agent, step, round)
  );
  CREATE TABLE rule_log (
    event_id INTEGER PRIMARY KEY,
    offered_at TEXT,
    taken_by INTEGER,
    offers INTEGER NOT NULL DEFAULT 0,
    outcome TEXT CHECK (outcome IN ('rule', 'asked', 'task', 'none'))
  );
  CREATE TABLE rule_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    batch_at INTEGER NOT NULL DEFAULT 10,
    since INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO rule_settings (id, since) SELECT 1, coalesce(max(id), 0) FROM events;
  `,
  // The review of clashes among the two lists and the project's rule files (app/review-due.ts): what
  // the lists and files looked like (`print`) when last seen, offered and answered, and each clash
  // the assistant reported, with how the person settled it.
  `
  CREATE TABLE rule_review (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    asked_at TEXT,
    seen_print TEXT,
    seen_at TEXT,
    done_print TEXT,
    done_at TEXT,
    done_by TEXT,
    offer_print TEXT,
    offered_at TEXT,
    taken_by INTEGER,
    offers INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO rule_review (id) VALUES (1);
  CREATE TABLE rule_clashes (
    message_id INTEGER PRIMARY KEY,
    key TEXT NOT NULL,
    sides TEXT NOT NULL,
    outcome TEXT,
    list TEXT,
    act_id INTEGER,
    item TEXT
  );
  `,
  // A new session of the assistant Otea holds after an idle hour (app/assistant-renewal.ts): the
  // person's switch (NULL: on), when the last one was tried, the session before it, kept to go back
  // to and to take up again if the new one does not work (`earlier_pending`: it has not ended a turn
  // yet), and which sessions of the thread began that way. Only adds.
  `
  ALTER TABLE assistant_link ADD COLUMN renew INTEGER;
  ALTER TABLE assistant_link ADD COLUMN renewed_at TEXT;
  ALTER TABLE assistant_link ADD COLUMN earlier TEXT;
  ALTER TABLE assistant_link ADD COLUMN earlier_rules TEXT;
  ALTER TABLE assistant_link ADD COLUMN earlier_pending INTEGER;
  ALTER TABLE assistant_sessions ADD COLUMN why TEXT;
  `,
];

function userVersion(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
}

// A database a newer Otea made: the command line adds where that Otea may be (it knows the installs).
export class NewerDatabaseError extends Error {
  override readonly name = 'NewerDatabaseError';
}

// Runs the migrations a database has not run yet, up to `target`; user_version counts the ones done.
export function applyMigrations(
  db: DatabaseSync,
  migrations: readonly string[],
  target = migrations.length,
): void {
  const current = userVersion(db);
  if (current > migrations.length) {
    throw new NewerDatabaseError(
      `This database was made by a newer Otea (schema version ${current}; this build knows up to ${migrations.length}). Update Otea to open it; nothing in it was changed.`,
    );
  }
  for (const [offset, sql] of migrations.slice(current, target).entries()) {
    const done = current + offset + 1;
    transaction(db, () => {
      // The version was read before the lock: another process (the desk, an agent's command) may have
      // run this one since, and running it twice fails on the table or column it made.
      if (userVersion(db) >= done) return;
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${done}`);
    });
  }
}

export function migrate(db: DatabaseSync, target = MIGRATIONS.length): void {
  applyMigrations(db, MIGRATIONS, target);
}
