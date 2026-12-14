import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { startServer, stopServer } from './server-control.mjs';

// Run with the debug application and its instrumented tests on an explicitly selected USB device.
// Optional arguments select the packaged service runtime and its bundled Node binary.
const serial = process.env.ANDROID_SERIAL;
assert.ok(serial, 'Set ANDROID_SERIAL to the test device');
const adb = (...args) =>
  promisify(execFile)('adb', ['-s', serial, ...args], { timeout: 55000, maxBuffer: 4e6 });
const root = await mkdtemp(join(tmpdir(), 'shiwen-device-plans-'));
const runtime = resolve(process.argv[2] ?? join(import.meta.dirname, '..'));
const launch = process.argv[3]
  ? { runtime, worker: join(runtime, 'scripts/server-worker.mjs'), node: resolve(process.argv[3]) }
  : { runtime };
const password = randomUUID();
let service,
  endpoint,
  mapped = false,
  cleanup,
  failed = false;
try {
  service = await startServer({ root, host: '127.0.0.1', port: 0 }, launch);
  const base = new URL(service.url).origin;
  const post = (path, body, cookie) =>
    fetch(base + path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        origin: base,
        cookie,
      },
      body: JSON.stringify(body),
    });
  const cookies = (res) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
  const bootstrap = await fetch(service.loginUrl, { redirect: 'manual' });
  assert.equal(bootstrap.status, 303);
  const login = await post('/auth/password', { password }, cookies(bootstrap));
  assert.equal(login.status, 200);
  const cookie = cookies(login);
  async function rpc(method, args = {}) {
    const res = await post('/api/shiwen', { method, args }, cookie);
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    return data.result;
  }
  const { libraryId } = await rpc('themeContext');
  const year = 2032,
    expectedLibraryId = libraryId,
    head = { year, expectedLibraryId };
  const plan = {
    formatVersion: 1,
    year,
    timeZone: 'Asia/Shanghai',
    theme: 'Initial',
    directions: [],
    outcomes: [],
    sources: [],
    milestones: [],
    goals: [{ key: 'books', title: 'Books', metric: 'book', unit: '本', target: 3, state: 'open' }],
    months: [
      {
        month: '2032-01',
        items: [
          {
            key: 'example',
            title: 'Example',
            book: { title: 'Example' },
            goalKey: 'books',
            basis: 'planned',
            state: 'open',
            target: 1,
          },
        ],
      },
    ],
  };
  const { previewHash } = await rpc('shiwen_plan_preview', { plan, expectedLibraryId });
  await rpc('shiwen_plan_create', { plan, expectedLibraryId, previewHash, requestId: randomUUID() });
  const { token } = await rpc('externalClientCreate', { name: 'Synthetic inspector', scopes: ['read'] });
  const { Client } = await import('@modelcontextprotocol/client');
  const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
  const mcp = new Client({ name: 'device-test', version: '1' });
  const { SHIWEN_TOKEN_FILE: ignored, ...env } = process.env;
  const compare = async () => {
    const args = { ...head, view: 'month', month: '2032-02' };
    const desktop = await rpc('shiwen_plan_read', args);
    const wire = await mcp.callTool({ name: 'shiwen_plan_read', arguments: args });
    assert.deepEqual(wire.structuredContent, desktop);
    return desktop;
  };
  let stats = (await rpc('shiwen_plan_read', { ...head, view: 'year' })).statsVersion;
  endpoint = 'tcp:' + new URL(service.url).port;
  async function connect() {
    await adb('reverse', endpoint, endpoint);
    mapped = true;
  }
  async function disconnect() {
    await adb('reverse', '--remove', endpoint);
    mapped = false;
  }
  async function phase(name) {
    console.log('Starting Android phase:', name);
    const params = {
      class: 'io.github.wyf929597870.shiwen.library.PlanSyncHostTest',
      planPhase: name,
      foregroundTest: process.argv.includes('--foreground-test') ? 'true' : 'false',
      host: base,
      password,
      library: libraryId,
      stats,
    };
    const { stdout } = await adb(
      'shell',
      'am',
      'instrument',
      '-w',
      ...Object.entries(params).flatMap(([k, v]) => ['-e', k, v]),
      'io.github.wyf929597870.shiwen.probe.test/androidx.test.runner.AndroidJUnitRunner',
    );
    assert.match(stdout, /OK \(1 test\)/, name + ' ' + stdout.replaceAll(password, '[redacted]'));
    console.log('Verified Android phase:', name);
  }
  cleanup = () => phase('cleanup');
  try {
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(runtime, 'integration/cli.mjs'), 'mcp'],
        env: { ...env, SHIWEN_ROOT_DIR: root, SHIWEN_TOKEN: token },
        stderr: 'pipe',
      }),
    );
    await connect();
    await phase('initial');
    await disconnect();
    await phase('offline');
    assert.equal((await compare()).actual.books, 0);
    await rpc('shiwen_plan_update', {
      ...head,
      requestId: randomUUID(),
      reason: 'test',
      revision: 1,
      operations: [{ op: 'setOverview', theme: 'Parallel edit' }],
    });
    await connect();
    await phase('conflict');
    await phase('retry');
    const final = await compare();
    assert.equal(final.actual.books, 1);
    assert.equal(final.revision, 3);
    stats = final.statsVersion;
    await phase('compare');
    await disconnect();
    await phase('phoneCreate');
    await connect();
    await phase('pushPhone');
    const phoneHead = { year: 2034, expectedLibraryId };
    const phoneMonth = () => rpc('shiwen_plan_read', { ...phoneHead, view: 'month', month: '2034-02' });
    const created = await phoneMonth();
    assert.equal(created.focus, 'On phone');
    assert.equal(created.actual.freewrite, 1);
    await rpc('shiwen_plan_update', {
      ...phoneHead,
      requestId: randomUUID(),
      revision: created.revision,
      reason: 'desktop reply',
      operations: [
        { op: 'setOverview', theme: 'Desktop reply' },
        { op: 'setMonth', month: '2034-02', focus: 'Desktop month' },
      ],
    });
    await phase('pullDesktop');
    assert.equal((await phoneMonth()).focus, 'Second phone edit');
    console.log(
      'Phone, desktop and stdio MCP agree after disconnection, concurrent edit, explicit retry and repeated sync.',
    );
  } finally {
    await mcp.close();
  }
} catch (error) {
  failed = true;
  if (error.stdout) console.error(error.stdout.replaceAll(password, '[redacted]'));
  console.error('Device test failed:', String(error.message).replaceAll(password, '[redacted]'));
  throw Error(String(error.message).replaceAll(password, '[redacted]'));
} finally {
  try {
    if (cleanup)
      await cleanup().catch((error) => {
        if (!failed) throw Error(String(error.message).replaceAll(password, '[redacted]'));
      });
  } finally {
    if (mapped) await adb('reverse', '--remove', endpoint);
    if (service) await stopServer(root);
    await rm(root, { recursive: true, force: true });
  }
}
