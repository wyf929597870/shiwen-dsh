import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanBuild } from '../scripts/build-clean.mjs';

test('preview, cleanup, and retry preserve packages, models, and the current service', async t => {
 const root = await mkdtemp(join(tmpdir(), 'shiwen-clean-'));
 t.after(() => rm(root, { recursive:true, force:true }));
 const current = '.runtime/server/build-new123';
 const old = '.runtime/server/build-old123';
 const cache = 'android/native/app/build/intermediates';
 const keep = [current, 'debug/linux', 'release/linux', 'android/native/app/build/generated/semanticAssets',
   'android/native/app/build/outputs/apk/debug', 'android/native/app/build/reports', 'node_modules', 'data'];
 for (const name of [old, cache, ...keep]) {
  await mkdir(join(root, name), { recursive:true });
  await writeFile(join(root, name, 'marker'), name);
 }
 await symlink(join(root, 'node_modules'), join(root, old, 'node_modules'), 'dir');
 await writeFile(join(root, '.runtime/server/current.json'), JSON.stringify({runtime:join(root, current)}));
 assert.deepEqual(await cleanBuild(root), [cache]);
 assert.equal(await readFile(join(root, cache, 'marker'), 'utf8'), cache);
 assert.deepEqual(await cleanBuild(root, {apply:true, serverStopped:true}), [cache, old]);
 assert.deepEqual(await cleanBuild(root, {apply:true, serverStopped:true}), []);
 for (const name of keep) assert.equal(await readFile(join(root, name, 'marker'), 'utf8'), name);
});

test('a redirected ancestor or missing current pointer prevents cleanup', async t => {
 const root = await mkdtemp(join(tmpdir(), 'shiwen-clean-'));
 t.after(() => rm(root, {recursive:true, force:true}));
 await mkdir(join(root, 'other/native/app/build/intermediates'), {recursive:true});
 await symlink(join(root, 'other'), join(root, 'android'), 'dir');
 await assert.rejects(cleanBuild(root, {apply:true}), /symbolic link/);
 await mkdir(join(root, '.runtime/server/build-old123'), {recursive:true});
 await assert.rejects(cleanBuild(root, {apply:true, serverStopped:true}), {code:'ENOENT'});
});
