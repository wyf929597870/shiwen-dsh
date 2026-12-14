// Run after server:prepare. This smoke test never accepts a user data directory.
import { startServer, stopServer } from './server-control.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { createClient } from '../integration/client.mjs';
import { randomUUID } from 'node:crypto';

const root = await mkdtemp(join(tmpdir(), 'shiwen-plans-'));
const options = { root, host: '127.0.0.1', port: 0, discoverLan: false };
let server;
try {
  server = await startServer(options);
  const login = await fetch(server.loginUrl, { redirect: 'manual' });
  const cookie = login.headers
    .getSetCookie()
    .map((s) => s.split(';')[0])
    .join('; ');
  const origin = new URL(server.loginUrl).origin;
  const raw = (method, args = {}, auth = cookie) =>
    fetch(origin + '/api/shiwen', {
      method: 'POST',
      headers: { cookie: auth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ method, args }),
    });
  const rpc = async (method, args) => {
    const r = await raw(method, args);
    assert.equal(r.status, 200, method);
    return (await r.json()).result;
  };
  assert.ok([401, 403].includes((await raw('shiwen_plan_list', {}, '')).status));
  const { libraryId: expectedLibraryId, currentMonth } = await rpc('shiwen_plan_list');
  const year = +currentMonth.slice(0, 4);
  const plan = {
    formatVersion: 1,
    year,
    timeZone: 'Asia/Shanghai',
    theme: 'Example',
    directions: [],
    outcomes: [],
    goals: [],
    milestones: [],
    sources: [],
    months: [
      {
        month: currentMonth,
        items: [{ key: 'example', state: 'open', basis: 'planned', title: 'Synthetic item' }],
      },
    ],
  };
  const { previewHash } = await rpc('shiwen_plan_preview', { expectedLibraryId, plan });
  const { token } = await rpc('externalClientCreate', {
    name: 'Fixture',
    scopes: ['create', 'read', 'update'],
  });
  const external = createClient({ root, token });
  const call = async (name, args) => (await external('/v1/tools/call', { name, arguments: args })).result;
  assert.equal(
    (await external('/v1/tools')).tools.filter((x) => x.name.startsWith('shiwen_plan_')).length,
    7,
  );
  const create = { expectedLibraryId, plan, previewHash, requestId: randomUUID() };
  const written = await call('shiwen_plan_create', create);
  assert.equal(written.status, 'created');
  const home = await rpc('shiwen_plan_read', { expectedLibraryId, year, view: 'home' });
  assert.equal(home.items[0].key, 'example');
  const update = {
    expectedLibraryId,
    year,
    revision: 1,
    reason: 'fixture',
    requestId: randomUUID(),
    operations: [{ op: 'setState', entity: 'item', key: 'example', state: 'paused' }],
  };
  await rpc('shiwen_plan_update', update);
  await assert.rejects(call('shiwen_plan_update', update), { code: 'revision_conflict', currentRevision: 2 });
  await stopServer(root, server.state);
  server = null;
  server = await startServer(options);
  assert.deepEqual(await call('shiwen_plan_create', create), written);
  assert.equal(
    (await call('shiwen_plan_read', { expectedLibraryId, year, view: 'month', month: currentMonth })).items[0]
      .state,
    'paused',
  );
  console.log('Temporary desktop service, owner authentication, bridge, conflict and restart passed.');
} finally {
  if (server) await stopServer(root, server.state);
  await rm(root, { recursive: true, force: true });
}
