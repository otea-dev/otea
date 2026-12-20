import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { getItem, listItems } from '../app/items.ts';
import { HOLD_MS, landingOf } from '../app/landing.ts';
import { pendingOf } from '../app/pending.ts';
import { listAgents } from '../app/presence.ts';
import { openProject } from '../app/project.ts';
import { isAgentName } from '../core/item.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { createMcpServer } from '../mcp/server.ts';
import { COMMANDS } from './commands.ts';
import { landWorld } from './land-testing.ts';
import { cliAt, tempGitRepo } from './testing.ts';

// «otea» is the name of Otea itself, and a holder of items: the hold it takes on an approved item to
// land it. Two halves keep it unambiguous. No agent can be called otea, by any way an agent has to say
// its name, so a lease held by «otea» is Otea's and no other's; and what Otea's hold is read as is
// Otea's own state (the landing's), never an agent's: it is no agent of the list, no presence, no
// session that ended, and a hold that ran out is no agent gone quiet.
describe('no agent can be called otea', () => {
  it('is refused as a name, however an agent says it', async () => {
    expect(isAgentName('otea')).toBe(false);
    expect(isAgentName('otea-agent')).toBe(true);
    const repo = tempGitRepo();
    const home = mkdtempSync(join(tmpdir(), 'otea-holder-home-'));
    try {
      expect((await cliAt(repo.dir, { OTEA_HOME: home })('init', '--local')).code).toBe(0);
      // The environment an agent's harness sets, and the option it passes.
      const asEnv = await cliAt(repo.dir, { OTEA_HOME: home, OTEA_AGENT: 'otea' })('whoami');
      expect(asEnv.code).not.toBe(0);
      expect(`${asEnv.out}${asEnv.err}`).toMatch(/cannot name an agent/);
      const asOption = await cliAt(repo.dir, { OTEA_HOME: home })('whoami', '--as', 'otea');
      expect(asOption.code).not.toBe(0);
      expect(`${asOption.out}${asOption.err}`).toMatch(/cannot name an agent/);
      // Over MCP the name comes with the server, or with a call.
      for (const [pinned, named] of [
        ['otea', undefined],
        [undefined, 'otea'],
      ] as const) {
        const server = createMcpServer(COMMANDS, {
          cwd: repo.dir,
          ...(pinned === undefined ? {} : { agent: pinned }),
          warn: () => {},
        });
        const client = new Client({ name: 'test', version: '0' });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await server.connect(serverSide);
        await client.connect(clientSide);
        const said = (await client.callTool({
          name: 'whoami',
          arguments: named === undefined ? {} : { as: named },
        })) as { isError?: boolean; content: { text: string }[] };
        await client.close();
        expect(said.isError).toBe(true);
        expect(said.content.map(({ text }) => text).join(' ')).toMatch(/cannot name an agent/);
      }
      // Nothing was written under the name.
      const project = openProject(repo.dir);
      try {
        expect(listAgents(project.db).map(({ name }) => name)).not.toContain('otea');
      } finally {
        project.db.close();
      }
    } finally {
      repo.remove();
      rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});

describe('the hold Otea takes to land is no agent’s', () => {
  const w = landWorld();

  it('while it holds, nobody else may take the item and Otea is no agent of the list; once its time is over it reads as a landing yet to do, never as an agent that went quiet', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    w.project((p) => {
      expect(getItem(p, id).lease?.holder).toBe('otea');
      // Otea is no agent: it is not in the agents' list (the pill, the menu) and has no presence.
      expect(listAgents(p.db).map(({ name }) => name)).not.toContain('otea');
      expect(p.db.prepare("SELECT 1 FROM agents WHERE name = 'otea'").get()).toBeUndefined();
      expect(landingOf(p, id)).toMatchObject({ by: 'otea', state: 'pending' });
    });
    // No agent may take it, whoever asks.
    const taken = await w.asAgent(id)('claim', id);
    expect(taken.code).not.toBe(0);

    // The landing's process never ran (the server was gone), and the hold lasted its time. The item
    // is Otea's still: not stuck, not an agent that left, and nobody's number but the landing's own.
    const later = () => new Date(Date.now() + HOLD_MS + 60_000).toISOString();
    w.project((p) => {
      const item = listItems(p, {}, later).find((each) => each.id === id);
      expect(item?.expiredLease?.holder).not.toBe('otea');
      expect(item === undefined ? false : waitsForPerson(item, Date.parse(later()))).toBe(false);
      const stuck = pendingOf(p, later).entries.filter(
        (entry) => entry.kind === 'stuck' && entry.ref === id,
      );
      expect(stuck).toEqual([]);
      expect(landingOf(p, id, later())).toMatchObject({ by: 'otea', state: 'pending' });
    });
  }, 240_000);
});
