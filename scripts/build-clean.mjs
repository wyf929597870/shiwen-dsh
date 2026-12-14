import { spawnSync } from 'node:child_process';
import { lstat, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const android = 'android/native/app/build';
const linux = 'upstream/dsh/apps/desktop/.desktop-build/targets/linux-x64';
const server = '.runtime/server';

// Only generated directories. In particular, Gradle's outputs/ includes APKs and
// reports, and generated/semanticAssets holds a checksummed model used offline.
const intermediates = [
  ...['intermediates', 'kspCaches', 'kotlin', 'tmp/kotlin-classes'].map(name => join(android, name)),
  ...['electron', 'packed', 'package-set'].map(name => join(linux, name)),
];

async function localDirectory(root, name) {
  const path = join(root, name);
  const info = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return false;
  if (!info.isDirectory() || await realpath(path) !== path) {
    throw new Error('Unexpected directory or symbolic link: ' + path);
  }
  return true;
}

export async function cleanBuild(root, { apply = false, serverStopped = false } = {}) {
  root = await realpath(root);
  const candidates = [...intermediates];
  if (serverStopped && await localDirectory(root, server)) {
    const base = join(root, server);
    const { runtime } = JSON.parse(await readFile(join(base, 'current.json'), 'utf8'));
    const current = basename(runtime);
    if (!/^build-[a-zA-Z0-9]{6}$/.test(current) || runtime !== join(base, current) ||
        !await localDirectory(root, relative(root, runtime))) {
      throw new Error('Cannot identify the current server build');
    }
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (entry.isDirectory() && /^build-[a-zA-Z0-9]{6}$/.test(entry.name) && entry.name !== current) {
        candidates.push(join(server, entry.name));
      }
    }
  }
  const present = [];
  for (const name of candidates) {
    if (await localDirectory(root, name)) present.push(name);
  }
  if (apply) {
    for (const name of present) await rm(join(root, name), { recursive: true, force: true });
  }
  return present;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--apply', '--server-stopped'].includes(arg))) throw new Error('Usage: npm run build:clean -- [--apply] [--server-stopped]');
  const apply = args.includes('--apply');
  const paths = await cleanBuild(resolve(import.meta.dirname, '..'), { apply, serverStopped: args.includes('--server-stopped') });
  console.log(apply ? 'Removed:' : 'Preview (run with --apply while builds are idle):');
  const usage = !apply && paths.length && process.platform !== 'win32'
    ? spawnSync('du', ['-sh', ...paths], {cwd: resolve(import.meta.dirname, '..'), encoding:'utf8'})
    : null;
  console.log(usage?.status === 0 ? usage.stdout.trimEnd() : paths.join('\n') || '(none)');
}
