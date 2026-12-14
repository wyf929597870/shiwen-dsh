import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createStore } from '../plugins/library/legacy/store.mjs';

test(
  'desktop and narrow night layout create a monthly item and return to current month',
  { skip: !process.env.SHIWEN_TEST_CHROME },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'plans-browser-'));
    const app = await build({
      entryPoints: ['tests/support/plan-browser.jsx'],
      write: false,
      bundle: true,
      format: 'iife',
      nodePaths: [resolve('android/node_modules')],
      loader: { '.css': 'text' },
    });
    const store = createStore(':memory:');
    const { libraryId: expectedLibraryId, currentMonth, timeZone } = store.plans.call('shiwen_plan_list', {});
    const plan = {
      formatVersion: 1,
      year: Number(currentMonth.slice(0, 4)),
      timeZone,
      theme: 'Test',
      directions: [],
      outcomes: [],
      milestones: [],
      sources: [],
      months: [],
      goals: [
        { key: 'essay', title: '随笔', metric: 'essay', unit: '篇', target: 6, state: 'open' },
        { key: 'reflection', title: '札记', metric: 'reflection', unit: '篇', target: 12, state: 'open' },
      ],
    };
    const input = { expectedLibraryId, plan };
    const { previewHash } = store.plans.call('shiwen_plan_preview', input);
    store.plans.call('shiwen_plan_create', { ...input, previewHash, requestId: 'test-create' });
    store.save({ kind: 'article', title: '合成文章', body: '测试文章正文', origin: 'personal' });
    store.readingNoteSave({
      requestId: 'note-test',
      book: '合成笔记',
      day: currentMonth + '-01',
      reflection: '合成感想',
      excerpts: [],
    });
    const server = createServer(async (req, res) => {
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'text/html;charset=utf-8');
        return res.end(
          '<!DOCTYPE html><meta charset="UTF-8"/><div id="root"></div><pre id="result"></pre><script>' +
            app.outputFiles[0].text.replaceAll('</script>', '<\\/script>') +
            '</script>',
        );
      }
      try {
        let raw = '';
        for await (const part of req) raw += part;
        const { method, args } = JSON.parse(raw);
        res.end(JSON.stringify(store.plans.call(method, args)));
      } catch (e) {
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(async () => {
      server.closeAllConnections();
      server.close();
      store.close();
      await rm(dir, { recursive: true, force: true });
    });
    for (const width of [1280, 375]) {
      const { stdout } = await promisify(execFile)(
        process.env.SHIWEN_TEST_CHROME,
        [
          '--headless',
          '--no-sandbox',
          '--disable-gpu',
          '--disable-dev-shm-usage',
          '--window-size=' + width + ',820',
          '--virtual-time-budget=15000',
          '--dump-dom',
          '--user-data-dir=' + dir,
          'http://127.0.0.1:' + server.address().port + '/?' + width,
        ],
        { timeout: 45000, maxBuffer: 4e6 },
      );
      assert.equal(stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1], 'passed', stdout.slice(0, 900));
    }
  },
);
