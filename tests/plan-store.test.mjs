import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createStore } from '../plugins/library/legacy/store.mjs';
const year = 2032,
  jan = '2032-01',
  feb = '2032-02';
const goal = (metric, unit) => ({ metric, key: metric, title: metric, state: 'open', unit, target: 10 });
const book = { title: 'Alpha' };
const plan = {
  year,
  formatVersion: 1,
  timeZone: 'Asia/Shanghai',
  theme: 'Test',
  seedKey: 'test',
  directions: [],
  outcomes: [],
  milestones: [],
  sources: [],
  goals: [goal('book', '本'), goal('exercise', '次'), goal('freewrite', '次'), goal('essay', '篇')],
  months: [
    {
      month: jan,
      items: [
        { key: 'a', title: 'A', book, goalKey: 'book', basis: 'planned', state: 'open', target: 1 },
        { key: 'b', title: 'B', basis: 'planned', state: 'open', target: 2, unit: '个' },
      ],
    },
  ],
};
function setup(t) {
  const s = createStore(':memory:');
  t.after(() => s.close());
  const expectedLibraryId = s.themeContext().libraryId;
  const call = (name, args = {}) => s.plans.call('shiwen_plan_' + name, { expectedLibraryId, ...args });
  const read = (view = 'year', args = {}) => call('read', { year, view, ...args });
  const create = { plan, previewHash: call('preview', { plan }).previewHash, requestId: randomUUID() };
  const change = (action, revision = read().revision) =>
    call(Array.isArray(action) ? 'update' : 'progress', {
      year,
      requestId: randomUUID(),
      revision,
      reason: 'test',
      ...(Array.isArray(action) ? { operations: action } : { action }),
    });
  return { call, read, create, change, s };
}
test('empty, seed replay, optimistic concurrency, rollback, source and period checks', (t) => {
  const { call, read, create, change } = setup(t);
  assert.equal(read().exists, false);
  assert.throws(() => read('home', { month: jan }));
  assert.equal(
    call('preview', { plan: { ...plan, months: [...plan.months, ...plan.months] } }).status,
    'blocked',
  );
  assert.throws(() => call('create', { ...create, previewHash: '0'.repeat(64) }));
  assert.equal(read().exists, false);
  const created = call('create', create);
  assert.equal(created.revision, 1);
  assert.throws(() =>
    change([
      { op: 'setOverview', theme: 'changed' },
      { op: 'setMonth', month: '2033-08', focus: 'x' },
    ]),
  );
  assert.equal(read().theme, plan.theme);
  change([{ op: 'swapBook', key: 'a', book: { title: 'Beta' } }]);
  assert.throws(() => change([{ op: 'swapBook', key: 'a', book }], 1), {
    code: 'revision_conflict',
    currentRevision: 2,
  });
  assert.deepEqual(call('create', create), created);
  assert.equal(call('create', { ...create, requestId: randomUUID() }).status, 'already_initialized');
  assert.throws(() => call('create', { ...create, plan: { ...plan, theme: 'x' } }), {
    code: 'request_reused',
  });
  assert.equal(call('history', { year, entryRevision: 2 }).items[0].changes[0].before.book.title, 'Alpha');
  assert.throws(() => read('month', { month: '2032-13' }));
  assert.throws(() => read('year', { expectedLibraryId: 'other' }));
});
test('actual month independent from schedule, revoke, backup and old epochs', (t) => {
  const { call, read, create, change, s } = setup(t);
  call('create', create);
  const action = {
    op: 'confirm',
    month: feb,
    itemKey: 'a',
    goalKey: 'book',
    evidenceKey: 'work',
    label: 'Alpha',
  };
  change(action);
  assert.equal(change({ ...action, evidenceKey: 'again' }).status, 'unchanged');
  assert.equal(read('month', { month: jan }).items[0].completedMonth, feb);
  assert.equal(read('month', { month: feb }).actual.book, 1);
  assert.equal(read().goals[0].actual, 1);
  assert.throws(() => change([{ op: 'swapBook', key: 'a', book: { title: 'Other' } }]));
  change({ op: 'adjustItem', itemKey: 'b', delta: 2, month: jan });
  const raw = s.exportBackup(),
    cursor = call('history', { year, limit: 1 }).nextCursor;
  change({ op: 'revoke', goalKey: 'book', evidenceKey: 'work' });
  assert.equal(read().goals[0].actual, 0);
  s.restoreBackup(raw);
  assert.equal(read().goals[0].actual, 1);
  assert.equal(read('month', { month: jan }).items[1].actual, 2);
  assert.throws(() => call('history', { year, limit: 1, cursor }), { code: 'cursor_stale' });
  const b = JSON.parse(raw);
  b.payload.schema = 22;
  for (const k of Object.keys(b.payload.tables)) if (k.startsWith('plan_')) delete b.payload.tables[k];
  b.sha256 = createHash('sha256').update(JSON.stringify(b.payload)).digest('hex');
  s.restoreBackup(JSON.stringify(b));
  assert.equal(read().exists, false);
});
test('auto counts use personal work, exercise days, exclusions, negative floor and source revision', (t) => {
  const { call, read, create, change, s } = setup(t);
  call('create', create);
  const client = s.externalClientCreate({ name: 'test', scopes: ['read', 'create', 'update', 'delete'] });
  const save = (kind, body, day, origin = 'personal') =>
    s.externalCall(client, 'shiwen_save', { requestId: randomUUID(), kind, body, day, origin, title: kind });
  const r = save('freewrite', 'original', '2032-02-29');
  save('freewrite', 'other', null);
  save('freewrite', 'other', '2032-02-29', 'external');
  save('journal', '|项目|状态|\n|---|---|\n|运动|30 分钟|\n|运动|✅|', '2032-01-02');
  save('journal', '|项目|状态|\n|---|---|\n|运动|0 分钟|', '2032-01-03');
  assert.deepEqual(
    read().goals.map((g) => g.actual),
    [0, 1, 1, 0],
  );
  const adj = { op: 'adjust', goalKey: 'exercise', month: jan, delta: 1 };
  assert.equal(change(adj).actual, 2);
  assert.equal(change({ ...adj, delta: -1 }).actual, 1);
  assert.equal(change({ ...adj, month: feb, delta: -3 }).actual, 1);
  const exclude = { op: 'exclude', sourceId: r.id, goalKey: 'freewrite', excluded: true };
  assert.equal(change(exclude).actual, 0);
  assert.equal(change({ ...exclude, excluded: false }).actual, 1);
  const source = { type: 'record', key: 'doc', id: r.id, title: 'test', revision: r.revision };
  change([{ op: 'putSource', value: source }]);
  const update = s.externalCall(client, 'shiwen_update', {
    requestId: randomUUID(),
    id: r.id,
    revision: r.revision,
    day: '2032-01-31',
  });
  assert.equal(read().sources[0].status, 'changed');
  assert.equal(read('month', { month: jan }).actual.freewrite, 1);
  const deleted = s.externalCall(client, 'shiwen_delete', {
    requestId: randomUUID(),
    id: r.id,
    revision: update.revision,
  });
  assert.equal(read().sources[0].status, 'missing');
  assert.equal(read().goals[2].actual, 0);
  s.externalCall(client, 'shiwen_restore', { requestId: randomUUID(), id: r.id, revision: deleted.revision });
  assert.equal(read().goals[2].actual, 1);
});

