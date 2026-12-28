import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseReport } from '../../services/reports/src/report.ts';
import { errorLines, faultsDir } from '../app/fault-log.ts';
import { oteaHome } from '../app/home.ts';
import { createServer } from './server.ts';
import { anonymous, LOCAL_HOST, memoryProject, request, SESSION_COOKIE, TOKEN } from './testing.ts';

const project = memoryProject();
const uiDir = mkdtempSync(join(tmpdir(), 'otea-ui-'));
mkdirSync(join(uiDir, 'assets'));
writeFileSync(join(uiDir, 'assets', 'index-9.js'), '');
const server = createServer(project, { token: TOKEN, uiDir });
const base = `/p/${project.identity.id}/api`;

afterAll(() => {
  server.close();
  project.db.close();
  rmSync(uiDir, { recursive: true, force: true });
});

const post = (body: unknown, cookie: string | null = SESSION_COOKIE) =>
  Promise.resolve(
    server.app.request(`${base}/errors`, {
      method: 'POST',
      headers: {
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

describe('the faults of the desk’s server and of its pages', () => {
  beforeEach(() => rmSync(faultsDir(oteaHome()), { recursive: true, force: true }));

  it('keeps what no route expected, by the route’s pattern, and no refusal', async () => {
    expect((await request(server, `${base}/items/NOPE-1`)).status).toBe(404);
    const prepare = project.db.prepare.bind(project.db);
    const broken = vi.spyOn(project.db, 'prepare').mockImplementation((sql) => {
      if (/FROM items\b/.test(sql))
        throw new TypeError("Cannot read properties of undefined (reading 'Plan de Ana')");
      return prepare(sql);
    });
    const failed = await request(server, `${base}/items/PLAN-1`);
    broken.mockRestore();

    expect(failed.status).toBe(500);
    const [line, ...more] = errorLines(oteaHome());
    expect(more).toEqual([]);
    expect(line).toContain('TypeError: Cannot read properties of undefined in GET /api/items/:id');
    expect(line).toMatch(/ at src\/\S+\.ts:\d+:\d+/);
    expect(line).not.toMatch(/Plan de Ana|PLAN-1/);
  });

  it('takes a signed-in page’s fault and hands the report its data, as the service takes it', async () => {
    const fault = {
      name: 'TypeError',
      message: 'x.title is not a function',
      stack: `TypeError: x.title is not a function\n    at f (http://${LOCAL_HOST}/assets/index-9.js:2:5)`,
      view: 'hablar',
    };
    expect((await post(fault, null)).status).toBe(401);
    expect((await post({ ...fault, stack: 'x'.repeat(20_000) })).status).toBe(413);
    expect((await post(fault)).status).toBe(204);
    expect((await anonymous(server, `${base}/report-data`)).status).toBe(401);

    const read = await request(
      server,
      `${base}/report-data?view=board&item=1&width=1280&height=800`,
    );
    const data = (await read.json()) as { errors: string[] };
    expect(data).toMatchObject({ window: 'browser 1280x800', page: 'board, item open' });
    expect(data.errors).toEqual([
      expect.stringMatching(
        / page \S+ TypeError: a value is not a function in hablar at assets\/index-9\.js:2:5$/,
      ),
    ]);
    // The service's own reading of a report takes it whole.
    expect(parseReport(JSON.stringify({ kind: 'bug', text: 'x', data })).data).toEqual(data);
    // A view that is none of the desk's (an id, a title) is not said.
    const other = await request(server, `${base}/report-data?view=PLAN-1&errors=0`);
    expect(await other.json()).toMatchObject({ window: 'browser', errors: [] });
  });
});