import { createMobileSyncAdapter } from '../plugins/mobile/src/sync-adapter.mjs';
import { phonePlans } from '../android/web/plans.mjs';
import { extract, importChanges } from '../plugins/workbench/src/plan-import.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startExternalServer } from '../integration/http-server.mjs';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

test('mobile snapshot, replay, remote conflict and restored epoch', async (t) => {
  const { s, call, create, change, read } = setup(t);
  call('create', create);
  const host = createMobileSyncAdapter({ ctx: { connection: { browserPeer: { id: 'test' } } }, library: s });
  t.after(() => host.close());
  const deviceId = randomUUID(),
    { libraryId, epoch, capabilities } = await host.execute('identity', {
      deviceId,
      protocolVersion: '1.0.0-draft.3',
    });
  assert.equal(capabilities.planSyncV1, true);
  const send = (action, args = {}) => host.execute(action, { libraryId, epoch, deviceId, ...args });
  const {
    items: [{ revision, statsVersion }],
  } = await send('planHeads');
  const page = await send('planPage', { year, revision, statsVersion });
  const phone = await phonePlans(
    async () => ({ result: { supported: true, years: { [year]: page }, timeZone: 'Asia/Shanghai' } }),
    libraryId,
    'shiwen_plan_read',
    { view: 'month', year, month: jan },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(read('month', { month: jan }).items)), phone.items);
  const operation = {
    method: 'progress',
    args: {
      expectedLibraryId: libraryId,
      year,
      revision,
      requestId: randomUUID(),
      reason: 'started',
      action: { op: 'start', itemKey: 'a', month: jan },
    },
  };
  const ack = await send('planApply', { operation });
  assert.equal(ack.revision, 2);
  change([{ op: 'setMonth', month: jan, focus: 'Desktop' }]);
  assert.deepEqual(await send('planApply', { operation }), ack);
  operation.args.requestId = randomUUID();
  assert.equal((await send('planApply', { operation })).code, 'revision_conflict');
  await assert.rejects(send('planPage', { year, revision, statsVersion }));
  s.restoreBackup(s.exportBackup());
  await assert.rejects(send('planHeads'), { code: 'EPOCH_CHANGED' });
});
test('local extraction deduplicates and flags ambiguous books and metrics', () => {
  const rows = extract(
    [
      {
        title: 'A',
        id: 'a',
        revision: 1,
        body: '|阅读|8 本|\n|阅读|9 本|\n1 月《甲》\n|1月|《甲》|\n|1 月|《乙》|\n运动 10 次',
      },
    ],
    year,
  );
  assert.equal(rows.length, 5);
  assert.equal(rows.filter((r) => r.conflict).length, 4);
  const ops = importChanges(
    plan,
    rows.filter((r) => r.selected),
  );
  assert.deepEqual(
    ops.map((o) => o.op),
    ['putSource', 'putGoal'],
  );
});
test('external permissions and real HTTP, CLI, stdio MCP create/read with no fake records', async (t) => {
  const { s, create } = setup(t);
  for (const [scopes, n] of [
    [['read'], 4],
    [['create'], 0],
    [['read', 'create'], 5],
    [['read', 'update'], 6],
  ]) {
    const c = s.externalClientCreate({ name: 'fixture', scopes });
    assert.equal(s.externalCatalog(c).filter((x) => x.name.startsWith('shiwen_plan_')).length, n);
    if (n !== 5) assert.throws(() => s.externalCall(c, 'shiwen_plan_create', create), /权限/);
    s.externalClientRevoke({ id: c.id });
    assert.throws(() => s.externalCall(c, 'shiwen_plan_list', {}));
  }
  const root = await mkdtemp(join(tmpdir(), 'plan-http-')),
    cli = resolve('integration/cli.mjs');
  const server = await startExternalServer({ store: s, root, command: cli });
  const issued = s.externalClientCreate({ name: 'stdio', scopes: ['read', 'create', 'update'] });
  const env = { ...process.env, SHIWEN_ROOT_DIR: root, SHIWEN_TOKEN_FILE: join(root, 'token') };
  await writeFile(env.SHIWEN_TOKEN_FILE, issued.token, { mode: 0o600 });
  const client = new Client({ name: 'plan-test', version: '1' });
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env, stderr: 'pipe' }),
    );
    assert.equal((await client.listTools()).tools.filter((t) => t.name.startsWith('shiwen_plan_')).length, 7);
    const expectedLibraryId = s.themeContext().libraryId;
    const file = join(root, 'input.json');
    await writeFile(file, JSON.stringify({ plan, expectedLibraryId }));
    const preview = JSON.parse(
      (
        await promisify(execFile)(process.execPath, [cli, 'call', 'shiwen_plan_preview', '--input', file], {
          env,
        })
      ).stdout,
    ).result;
    const result = await client.callTool({
      name: 'shiwen_plan_create',
      arguments: { ...create, expectedLibraryId, previewHash: preview.previewHash },
    });
    assert.equal(result.structuredContent?.status, 'created', result.content[0].text);
    const exported = await client.callTool({
      name: 'shiwen_plan_read',
      arguments: { year, view: 'export', expectedLibraryId },
    });
    assert.deepEqual(exported.structuredContent.plan, plan);
    assert.equal(s.snapshot().records.length, 0);
  } finally {
    await client.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

import Database from '../plugins/library/legacy/sqlite.mjs';
test('twelve months with signed source anchors and an injected post-insert failure', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-rollback-')),
    path = join(dir, 'library.sqlite');
  let s = createStore(path);
  t.after(async () => {
    s.close();
    await rm(dir, { recursive: true, force: true });
  });
  const original = s.save({ kind: 'reference', body: 'Example' }),
    anchor = s.originalVersionInfo({ id: original.id });
  const child = s.annotationCreate({
    originalId: original.id,
    originalVersionId: anchor.versionId,
    originalContentHash: anchor.contentHash,
    requestId: randomUUID(),
    body: 'Review',
  });
  const sources = [
    { type: 'record', id: original.id, key: 'parent', title: 'Source', revision: 1 },
    {
      type: 'annotation',
      key: 'child',
      id: child.id,
      title: 'Review',
      revision: 1,
      parentId: original.id,
      versionId: anchor.versionId,
      contentHash: anchor.contentHash,
    },
  ];
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: year + '-' + String(i + 1).padStart(2, '0'),
    items: [
      {
        key: 'b' + i,
        title: 'Title ' + i,
        book: { title: 'Title ' + i },
        basis: 'planned',
        goalKey: 'book',
        target: 1,
        state: 'open',
        sourceKeys: ['child'],
      },
      { key: 'x' + i, title: 'Example', basis: 'suggested', goalKey: 'exercise', target: 1, state: 'open' },
    ],
  }));
  const input = { expectedLibraryId: s.themeContext().libraryId, plan: { ...plan, sources, months } };
  const call = (n, a) => s.plans.call('shiwen_plan_' + n, a);
  const preview = call('preview', input);
  assert.equal(preview.status, 'ready');
  assert.equal(preview.counts.suggested, 12);
  const invalid = structuredClone(input);
  invalid.plan.sources[1].parentId = 'unknown';
  assert.equal(call('preview', invalid).status, 'blocked');
  const create = { ...input, previewHash: preview.previewHash, requestId: randomUUID() };
  const conn = new Database(path);
  conn.exec(
    "CREATE TRIGGER fail_plan BEFORE INSERT ON plan_history WHEN json_extract((SELECT plan_json FROM plan_years WHERE year=NEW.year),'$.months[7].month') IS NOT NULL BEGIN SELECT RAISE(ABORT,'test rollback'); END",
  );
  assert.throws(() => call('create', create), /test rollback/);
  for (const table of ['plan_years', 'plan_facts', 'plan_history', 'plan_receipts'])
    assert.equal(conn.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
  conn.exec('DROP TRIGGER fail_plan');
  conn.close();
  const receipt = call('create', create);
  s.close();
  s = createStore(path);
  assert.deepEqual(call('create', create), receipt);
  assert.deepEqual(call('read', { view: 'export', year }).plan, input.plan);
  for (const m of months)
    assert.equal(
      call('read', { view: 'month', year, month: m.month }).items[0].book.title,
      m.items[0].book.title,
    );
  assert.deepEqual(
    call('read', { view: 'year', year }).sources.map((x) => x.status),
    ['current', 'current'],
  );
});
test('cursor invalidation, independently confirmed essays, duplicates and month boundaries', (t) => {
  const { s, call, create, read, change } = setup(t);
  call('create', create);
  const article = s.save({ kind: 'article', body: 'synthetic article', title: 'title', day: '2032-01-02' });
  const a = {
    op: 'confirm',
    goalKey: 'essay',
    evidenceKey: 'demo',
    month: jan,
    label: 'Example',
    source: { id: article.id, revision: 1, title: 'example', key: 'work', type: 'record' },
  };
  assert.equal(change(a).actual, 1);
  assert.equal(change({ ...a, evidenceKey: 'duplicate' }).status, 'unchanged');
  assert.equal(read().goals[3].actual, 1);
  const first = read('month', { month: jan, limit: 1 });
  const c = s.externalClientCreate({ name: 'test', scopes: ['read', 'create'] });
  s.externalCall(c, 'shiwen_save', {
    kind: 'freewrite',
    body: 'one',
    origin: 'personal',
    day: '2032-02-01',
    requestId: randomUUID(),
  });
  assert.throws(() => read('month', { month: jan, limit: 1, cursor: first.nextCursor }), {
    code: 'cursor_stale',
  });
  assert.throws(() => change([{ op: 'putGoal', value: goal('essay', '次') }]));
  assert.throws(() => change([{ op: 'setState', entity: 'item', key: 'a', state: 'done' }]));
  assert.throws(() => change([{ op: 'setMonth', month: '2031-12', focus: 'x' }]), { code: 'invalid_period' });
});
